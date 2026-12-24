// apps/api/src/lead-hunt-auto.ts
// Daily automatic lead hunt (zero cost: free OpenStreetMap data + free web research +
// free images + template demos).
//
// Rules:
//  - Runs once a day at LEAD_HUNT_HOUR_UTC:LEAD_HUNT_MINUTE_UTC (default 05:00 UTC
//    = 08:00 Saudi time, after the owner sleeps and before the owner wakes).
//  - Fixed area + categories come from env (default Riyadh, Saudi Arabia + all 6).
//  - Finds ONE lead per run, with a phone or email collected, researches it, and
//    prepares a CLIENT CHECKLIST link (not a demo). The demo is built only after
//    the client fills the checklist, so tire-kickers never burn AI/demo credits.
//  - One active lead at a time: while an auto-found lead is waiting for its
//    checklist (up to CHECKLIST_WAIT_HOURS, default 48h) or its demo is waiting
//    for owner review / send, the next hunt is skipped. Once the demo is sent (or
//    the checklist wait expires), the pipeline moves on.

import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "@aslam-studio/database";
import { countLeadsToday, leadDailyLimit } from "./ai-budget.js";
import { ensureChecklistLink, isChecklistStillWaiting, saveChecklistOutreachPlan, demoImagesFromChecklist } from "./client-checklist.js";
import { runAutoDemo, type DemoEnquiry } from "./demo.js";
import { buildFreelancerDemoMessage, sendFreelancerProjectMessage } from "./freelancer.js";
import { sendDemoReadyNotification, sendOwnerAlert } from "./notifications.js";
import { collectDemoImages, type DemoImage } from "./demo-images.js";
import { huntLocalBusinesses, MAP_CATEGORIES } from "./maps-hunt.js";
import { huntPlatformLeads, platformHuntEnabled, PLATFORM_SOURCE_PREFIX } from "./platform-hunt.js";
import { detectCategory, detectCity, detectLocale, extractWebsite, researchLead, type LeadResearchBrief } from "./lead-research.js";
import { researchCompetitors } from "./competitor-research.js";
import { saveOutreachPlan } from "./outreach-plan.js";

export const AUTO_LEAD_SOURCE_PREFIX = "AUTO-MAPS:";
const DAILY_AUDIT_ACTION = "lead_hunt.auto_daily";
const ALL_CATEGORIES = Object.keys(MAP_CATEGORIES);

function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name]?.trim() ? Number(process.env[name]) : NaN;
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(raw)));
}

export function autoLeadHuntEnabled(): boolean {
  const raw = (process.env.LEAD_HUNT_ENABLED ?? "on").trim().toLowerCase();
  return !["off", "0", "false", "no"].includes(raw);
}

export type LeadHuntSource = "auto" | "maps" | "platform";

function leadHuntSource(): LeadHuntSource {
  const raw = (process.env.LEAD_HUNT_SOURCE || "auto").trim().toLowerCase();
  if (raw === "maps" || raw === "platform") return raw;
  return "auto";
}

export function autoLeadHuntConfig(): {
  area: string;
  categories: string[];
  hourUtc: number;
  minuteUtc: number;
  radiusMeters: number;
  source: LeadHuntSource;
} {
  const area = (process.env.LEAD_HUNT_AREA || "Riyadh, Saudi Arabia").trim().slice(0, 120);
  const rawCategories = (process.env.LEAD_HUNT_CATEGORIES || ALL_CATEGORIES.join(","))
    .split(",")
    .map((c) => c.trim().toLowerCase())
    .filter((c) => c in MAP_CATEGORIES);
  return {
    area,
    categories: rawCategories.length ? Array.from(new Set(rawCategories)) : ALL_CATEGORIES,
    hourUtc: envInt("LEAD_HUNT_HOUR_UTC", 5, 0, 23),
    minuteUtc: envInt("LEAD_HUNT_MINUTE_UTC", 0, 0, 59),
    radiusMeters: envInt("LEAD_HUNT_RADIUS_METERS", 15000, 500, 30000),
    source: leadHuntSource()
  };
}

export function utcDateKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

// True when today's scheduled time (UTC) has already passed.
export function isHuntTimeReached(now: Date, hourUtc: number, minuteUtc: number): boolean {
  const elapsed = now.getUTCHours() * 60 + now.getUTCMinutes();
  return elapsed >= hourUtc * 60 + minuteUtc;
}

