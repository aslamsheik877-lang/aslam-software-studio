// apps/api/src/lead-hunt-auto.ts
// Daily automatic lead hunt (zero cost: free OpenStreetMap data + free web research +
// free images + template demos).
//
// Rules:
//  - Runs once a day at LEAD_HUNT_HOUR_UTC:LEAD_HUNT_MINUTE_UTC (default 05:00 UTC
//    = 08:00 Saudi time, after the owner sleeps and before the owner wakes).
//  - Fixed area + categories come from env (default Riyadh, Saudi Arabia + all 6).
//  - Finds ONE lead per run, with a phone or email collected, and prepares its
//    free template demo, so the owner wakes up to a lead that is ready to review.
//  - One active lead at a time: while an auto-found lead still waits for the
//    owner to review and send its demo (no "sent to customer" audit event and no
//    final product delivered yet), the next hunt is skipped. Once the demo is
//    sent, the pipeline moves on, so a lead that never replies does not block it.

import type { DatabaseClient } from "@aslam-studio/database";
import { countLeadsToday, leadDailyLimit } from "./ai-budget.js";
import { runAutoDemo, type DemoEnquiry } from "./demo.js";
import { huntLocalBusinesses, MAP_CATEGORIES } from "./maps-hunt.js";
import { researchLead } from "./lead-research.js";
import { researchCompetitors } from "./competitor-research.js";
import { collectDemoImages } from "./demo-images.js";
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

export function autoLeadHuntConfig(): {
  area: string;
  categories: string[];
  hourUtc: number;
  minuteUtc: number;
  radiusMeters: number;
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
    radiusMeters: envInt("LEAD_HUNT_RADIUS_METERS", 15000, 500, 30000)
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
  database: DatabaseClient
): Promise<{ id: string; name: string } | null> {
  const openLeads = await database.customerEnquiry.findMany({
    where: {
      source: { startsWith: AUTO_LEAD_SOURCE_PREFIX },
      demoWorkspaces: { none: { deliveredAt: { not: null } } }
    },
    orderBy: { createdAt: "desc" },
    take: 25,
    select: { id: true, name: true }
  });
  if (!openLeads.length) return null;
  const sent = await sentEnquiryIds(database);
  return pickOpenLead(openLeads, sent);
}

export async function runAutoLeadHunt(
  database: DatabaseClient,
  now: Date = new Date()
): Promise<AutoLeadHuntResult> {
  const config = autoLeadHuntConfig();

  // One active lead at a time: do not hunt again until the last auto lead's
  // demo is sent to the customer (or its final product is delivered).
  const openLead = await findOpenAutoLead(database);
  if (openLead) {
    console.log(`[lead-hunt-auto] skipped: lead "${openLead.name}" (${openLead.id}) is waiting for owner review / demo send`);
    return { ran: false, reason: "active_lead_not_sent", leadId: openLead.id, leadName: openLead.name };
  }

  const leadLimit = leadDailyLimit();
  const leadsToday = await countLeadsToday(now);
  if (leadsToday >= leadLimit) {
    console.log(`[lead-hunt-auto] skipped: daily lead limit reached (${leadsToday}/${leadLimit})`);
    return { ran: false, reason: "daily_lead_limit" };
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
  let demoUrl: string | undefined;
  if (full) {
    const requestedFeatures = Array.isArray(full.requestedFeatures) ? (full.requestedFeatures as string[]) : [];
    // Step 1: collect the lead's details (website, phone, country, currency,
    // language, images) before building the demo.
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
    // reading). Saved on the enquiry so every demo step follows the market.
    await researchCompetitors(database, {
      id: full.id,
      name: full.name,
      companyName: full.companyName,
      projectType: full.projectType,
      requirements: full.requirements
    }, brief);
    // Step 3: automatic photos (lead website photos + free licensed photos of
    // the lead's city + category), embedded into the demo gallery.
    const images = await collectDemoImages(brief, full.name, { category: brief.category || created.category });
    // Read the requirements again so the demo gets both research blocks.
    const fresh = await database.customerEnquiry.findUnique({
      where: { id: full.id },
      select: { requirements: true }
    });
    const demoEnquiry: DemoEnquiry = {
      id: full.id,
      name: full.name,
      companyName: full.companyName,
      contactEmail: full.contactEmail,
      contactPhone: full.contactPhone,
      projectType: full.projectType,
      requirements: fresh?.requirements || full.requirements,
      requestedFeatures,
      source: full.source
    };
    // Bespoke AI demo from the research + competitor brief (falls back to the
    // premium template when AI is unavailable or the output fails the quality
    // gate). notify=false: the owner checks the demo in the admin panel and sends
    // it to the customer after approval.
    const demo = await runAutoDemo(database, demoEnquiry, { notify: false, images, bespoke: true });
    demoUrl = demo?.previewUrl;
    if (demoUrl) {
      console.log(`[lead-hunt-auto] demo ready for OWNER review (not sent to customer): ${demoUrl}`);
      // Save a ready-to-use approach plan (channel, WhatsApp / email text, call
      // script, follow-up timing) as an internal note on the lead for the owner.
      await saveOutreachPlan(database, full.id, {
        name: full.name,
        companyName: full.companyName,
        city: brief.city,
        country: brief.country,
        category: brief.category || created.category,
        language: brief.language,
        rtl: brief.rtl,
        phone: full.contactPhone,
        email: full.contactEmail,
        demoUrl,
        hasWebsite: Boolean(brief.website)
      });
    }
  }

  console.log(
    `[lead-hunt-auto] created lead "${created.name}" (${created.category}) id=${created.id} ` +
    `phone=${created.phone || "-"} email=${created.email || "-"} score=${created.score ?? "-"} area="${config.area}" ` +
    `why=[${(created.reasons ?? []).join("; ")}]`
  );
  return {
    ran: true,
    reason: "lead_created",
    leadId: created.id,
    leadName: created.name,
    ...(created.score !== undefined ? { leadScore: created.score } : {}),
    ...(created.reasons ? { leadReasons: created.reasons } : {}),
    ...(demoUrl ? { demoUrl } : {})
  };
}

export async function autoLeadHuntTick(database: DatabaseClient, now: Date = new Date()): Promise<void> {
  if (!autoLeadHuntEnabled()) return;
  const config = autoLeadHuntConfig();
  if (!isHuntTimeReached(now, config.hourUtc, config.minuteUtc)) return;

  // One auto run per UTC day (survives restarts; stored as an audit event).
  const dayKey = utcDateKey(now);
  const done = await database.auditEvent.findFirst({
    where: { action: DAILY_AUDIT_ACTION, entityId: dayKey },
    select: { id: true }
  });
  if (done) return;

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

  try {
    await database.auditEvent.create({
      data: {
        actorType: "SYSTEM",
        action: DAILY_AUDIT_ACTION,
        entityType: "auto_lead_hunt",
        entityId: dayKey,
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
  const intervalMs = Math.max(60_000, Number(process.env.LEAD_HUNT_CHECK_INTERVAL_MS || String(10 * 60 * 1000)) || 600_000);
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
  setTimeout(tick, 30_000).unref();
  setInterval(tick, intervalMs).unref();
  console.log(
    `[lead-hunt-auto] scheduled daily at ${String(config.hourUtc).padStart(2, "0")}:${String(config.minuteUtc).padStart(2, "0")} UTC ` +
    `for "${config.area}" [${config.categories.join(", ")}], one lead at a time`
  );
}
