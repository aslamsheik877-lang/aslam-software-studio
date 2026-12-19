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

export const OWNER_ACTIONS: OwnerAction[] = [
  {
    key: "2026-12-19-send-demo-crowne-plaza-riyadh-palace",
    description: "Send the Crowne Plaza Riyadh Palace demo (rev 3) to the hotel by email and WhatsApp",
    run: crownePlazaSender()
  },
  {
    key: "2026-12-19-hunt-next-lead",
    description: "Run the next automatic lead hunt after the Crowne Plaza demo is sent",
    run: runNextLeadHunt
  },
  {
    // First attempt had no lead email (OSM has none) and WhatsApp is blocked by the
    // Meta test-number allow-list. rph@crowneplazariyadh.com is the hotel's official
    // email shown on its IHG hotel page.
    key: "2026-12-19-email-demo-crowne-plaza-official-email",
    description: "Email the Crowne Plaza Riyadh Palace demo to the hotel's official email rph@crowneplazariyadh.com",
    run: crownePlazaSender({ emailOverride: "rph@crowneplazariyadh.com", whatsapp: false })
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