export interface AutoLeadHuntResult {
  ran: boolean;
  reason: string;
  leadId?: string;
  leadName?: string;
  checklistUrl?: string;
  demoUrl?: string;
  leadScore?: number;
  leadReasons?: string[];
}

const SENT_AUDIT_ACTION = "demo_workspace.sent_to_customer";

// Enquiry ids whose demo has already been sent to the customer (attempt recorded
// by the admin "send demo" action or by an owner-approved action).
export async function sentEnquiryIds(database: DatabaseClient): Promise<Set<string>> {
  try {
    const events = await database.auditEvent.findMany({
      where: { action: SENT_AUDIT_ACTION },
      orderBy: { createdAt: "desc" },
      take: 300,
      select: { metadata: true }
    });
    const ids = new Set<string>();
    for (const event of events) {
      const meta = event.metadata as { enquiryId?: unknown } | null;
      if (meta && typeof meta.enquiryId === "string" && meta.enquiryId) ids.add(meta.enquiryId);
    }
    return ids;
  } catch (error) {
    console.error("[lead-hunt-auto] sent-lead lookup failed:", error instanceof Error ? error.message : error);
    return new Set();
  }
}

// Pure selection rule: the first open lead (newest first) whose demo is not sent
// yet. Exported for tests.
export function pickOpenLead<T extends { id: string }>(openLeads: T[], sentIds: Set<string>): T | null {
  return openLeads.find((lead) => !sentIds.has(lead.id)) ?? null;
}

async function findOpenAutoLead(
  database: DatabaseClient,
  now: Date = new Date()
): Promise<{ id: string; name: string } | null> {
  const openLeads = await database.customerEnquiry.findMany({
    where: {
      OR: [
        { source: { startsWith: AUTO_LEAD_SOURCE_PREFIX } },
        { source: { startsWith: PLATFORM_SOURCE_PREFIX } }
      ],
      demoWorkspaces: { none: { deliveredAt: { not: null } } }
    },
    orderBy: { createdAt: "desc" },
    take: 25,
    select: {
      id: true,
      name: true,
      checklist: { select: { status: true, createdAt: true } }
    }
  });
  if (!openLeads.length) return null;
  // A checklist that was sent but not filled within the wait window no longer
  // blocks the next daily hunt (the lead stays in the admin panel as pending).
  const activeLeads = openLeads.filter((lead) => {
    if (lead.checklist?.status === "PENDING") return isChecklistStillWaiting(lead.checklist.createdAt, now);
    return true;
  });
  const sent = await sentEnquiryIds(database);
  return pickOpenLead(activeLeads, sent);
}

