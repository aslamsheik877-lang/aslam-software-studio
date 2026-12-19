// apps/api/src/owner-actions.ts
// Owner-approved one-time actions, executed on server boot.
//
// The owner asks for something that needs production data (send a demo to a lead,
// run an extra lead hunt). Each action is listed here with a unique key. On boot
// the server runs every action that has not run before. An audit event
// "owner_action.started" is written BEFORE the action runs, so a restart or
// redeploy can never repeat an action (no double email / double WhatsApp).
// Actions are removed from this list after they have run.

import type { DatabaseClient } from "@aslam-studio/database";
import { runAutoLeadHunt } from "./lead-hunt-auto.js";
import { sendDemoReadyNotification } from "./notifications.js";
import { fetchPage } from "./web-search.js";
import { runAutoDemo, type DemoEnquiry } from "./demo.js";
import { collectDemoImages } from "./demo-images.js";
import { researchLead } from "./lead-research.js";
import { researchCompetitors } from "./competitor-research.js";
import { saveOutreachPlan } from "./outreach-plan.js";

export interface OwnerActionContext {
  database: DatabaseClient;
}

export interface OwnerAction {
  key: string;
  description: string;
  run: (ctx: OwnerActionContext) => Promise<Record<string, unknown>>;
}

const IGNORED_EMAIL =
  /(aslam[-_.]?software|aslamstudio|freebuff|example\.(com|org|net)|sentry|wixpress|domain\.com|cloudflare|googleapis|schema\.org|gstatic\.com)/i;
const FILE_TLDS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "css", "js", "ico", "bmp", "avif", "woff", "woff2"]);

// First real email address in free text (skips image file names and our own
// domains). Exported for tests.
export function extractEmailFromText(text: string): string | null {
  const matches = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || [];
  for (const raw of matches) {
    const email = raw.trim().toLowerCase().replace(/[.,;:]+$/, "");
    if (email.length > 120) continue;
    const tld = email.split(".").pop() || "";
    if (FILE_TLDS.has(tld)) continue;
    if (IGNORED_EMAIL.test(email)) continue;
    return email;
  }
  return null;
}

async function findEmailOnWebsite(requirements: string): Promise<string | null> {
  const direct = requirements.match(/Website:\s*(https?:\/\/[^\s|),]+)/i)?.[1] || "";
  let base = direct.trim();
  if (!base) {
    const anyUrl = requirements.match(/https?:\/\/[^\s|),]+/i)?.[0] || "";
    if (!/facebook\.com|instagram\.com|wa\.me|whatsapp\.com/i.test(anyUrl)) base = anyUrl;
  }
  if (!/^https?:\/\//i.test(base)) return null;
  try {
    base = new URL(base).origin;
  } catch {
    return null;
  }
  for (const path of ["", "/contact", "/contact-us", "/about"]) {
    const page = await fetchPage(base + path, { timeoutMs: 9000, maxBytes: 250_000 });
    if (!page) continue;
    const email = extractEmailFromText(page.html);
    if (email) return email;
  }
  return null;
}

// Sends the latest Crowne Plaza demo to the hotel by email + WhatsApp (whichever
// contact details exist). Records the same "sent to customer" audit event as the
// admin "Send demo" button, so the pipeline and the lead-hunt gate see it.
function crownePlazaSender(options: { emailOverride?: string; whatsapp?: boolean } = {}) {
  return async function sendCrownePlazaDemo({ database }: OwnerActionContext): Promise<Record<string, unknown>> {
  const recent = await database.customerEnquiry.findMany({
    where: { source: { startsWith: "AUTO-MAPS:" } },
    orderBy: { createdAt: "desc" },
    take: 30,
    select: {
      id: true, name: true, companyName: true, contactEmail: true, contactPhone: true,
      projectType: true, requirements: true
    }
  });
  const enquiry = recent.find((item) => /crowne\s*plaza/i.test(item.name));
  if (!enquiry) throw new Error("Crowne Plaza lead not found");
  const demo = await database.demoWorkspace.findFirst({
    where: { enquiryId: enquiry.id },
    orderBy: { revision: "desc" },
    select: { id: true, name: true, previewUrl: true, revision: true }
  });
  if (!demo || !demo.previewUrl) throw new Error("Crowne Plaza demo not found");

  const storedEmail = enquiry.contactEmail?.trim().toLowerCase() || "";
  const email =
    (options.emailOverride && !IGNORED_EMAIL.test(options.emailOverride) ? options.emailOverride.trim().toLowerCase() : null) ||
    (storedEmail && !IGNORED_EMAIL.test(storedEmail) ? storedEmail : null) ||
    extractEmailFromText(enquiry.requirements || "") ||
    (await findEmailOnWebsite(enquiry.requirements || ""));
  const phone = enquiry.contactPhone || null;
  const wantWhatsapp = options.whatsapp !== false;

  if (email && email !== enquiry.contactEmail) {
    await database.customerEnquiry.update({ where: { id: enquiry.id }, data: { contactEmail: email } });
  }
  const channels = { email: Boolean(email), whatsapp: wantWhatsapp && Boolean(phone) };
  const result = await sendDemoReadyNotification(
    {
      enquiry: {
        name: enquiry.name,
        companyName: enquiry.companyName,
        contactEmail: email,
        contactPhone: phone,
        projectType: enquiry.projectType
      },
      demoName: demo.name,
      previewUrl: demo.previewUrl
    },
    channels
  );
  await database.auditEvent.create({
    data: {
      actorType: "SYSTEM",
      action: "demo_workspace.sent_to_customer",
      entityType: "demo_workspace",
      entityId: demo.id,
      metadata: {
        enquiryId: enquiry.id,
        channels,
        result: { email: result.email.status, whatsapp: result.whatsapp.status },
        via: "owner_action"
      } as never
    }
  });
  return {
    enquiryId: enquiry.id,
    enquiry: enquiry.name,
    demoRevision: demo.revision,
    demoUrl: demo.previewUrl,
    email: email || null,
    emailStatus: result.email.status,
    emailDetail: result.email.detail || null,
    phone: phone || null,
    whatsappStatus: result.whatsapp.status,
    whatsappDetail: result.whatsapp.detail || null
  };
  };
}