export async function runAutoLeadHunt(
  database: DatabaseClient,
  now: Date = new Date()
): Promise<AutoLeadHuntResult> {
  const config = autoLeadHuntConfig();

  const leadLimit = leadDailyLimit();
  const leadsToday = await countLeadsToday(now);
  if (leadsToday >= leadLimit) {
    console.log(`[lead-hunt-auto] skipped: daily lead limit reached (${leadsToday}/${leadLimit})`);
    return { ran: false, reason: "daily_lead_limit" };
  }

  // Free online platforms first: real projects posted by people who already want
  // a website (Freelancer.com + PeoplePerHour public listings). No token, no
  // paid tool. Simple static website projects only (no payment gateway, no
  // paid hosting). If nothing matches, fall back to the free Maps hunt.
  if (config.source !== "maps" && platformHuntEnabled()) {
    const platform = await huntPlatformLeads(database, { maxLeads: 1, now });
    const platformLead = platform.created[0];
    if (platformLead) {
      console.log(
        `[lead-hunt-auto] created platform lead "${platformLead.name}" (${platformLead.platform}) id=${platformLead.id} score=${platformLead.score}`
      );
      return {
        ran: true,
        reason: "platform_lead_checklist_pending",
        leadId: platformLead.id,
        leadName: platformLead.name,
        ...(platformLead.checklistUrl ? { checklistUrl: platformLead.checklistUrl } : {}),
        leadScore: platformLead.score,
        leadReasons: platformLead.reasons
      };
    }
    if (config.source === "platform") {
      console.log("[lead-hunt-auto] no easy online platform project found");
      return { ran: true, reason: "no_contactable_business" };
    }
  }

  // One active Maps lead at a time: do not hunt Maps again until the last auto
  // lead's demo is sent (or its final product is delivered). Platform leads are
  // different: they are contacted with a bid right away, so they do not block.
  const openLead = await findOpenAutoLead(database, now);
  if (openLead) {
    console.log(`[lead-hunt-auto] skipped: lead "${openLead.name}" (${openLead.id}) is waiting for owner review / demo send`);
    return { ran: false, reason: "active_lead_not_sent", leadId: openLead.id, leadName: openLead.name };
  }

  const hunt = await huntLocalBusinesses(database, {
    area: config.area,
    categories: config.categories,
    sourcePrefix: AUTO_LEAD_SOURCE_PREFIX,
    maxLeads: 1,
    requireContact: true,
    radiusMeters: config.radiusMeters
  });

  const created = hunt.created[0];
  if (!created) {
    console.log(`[lead-hunt-auto] no contactable business found near "${config.area}" (found=${hunt.found}, skipped=${hunt.skipped})`);
    return { ran: true, reason: "no_contactable_business" };
  }

  const full = await database.customerEnquiry.findUnique({
    where: { id: created.id },
    select: {
      id: true, name: true, companyName: true, contactEmail: true, contactPhone: true,
      projectType: true, requirements: true, requestedFeatures: true, source: true
    }
  });
  let checklistUrl: string | undefined;
  if (full) {
    const requestedFeatures = Array.isArray(full.requestedFeatures) ? (full.requestedFeatures as string[]) : [];
    // Step 1: collect the lead's details (website, phone, country, currency,
    // language, images) before any demo is built.
    const brief = await researchLead(database, {
      id: full.id,
      name: full.name,
      companyName: full.companyName,
      contactEmail: full.contactEmail,
      contactPhone: full.contactPhone,
      projectType: full.projectType,
      requirements: full.requirements
    }, requestedFeatures);
    // Step 2: automatic market / competitor research (free web search + page
    // reading). Saved on the enquiry so the demo follows the market.
    await researchCompetitors(database, {
      id: full.id,
      name: full.name,
      companyName: full.companyName,
      projectType: full.projectType,
      requirements: full.requirements
    }, brief);
    // Step 3: create the client checklist link. No demo and no AI images yet:
    // the client must fill the checklist first (real interest + real photos).
    const link = await ensureChecklistLink(database, full.id);
    checklistUrl = link.url;
    await saveChecklistOutreachPlan(database, full.id, {
      name: full.name,
      companyName: full.companyName,
      city: brief.city,
      country: brief.country,
      category: brief.category || created.category,
      language: brief.language,
      rtl: brief.rtl,
      phone: full.contactPhone,
      email: full.contactEmail,
      checklistUrl: link.url
    });
    console.log(`[lead-hunt-auto] checklist link ready for lead ${full.id}: ${link.url}`);
  }

  console.log(
    `[lead-hunt-auto] created lead "${created.name}" (${created.category}) id=${created.id} ` +
    `phone=${created.phone || "-"} email=${created.email || "-"} score=${created.score ?? "-"} area="${config.area}" ` +
    `why=[${(created.reasons ?? []).join("; ")}]`
  );
  return {
    ran: true,
    reason: "lead_created_checklist_pending",
    leadId: created.id,
    leadName: created.name,
    ...(created.score !== undefined ? { leadScore: created.score } : {}),
    ...(created.reasons ? { leadReasons: created.reasons } : {}),
    ...(checklistUrl ? { checklistUrl } : {})
  };
}

export interface ChecklistDemoResult {
  reason: "demo_ready" | "demo_exists" | "not_found" | "demo_failed";
  demoUrl?: string;
}

function briefFromAudit(metadata: unknown): LeadResearchBrief | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const m = metadata as Record<string, unknown>;
  if (typeof m.country !== "string" || typeof m.currency !== "string" || typeof m.language !== "string") return null;
  return {
    website: typeof m.website === "string" ? m.website : null,
    title: typeof m.title === "string" ? m.title : null,
    description: typeof m.description === "string" ? m.description : null,
    headings: Array.isArray(m.headings) ? m.headings.filter((h): h is string => typeof h === "string") : [],
    phones: [],
    emails: [],
    imageCount: typeof m.imageCount === "number" ? m.imageCount : 0,
    city: typeof m.city === "string" ? m.city : "",
    category: typeof m.category === "string" ? m.category : "",
    country: m.country,
    currency: m.currency,
    currencyLabel: typeof m.currencyLabel === "string" ? m.currencyLabel : m.currency,
    language: m.language,
    rtl: Boolean(m.rtl),
    notes: [],
    researchedAt: typeof m.researchedAt === "string" ? m.researchedAt : new Date().toISOString()
  };
}

// Auto-send demo to Freelancer leads after the checklist (on by default;
// set FREELANCER_AUTO_SEND=off to turn it off).
export function freelancerAutoSendEnabled(): boolean {
  const raw = (process.env.FREELANCER_AUTO_SEND ?? "on").trim().toLowerCase();
  return !["off", "0", "false", "no"].includes(raw);
}

// Email alert to the owner as soon as a client fills the checklist.
export async function notifyOwnerChecklistSubmitted(database: DatabaseClient, enquiryId: string): Promise<void> {
  try {
    const row = await database.customerEnquiry.findUnique({
      where: { id: enquiryId },
      select: {
        id: true, name: true, companyName: true, source: true, projectType: true,
        checklist: {
          select: {
            businessName: true, ownerName: true, whatsapp: true, email: true,
            needs: true, addons: true, budget: true, timeline: true, uploads: true
          }
        }
      }
    });
    if (!row) return;
    const c = row.checklist;
    const label = c?.businessName || row.companyName || row.name;
    const asList = (value: unknown): string[] =>
      Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
    const needs = asList(c?.needs);
    const addons = asList(c?.addons);
    const uploads = Array.isArray(c?.uploads) ? c!.uploads.length : 0;
    const text = [
      `Client ne checklist bhar di hai: ${label}`,
      "",
      `Project: ${row.name} (${row.projectType})`,
      `Source: ${row.source}`,
      c?.ownerName ? `Owner: ${c.ownerName}` : "",
      c?.whatsapp ? `WhatsApp: ${c.whatsapp}` : "",
      c?.email ? `Email: ${c.email}` : "",
      needs.length ? `Needs: ${needs.join(", ")}` : "",
      addons.length ? `Add-ons: ${addons.join(", ")}` : "",
      c?.budget ? `Budget: ${c.budget}` : "",
      c?.timeline ? `Timeline: ${c.timeline}` : "",
      `Photos/files uploaded: ${uploads}`,
      "",
      "Demo abhi apne aap ban raha hai. Ready hote hi dusra email aayega (demo link ke saath)."
    ].filter(Boolean).join("\n");
    await sendOwnerAlert(`Checklist aa gaya: ${label}`, text);
  } catch (error) {
    console.error("[checklist] owner alert failed:", error instanceof Error ? error.message : error);
  }
}