async function runNextLeadHunt({ database }: OwnerActionContext): Promise<Record<string, unknown>> {
  const result = await runAutoLeadHunt(database);
  await database.auditEvent.create({
    data: {
      actorType: "SYSTEM",
      action: "lead_hunt.auto_owner_requested",
      entityType: "auto_lead_hunt",
      entityId: new Date().toISOString(),
      metadata: { ...result } as never
    }
  });
  return { ...result };
}

// Rebuilds the latest open auto lead demo with the new premium look: upgraded AI
// design prompt + AI-generated preview images when real photos are missing, then
// saves the owner outreach plan as an internal note. Nothing is sent to the lead.
async function rebuildTahliyaDemo({ database }: OwnerActionContext): Promise<Record<string, unknown>> {
  const leads = await database.customerEnquiry.findMany({
    where: { source: { startsWith: "AUTO-MAPS:" } },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: {
      id: true, name: true, companyName: true, contactEmail: true, contactPhone: true,
      projectType: true, requirements: true, requestedFeatures: true, source: true
    }
  });
  const lead = leads.find((item) => /التحلية/.test(item.name));
  if (!lead) throw new Error("Tahliya cafe lead not found");
  const requestedFeatures = Array.isArray(lead.requestedFeatures) ? (lead.requestedFeatures as string[]) : [];
  const brief = await researchLead(
    database,
    {
      id: lead.id,
      name: lead.name,
      companyName: lead.companyName,
      contactEmail: lead.contactEmail,
      contactPhone: lead.contactPhone,
      projectType: lead.projectType,
      requirements: lead.requirements
    },
    requestedFeatures
  );
  await researchCompetitors(
    database,
    {
      id: lead.id,
      name: lead.name,
      companyName: lead.companyName,
      projectType: lead.projectType,
      requirements: lead.requirements
    },
    brief
  );
  const images = await collectDemoImages(brief, lead.name, { category: brief.category });
  const fresh = await database.customerEnquiry.findUnique({
    where: { id: lead.id },
    select: { requirements: true }
  });
  const demoEnquiry: DemoEnquiry = {
    id: lead.id,
    name: lead.name,
    companyName: lead.companyName,
    contactEmail: lead.contactEmail,
    contactPhone: lead.contactPhone,
    projectType: lead.projectType,
    requirements: fresh?.requirements || lead.requirements,
    requestedFeatures,
    source: lead.source
  };
  const demo = await runAutoDemo(database, demoEnquiry, { notify: false, images, bespoke: true });
  if (!demo) throw new Error("Tahliya demo rebuild failed");
  await saveOutreachPlan(database, lead.id, {
    name: lead.name,
    companyName: lead.companyName,
    city: brief.city,
    country: brief.country,
    category: brief.category,
    language: brief.language,
    rtl: brief.rtl,
    phone: lead.contactPhone,
    email: lead.contactEmail,
    demoUrl: demo.previewUrl,
    hasWebsite: Boolean(brief.website)
  });
  return {
    leadId: lead.id,
    leadName: lead.name,
    demoUrl: demo.previewUrl,
    revision: demo.revision,
    usedAi: demo.usedAi,
    images: images.length,
    imageSources: images.map((image) => image.source)
  };
}

export const OWNER_ACTIONS: OwnerAction[] = [
  {
    key: "2026-12-19-rebuild-tahliya-demo-premium-look-v2",
    description: "Rebuild the open Tahliya cafe demo with the new premium design, AI preview images and owner outreach plan (not sent)",
    run: rebuildTahliyaDemo
  }
];

export async function runOwnerActions(database: DatabaseClient): Promise<void> {
  for (const action of OWNER_ACTIONS) {
    try {
      const done = await database.auditEvent.findFirst({
        where: { action: "owner_action.executed", entityId: action.key },
        select: { id: true }
      });
      if (done) continue;
      const started = await database.auditEvent.findFirst({
        where: { action: "owner_action.started", entityId: action.key },
        select: { id: true }
      });
      if (started) {
        console.log(`[owner-action] ${action.key} already started before; not repeating it`);
        continue;
      }
      console.log(`[owner-action] starting: ${action.key} (${action.description})`);
      await database.auditEvent.create({
        data: {
          actorType: "SYSTEM",
          action: "owner_action.started",
          entityType: "owner_action",
          entityId: action.key,
          metadata: { description: action.description }
        }
      });
      const result = await action.run({ database });
      await database.auditEvent.create({
        data: {
          actorType: "SYSTEM",
          action: "owner_action.executed",
          entityType: "owner_action",
          entityId: action.key,
          metadata: { ok: true, result } as never
        }
      });
      console.log(`[owner-action] ${action.key} done: ${JSON.stringify(result).slice(0, 600)}`);
    } catch (error) {
      console.error(`[owner-action] ${action.key} failed:`, error instanceof Error ? error.message : error);
    }
  }
}