// Runs after the client submits the checklist: build the bespoke demo from the
// research + competitor brief + checklist data + uploaded photos.
// For Freelancer leads the demo link is then sent to the project chat
// automatically (as soon as the chat thread exists); the owner gets email alerts.
export async function buildDemoAfterChecklist(database: DatabaseClient, enquiryId: string): Promise<ChecklistDemoResult> {
  try {
    const full = await database.customerEnquiry.findUnique({
      where: { id: enquiryId },
      select: {
        id: true, name: true, companyName: true, contactEmail: true, contactPhone: true,
        projectType: true, requirements: true, requestedFeatures: true, source: true,
        checklist: { select: { id: true, status: true, uploads: true, businessName: true } }
      }
    });
    if (!full) return { reason: "not_found" };
    const existing = await database.demoWorkspace.findFirst({
      where: { enquiryId },
      orderBy: { revision: "desc" },
      select: { id: true }
    });
    if (existing) return { reason: "demo_exists" };

    const requestedFeatures = Array.isArray(full.requestedFeatures)
      ? (full.requestedFeatures as unknown[]).filter((f): f is string => typeof f === "string")
      : [];

    // Use the brief saved at hunt time (do NOT re-run researchLead: it would
    // replace the requirements text and drop the competitor + checklist blocks).
    let brief: LeadResearchBrief | null = null;
    try {
      const event = await database.auditEvent.findFirst({
        where: { action: "lead.research_brief", entityType: "customer_enquiry", entityId: enquiryId },
        orderBy: { createdAt: "desc" },
        select: { metadata: true }
      });
      brief = briefFromAudit(event?.metadata);
    } catch { /* fallback below */ }
    if (!brief) {
      const locale = detectLocale([full.requirements, full.name, full.companyName || ""].join("\n"));
      brief = {
        website: extractWebsite(full.requirements),
        title: null,
        description: null,
        headings: [],
        phones: [],
        emails: [],
        imageCount: 0,
        city: detectCity(full.requirements, locale.country),
        category: detectCategory(full.requirements, full.projectType, requestedFeatures),
        ...locale,
        notes: [],
        researchedAt: new Date().toISOString()
      };
    }

    // Priority images: real photos uploaded by the client, then website/free/AI
    // images only for the remaining slots (saves AI image credits).
    const label = full.checklist?.businessName || full.companyName || full.name;
    const uploadImages = demoImagesFromChecklist(full.checklist?.uploads, label);
    const need = Math.max(0, 4 - uploadImages.length);
    const collected: DemoImage[] = need > 0
      ? await collectDemoImages(brief, full.name, {
          category: brief.category || detectCategory(full.requirements, full.projectType, requestedFeatures),
          maxImages: need
        })
      : [];
    const images = [...uploadImages, ...collected].slice(0, 5);

    const demo = await runAutoDemo(database, {
      id: full.id,
      name: full.name,
      companyName: full.companyName,
      contactEmail: full.contactEmail,
      contactPhone: full.contactPhone,
      projectType: full.projectType,
      requirements: full.requirements,
      requestedFeatures,
      source: full.source
    }, { notify: false, images, bespoke: true });

    if (!demo?.previewUrl) {
      try {
        const owner = await database.user.findFirst({
          where: { status: "ACTIVE" },
          orderBy: { createdAt: "asc" },
          select: { id: true }
        });
        if (owner) {
          await database.customerEnquiryMessage.create({
            data: {
              enquiryId,
              authorUserId: owner.id,
              body: "Checklist mil gaya, lekin auto demo nahi bana. 'Demo banao' button se demo banao (checklist details requirements me add hain).",
              visibility: "INTERNAL"
            }
          });
        }
        await database.auditEvent.create({
          data: {
            actorType: "SYSTEM",
            action: "client_checklist.demo_failed",
            entityType: "customer_enquiry",
            entityId: enquiryId,
            metadata: { checklistId: full.checklist?.id || null }
          }
        });
      } catch (error) {
        console.error("[checklist] failure note failed:", error instanceof Error ? error.message : error);
      }
      await sendOwnerAlert(
        `Checklist aaya, par demo nahi bana: ${label}`,
        `Client ne checklist bhar diya, lekin auto demo nahi bana.\n\n` +
        `Lead: ${full.name}\nSource: ${full.source}\n\n` +
        `Admin panel me lead kholo aur 'Demo banao' button dabao. Details checklist me hain.`
      );
      return { reason: "demo_failed" };
    }

    await saveOutreachPlan(database, full.id, {
      name: full.name,
      companyName: full.companyName,
      city: brief.city,
      country: brief.country,
      category: brief.category || detectCategory(full.requirements, full.projectType, requestedFeatures),
      language: brief.language,
      rtl: brief.rtl,
      phone: full.contactPhone,
      email: full.contactEmail,
      demoUrl: demo.previewUrl,
      hasWebsite: Boolean(brief.website)
    });
    // Send the demo to the client on Freelancer automatically (checklist -> demo -> chat).
    const freelancerPrefix = "PLATFORM:FREELANCER:";
    let platformSend:
      | { platform: "FREELANCER"; projectId: string; status: string; detail?: string; threadId?: number }
      | null = null;
    let sentMessage = "";
    if (full.source.startsWith(freelancerPrefix) && freelancerAutoSendEnabled()) {
      const projectId = full.source.slice(freelancerPrefix.length);
      sentMessage = buildFreelancerDemoMessage({
        previewUrl: demo.previewUrl,
        businessName: label,
        features: requestedFeatures
      });
      try {
        const result = await sendFreelancerProjectMessage(projectId, sentMessage);
        platformSend = {
          platform: "FREELANCER",
          projectId,
          status: result.status,
          ...(result.detail ? { detail: result.detail } : {}),
          ...(result.threadId ? { threadId: result.threadId } : {})
        };
        if (result.status === "sent") {
          await database.auditEvent.create({
            data: {
              actorType: "SYSTEM",
              action: "demo_workspace.sent_to_customer",
              entityType: "customer_enquiry",
              entityId: enquiryId,
              metadata: {
                enquiryId,
                channels: { freelancer: true },
                auto: true,
                platform: "FREELANCER",
                projectId,
                threadId: result.threadId ?? null
              } as never
            }
          });
        }
      } catch (error) {
        platformSend = {
          platform: "FREELANCER",
          projectId,
          status: "failed",
          detail: error instanceof Error ? error.message : "send error"
        };
      }
    }
    // Other leads (Maps / local business): send the demo to the client by email
    // and WhatsApp as soon as the checklist is filled. No owner click needed.
    let autoSend:
      | { channels: { email: boolean; whatsapp: boolean }; email: string; whatsapp: string; detail?: string }
      | null = null;
    if (!platformSend && !full.source.startsWith(freelancerPrefix)) {
      try {
        const sent = await sendDemoReadyNotification(
          {
            enquiry: {
              name: full.name,
              companyName: full.companyName,
              contactEmail: full.contactEmail,
              contactPhone: full.contactPhone,
              projectType: full.projectType
            },
            demoName: label,
            previewUrl: demo.previewUrl
          },
          { email: true, whatsapp: true }
        );
        const channels = { email: sent.email.status === "sent", whatsapp: sent.whatsapp.status === "sent" };
        autoSend = {
          channels,
          email: sent.email.status,
          whatsapp: sent.whatsapp.status,
          ...(sent.email.detail || sent.whatsapp.detail
            ? { detail: [sent.email.detail, sent.whatsapp.detail].filter(Boolean).join("; ") }
            : {})
        };
        if (channels.email || channels.whatsapp) {
          await database.auditEvent.create({
            data: {
              actorType: "SYSTEM",
              action: "demo_workspace.sent_to_customer",
              entityType: "customer_enquiry",
              entityId: enquiryId,
              metadata: {
                enquiryId,
                channels,
                auto: true,
                result: { email: sent.email.status, whatsapp: sent.whatsapp.status }
              } as never
            }
          });
        }
      } catch (error) {
        autoSend = {
          channels: { email: false, whatsapp: false },
          email: "failed",
          whatsapp: "failed",
          detail: error instanceof Error ? error.message : "send error"
        };
      }
    }
    await database.auditEvent.create({
      data: {
        actorType: "SYSTEM",
        action: "client_checklist.demo_ready",
        entityType: "customer_enquiry",
        entityId: enquiryId,
        metadata: {
          checklistId: full.checklist?.id || null,
          previewUrl: demo.previewUrl,
          customerPhotos: uploadImages.length,
          totalImages: images.length,
          ...(platformSend ? { platformSend } : {}),
          ...(autoSend ? { autoSend } : {})
        }
      }
    });
    let deliveryLine: string;
    if (platformSend?.status === "sent") {
      deliveryLine = `Freelancer project chat par client ko demo link bhej diya gaya (thread ${platformSend.threadId ?? "-"}). Client ka reply aaye to check karo.`;
    } else if (platformSend?.status === "no_thread") {
      deliveryLine =
        "Freelancer project chat abhi start nahi hui. Bot har 5 min check karta hai; chat bante hi demo link apne aap chala jayega. Kuch manually bhejne ki zarurat nahi.";
    } else if (platformSend) {
      deliveryLine =
        `Freelancer par auto-send abhi nahi hua (${platformSend.detail || platformSend.status}). ` +
        "Demo admin panel me ready hai. Bot dobara try karega; kuch manually bhejne ki zarurat nahi.";
    } else if (autoSend && (autoSend.channels.email || autoSend.channels.whatsapp)) {
      deliveryLine =
        `Demo client ko apne aap bhej diya gaya (email: ${autoSend.email}, WhatsApp: ${autoSend.whatsapp}). ` +
        "Kuch karne ki zarurat nahi.";
    } else if (autoSend) {
      deliveryLine =
        `Demo ready hai. Auto-send try hua par nahi gaya (email: ${autoSend.email}, WhatsApp: ${autoSend.whatsapp}).` +
        (autoSend.detail ? ` Wajah: ${autoSend.detail}` : "");
    } else {
      deliveryLine = `Demo ready hai. Source: ${full.source}`;
    }
    const anyAutoSend = Boolean(
      platformSend?.status === "sent" || autoSend?.channels.email || autoSend?.channels.whatsapp
    );
    await sendOwnerAlert(
      anyAutoSend
        ? `Demo ready + client ko bhej diya: ${label}`
        : `Demo ready (checklist se): ${label}`,
      [
        `Client ne checklist bhar diya tha. Demo ban gaya hai: ${demo.previewUrl}`,
        "",
        deliveryLine
      ].join("\n")
    );
    console.log(`[checklist] demo ready: ${demo.previewUrl} (freelancer send: ${platformSend?.status || "not-platform"})`);
    return { reason: "demo_ready", demoUrl: demo.previewUrl };
  } catch (error) {
    console.error("[checklist] demo build failed:", error instanceof Error ? error.message : error);
    return { reason: "demo_failed" };
  }
}

export async function autoLeadHuntTick(database: DatabaseClient, now: Date = new Date()): Promise<void> {
  if (!autoLeadHuntEnabled()) return;
  const config = autoLeadHuntConfig();
  if (!isHuntTimeReached(now, config.hourUtc, config.minuteUtc)) return;

  // Platform hunt (fast mode): runs on every tick, so fresh low-competition
  // projects are caught within minutes. Maps hunt: one auto run per UTC day.
  const platformMode = config.source !== "maps" && platformHuntEnabled();
  const dayKey = utcDateKey(now);
  if (!platformMode) {
    const done = await database.auditEvent.findFirst({
      where: { action: DAILY_AUDIT_ACTION, entityId: dayKey },
      select: { id: true }
    });
    if (done) return;
  }

  let result: AutoLeadHuntResult | null = null;
  try {
    result = await runAutoLeadHunt(database, now);
  } catch (error) {
    // OpenStreetMap can be busy; do not mark the day done, so a later tick retries.
    console.error(`[lead-hunt-auto] run failed (will retry):`, error instanceof Error ? error.message : error);
    return;
  }

  // If no contactable business was found, do NOT mark the day done: a later
  // tick retries, so the owner still gets a lead before waking up.
  if (result.reason === "no_contactable_business") return;

  const platformLeadCreated = result.reason === "platform_lead_checklist_pending";
  try {
    await database.auditEvent.create({
      data: {
        actorType: "SYSTEM",
        action: DAILY_AUDIT_ACTION,
        entityType: "auto_lead_hunt",
        // Platform leads run many times a day, so each run gets its own key.
        entityId: platformLeadCreated ? `${dayKey}:${randomUUID()}` : dayKey,
        metadata: { ...result, area: config.area, categories: config.categories }
      }
    });
  } catch (error) {
    console.error("[lead-hunt-auto] audit save failed:", error instanceof Error ? error.message : error);
  }
}

export function startAutoLeadHunt(database: DatabaseClient): void {
  if (!autoLeadHuntEnabled()) {
    console.log("[lead-hunt-auto] disabled (LEAD_HUNT_ENABLED=off)");
    return;
  }
  const config = autoLeadHuntConfig();
  const intervalMs = Math.max(60_000, Number(process.env.LEAD_HUNT_CHECK_INTERVAL_MS || String(3 * 60 * 1000)) || 180_000);
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    void (async () => {
      try {
        await autoLeadHuntTick(database);
      } catch (error) {
        console.error("[lead-hunt-auto] tick failed:", error instanceof Error ? error.message : error);
      } finally {
        running = false;
      }
    })();
  };
  setTimeout(tick, 15_000).unref();
  setInterval(tick, intervalMs).unref();
  console.log(
    `[lead-hunt-auto] scheduled daily at ${String(config.hourUtc).padStart(2, "0")}:${String(config.minuteUtc).padStart(2, "0")} UTC ` +
    `for "${config.area}" [${config.categories.join(", ")}], source=${config.source}, one lead at a time`
  );
}
