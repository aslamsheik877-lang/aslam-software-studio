// apps/api/src/freelancer.ts
// Freelancer.com integration. Env-gated on FREELANCER_ACCESS_TOKEN.
// Every sync: fetch active projects, keep ones matching studio keywords,
// create a customer enquiry per new project (source "FREELANCER:<projectId>"),
// and automatically generate a demo for each new enquiry.
// Bids are placed only by the auto-bid section below, with the free bid credits.

import type { DatabaseClient } from "@aslam-studio/database";
import { runAutoDemo, type DemoEnquiry } from "./demo.js";
import { canUseAi, countLeadsToday, leadDailyLimit } from "./ai-budget.js";
import { randomUUID } from "node:crypto";

const API_BASE = "https://www.freelancer.com/api";

const DEFAULT_KEYWORDS = [
  "website", "web app", "web application", "software", "portal", "dashboard",
  "react", "next.js", "node", "python", "php", "wordpress", "shopify", "woocommerce",
  "laravel", "django", "api", "crm", "erp", "automation", "scraper", "bot",
  "ecommerce", "e-commerce", "landing page", "frontend", "backend", "full stack",
  "fullstack", "mobile app", "saas"
];

interface FreelancerProject {
  id: number;
  title?: string;
  description?: string;
  preview_description?: string;
  type?: string;
  jobs?: Array<{ name?: string }>;
  skills?: Array<{ name?: string }>;
  budget?: { minimum?: number | null; maximum?: number | null };
  currency?: { code?: string };
  seo_url?: string;
  owner_id?: number | null;
}

function keywords(): string[] {
  const raw = process.env.FREELANCER_KEYWORDS?.trim();
  if (raw === "*") return [];
  if (raw) {
    return raw.split(",").map((k) => k.trim().toLowerCase()).filter(Boolean);
  }
  return DEFAULT_KEYWORDS;
}

function matchesKeywords(project: FreelancerProject, words: string[]): boolean {
  if (!words.length) return true;
  const text = [
    project.title || "",
    project.description || "",
    project.preview_description || "",
    ...(project.jobs || []).map((j) => j.name || ""),
    ...(project.skills || []).map((s) => s.name || "")
  ].join(" \n ").toLowerCase();
  return words.some((word) => text.includes(word));
}

export async function verifyFreelancerToken(token: string): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE}/users/0.1/self/`, {
      headers: { "Freelancer-OAuth-V1": token, "content-type": "application/json" }
    });
    const body = await res.text().catch(() => "");
    if (!res.ok) {
      console.error(`[freelancer] token check failed ${res.status}: ${body.slice(0, 200)}`);
      return false;
    }
    try {
      const data = JSON.parse(body) as { result?: { username?: string; display_name?: string } };
      console.log(`[freelancer] connected as ${data.result?.username || data.result?.display_name || "account"}`);
    } catch {
      console.log("[freelancer] token valid");
    }
    return true;
  } catch (error) {
    console.error("[freelancer] token check error:", error instanceof Error ? error.message : error);
    return false;
  }
}

async function fetchActiveProjects(token: string, limit: number): Promise<FreelancerProject[]> {
  const url =
    `${API_BASE}/projects/0.1/projects/active/?limit=${encodeURIComponent(String(limit))}` +
    `&full_description=true&job_details=true&sort_field=time_updated&reverse_sort=true`;
  const res = await fetch(url, {
    headers: { "Freelancer-OAuth-V1": token, "content-type": "application/json" }
  });
  const body = await res.text().catch(() => "");
  if (!res.ok) {
    console.error(`[freelancer] projects fetch failed ${res.status}: ${body.slice(0, 200)}`);
    return [];
  }
  const data = JSON.parse(body) as { result?: { projects?: FreelancerProject[] } };
  return Array.isArray(data.result?.projects) ? data.result!.projects! : [];
}

function toEnquiryInput(project: FreelancerProject): {
  name: string;
  companyName: null;
  contactEmail: null;
  contactPhone: null;
  projectType: string;
  requirements: string;
  requestedFeatures: string[];
  source: string;
} {
  const title = (project.title || "").trim();
  const name = (title || `Freelancer project ${project.id}`).slice(0, 120);
  const jobs = (project.jobs || []).map((j) => (j.name || "").trim()).filter(Boolean);
  const skillNames = (project.skills || []).map((s) => (s.name || "").trim()).filter(Boolean);
  const projectType = (jobs[0] || "Project").slice(0, 80);

  const desc = (project.description || project.preview_description || title || "").trim();
  const currency = project.currency?.code || "USD";
  const min = project.budget?.minimum;
  const max = project.budget?.maximum;
  let budgetLine = "";
  if (typeof min === "number" || typeof max === "number") {
    const amount = typeof min === "number" && typeof max === "number" && max > min
      ? `${min} - ${max}`
      : String(typeof min === "number" ? min : max);
    budgetLine = `Budget: ${currency} ${amount} (${project.type || "fixed"})`;
  }
  const requirements = [desc, budgetLine].filter(Boolean).join("\n\n").slice(0, 5000);

  const features: string[] = [];
  const seen = new Set<string>();
  for (const item of [...jobs, ...skillNames]) {
    const value = item.slice(0, 200);
    const key = value.toLowerCase();
    if (!value || seen.has(key)) continue;
    seen.add(key);
    features.push(value);
    if (features.length >= 30) break;
  }

  return {
    name: name.length >= 2 ? name : `Freelancer project ${project.id}`,
    companyName: null,
    contactEmail: null,
    contactPhone: null,
    projectType,
    requirements,
    requestedFeatures: features,
    source: `FREELANCER:${project.id}`
  };
}

export async function syncFreelancerProjects(database: DatabaseClient): Promise<void> {
  const token = process.env.FREELANCER_ACCESS_TOKEN?.trim();
  if (!token) {
    console.log("[freelancer] sync skipped: FREELANCER_ACCESS_TOKEN not set");
    return;
  }
  try {
    const fetchLimit = Math.min(50, Math.max(1, Number(process.env.FREELANCER_PROJECT_LIMIT || "20") || 20));
    const configuredMaxNew = Math.min(20, Math.max(1, Number(process.env.FREELANCER_MAX_NEW || "5") || 5));

    // Daily lead cap across all auto sources, so AI quota stays free for demos
    // and for the final product of approved customers.
    const leadLimit = leadDailyLimit();
    const leadsToday = await countLeadsToday();
    const remainingToday = Math.max(0, leadLimit - leadsToday);
    if (remainingToday <= 0) {
      console.log(`[freelancer] sync skipped: daily lead limit reached (${leadsToday}/${leadLimit})`);
      return;
    }
    const maxNew = Math.min(configuredMaxNew, remainingToday);
    const words = keywords();

    const projects = await fetchActiveProjects(token, fetchLimit);
    const matched = projects.filter((p) => matchesKeywords(p, words));
    console.log(`[freelancer] fetched ${projects.length} projects, ${matched.length} matched keywords`);

    let created = 0;
    for (const project of matched) {
      if (created >= maxNew) break;
      // Keep AI budget for the demo of each new lead; stop when only reserve is left.
      const budget = await canUseAi("demo");
      if (!budget.allowed) {
        console.log(`[freelancer] sync stopped: ${budget.reason} (used ${budget.used}/${budget.limit})`);
        break;
      }
      const input = toEnquiryInput(project);
      const existing = await database.customerEnquiry.findFirst({
        where: { source: input.source },
        select: { id: true }
      });
      if (existing) continue;

      const enquiry = await database.$transaction(async (tx) => {
        const record = await tx.customerEnquiry.create({
          data: {
            ...input,
            requestedFeatures: input.requestedFeatures,
            status: "NEW"
          },
          select: { id: true, status: true, createdAt: true }
        });
        await tx.auditEvent.create({
          data: {
            actorType: "SYSTEM",
            action: "customer_enquiry.freelancer_imported",
            entityType: "customer_enquiry",
            entityId: record.id,
            metadata: { source: input.source, title: input.name, projectType: input.projectType }
          }
        });
        await tx.outboxEvent.create({
          data: {
            eventKey: randomUUID(),
            eventType: "customer.enquiry.received",
            aggregateType: "customer_enquiry",
            aggregateId: record.id,
            payload: { enquiryId: record.id, source: "FREELANCER" }
          }
        });
        return record;
      });
      created += 1;
      console.log(`[freelancer] imported enquiry=${enquiry.id} source=${input.source} title=${input.name.slice(0, 60)}`);

      // Auto-generate a demo for the new lead (same pipeline as website enquiries).
      const demoEnquiry: DemoEnquiry = {
        id: enquiry.id,
        name: input.name,
        companyName: input.companyName,
        contactEmail: input.contactEmail,
        contactPhone: input.contactPhone,
        projectType: input.projectType,
        requirements: input.requirements,
        requestedFeatures: input.requestedFeatures,
        source: input.source
      };
      await runAutoDemo(database, demoEnquiry);
    }
    console.log(`[freelancer] sync complete: created ${created} new enquiries`);
  } catch (error) {
    console.error("[freelancer] sync failed:", error instanceof Error ? error.message : error);
  }
}

export interface FreelancerMessageResult {
  status: "sent" | "no_thread" | "failed" | "not_configured";
  detail?: string;
  threadId?: number;
}

// ---- Fast-response auto-bid -------------------------------------------------
// Places a low bid on a fresh, low-competition Freelancer project with the short
// message (checklist link + demo sample) so the client sees our offer before
// other freelancers. One bid per lead. Daily cap protects the free bid credits.
// When the free bid limit is over, auto-bid pauses by itself until the next
// month reset and the owner gets one short note (no repeated alerts).

export function freelancerAutoBidEnabled(): boolean {
  const raw = (process.env.FREELANCER_AUTO_BID ?? "on").trim().toLowerCase();
  return !["off", "0", "false", "no"].includes(raw);
}

export function freelancerAutoBidDailyLimit(): number {
  const raw = process.env.FREELANCER_AUTO_BID_DAILY_LIMIT?.trim() ? Number(process.env.FREELANCER_AUTO_BID_DAILY_LIMIT) : NaN;
  if (!Number.isFinite(raw)) return 10;
  return Math.min(100, Math.max(0, Math.floor(raw)));
}

const AUTO_BID_DEFAULT_AMOUNT: Record<string, number> = {
  USD: 20,
  EUR: 20,
  GBP: 20,
  AUD: 30,
  CAD: 30,
  INR: 1500,
  AED: 75,
  SAR: 75,
  PKR: 2000,
  BDT: 1500,
  NGN: 5000
};

// Low bid amount per currency. FREELANCER_AUTO_BID_AMOUNT overrides it.
export function autoBidAmountFor(currency: string | null): number {
  const raw = process.env.FREELANCER_AUTO_BID_AMOUNT?.trim() ? Number(process.env.FREELANCER_AUTO_BID_AMOUNT) : NaN;
  if (Number.isFinite(raw) && raw > 0) return Math.round(raw * 100) / 100;
  const code = (currency || "USD").toUpperCase();
  return AUTO_BID_DEFAULT_AMOUNT[code] ?? 20;
}

function autoBidPeriodDays(): number {
  const raw = process.env.FREELANCER_BID_PERIOD_DAYS?.trim() ? Number(process.env.FREELANCER_BID_PERIOD_DAYS) : NaN;
  if (!Number.isFinite(raw)) return 2;
  return Math.min(30, Math.max(1, Math.floor(raw)));
}

let cachedBidderId: number | null = null;

async function freelancerBidderId(token: string): Promise<number | null> {
  if (cachedBidderId) return cachedBidderId;
  const fromEnv = Number(process.env.FREELANCER_BIDDER_ID);
  if (Number.isFinite(fromEnv) && fromEnv > 0) {
    cachedBidderId = fromEnv;
    return cachedBidderId;
  }
  try {
    const res = await fetch(`${API_BASE}/users/0.1/self/`, {
      headers: { "Freelancer-OAuth-V1": token, "content-type": "application/json" }
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { result?: { id?: number } };
    const id = Number(data.result?.id);
    if (Number.isFinite(id) && id > 0) {
      cachedBidderId = id;
      return id;
    }
    return null;
  } catch {
    return null;
  }
}

export interface FreelancerAutoBidInput {
  enquiryId: string;
  projectId: string;
  title: string;
  currency: string | null;
  bidCount: number | null;
  budgetMin?: number | null;
  budgetType?: string | null;
  checklistUrl: string | null;
  message: string;
}

// Freelancer blocks bids on high hourly projects until the account is verified.
function needsVerifiedForBid(currency: string | null, budgetMin: number | null, budgetType: string | null): boolean {
  if (budgetType !== "hourly" || budgetMin === null) return false;
  const code = (currency || "USD").toUpperCase();
  if (["USD", "EUR", "GBP", "CAD", "AUD"].includes(code)) return budgetMin >= 50;
  if (code === "INR") return budgetMin >= 4000;
  if (code === "AED" || code === "SAR") return budgetMin >= 200;
  return budgetMin >= 50;
}

// Freelancer answers HTTP 400 with error_code BID_LIMIT_EXCEEDED ("You have
// used all of your bids.") when the free bid credits are over.
export function isFreelancerBidLimitError(status: number, body: string): boolean {
  return (
    status === 402 ||
    /BID_LIMIT_EXCEEDED|used all of your bids|not enough bids|bid limit|no bids (left|remaining)/i.test(body)
  );
}

// Free bids reset at the start of the next month (UTC).
export function bidLimitResetAt(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

interface AutoBidPause {
  until: Date | null;
}

async function latestAutoBidPause(database: DatabaseClient): Promise<AutoBidPause | null> {
  try {
    const latest = await database.auditEvent.findFirst({
      where: { action: "freelancer_auto_bid.paused" },
      orderBy: { createdAt: "desc" },
      select: { metadata: true }
    });
    if (!latest) return null;
    const meta = (latest.metadata ?? null) as { until?: unknown } | null;
    const untilRaw = typeof meta?.until === "string" ? Date.parse(meta.until) : NaN;
    return { until: Number.isFinite(untilRaw) ? new Date(untilRaw) : null };
  } catch {
    return null;
  }
}

async function hadRecentAutoBidFailure(database: DatabaseClient, now: Date): Promise<boolean> {
  try {
    const latest = await database.auditEvent.findFirst({
      where: { action: "freelancer_auto_bid.failed" },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true }
    });
    if (!latest) return false;
    return now.getTime() - new Date(latest.createdAt).getTime() < 24 * 60 * 60 * 1000;
  } catch {
    return false;
  }
}

export interface FreelancerAutoBidResult {
  status: "placed" | "skipped" | "failed" | "not_configured" | "disabled";
  bidId?: number;
  amount?: number;
  currency?: string;
  detail?: string;
}

export async function placeFreelancerAutoBid(
  database: DatabaseClient,
  input: FreelancerAutoBidInput
): Promise<FreelancerAutoBidResult> {
  if (!freelancerAutoBidEnabled()) return { status: "disabled" };
  const token = process.env.FREELANCER_ACCESS_TOKEN?.trim();
  if (!token) return { status: "not_configured", detail: "FREELANCER_ACCESS_TOKEN missing" };
  const { sendOwnerAlert } = await import("./notifications.js");
  const title = input.title.trim().slice(0, 80) || `project ${input.projectId}`;
  try {
    // One bid per lead.
    const already = await database.auditEvent.findFirst({
      where: { action: "freelancer_auto_bid.placed", entityType: "customer_enquiry", entityId: input.enquiryId },
      select: { id: true }
    });
    if (already) return { status: "skipped", detail: "already_bid" };

    // Free bids are over: stay quiet and skip bids until the reset date.
    const pause = await latestAutoBidPause(database);
    if (pause?.until && pause.until.getTime() > Date.now()) {
      return { status: "skipped", detail: "bid_limit_paused" };
    }

    // Daily cap: keep some free bid credits for the owner.
    const limit = freelancerAutoBidDailyLimit();
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    const usedToday = limit > 0
      ? await database.auditEvent.count({
          where: { action: "freelancer_auto_bid.placed", createdAt: { gte: startOfDay } }
        })
      : 0;
    if (usedToday >= limit) {
      console.log(`[freelancer] auto-bid skipped for project ${input.projectId}: daily cap reached (${usedToday}/${limit})`);
      return { status: "skipped", detail: "daily_limit" };
    }

    if (needsVerifiedForBid(input.currency, input.budgetMin ?? null, input.budgetType ?? null)) {
      console.log(`[freelancer] auto-bid skipped for project ${input.projectId}: verification needed for this high hourly budget`);
      return { status: "skipped", detail: "verified_required" };
    }

    const bidderId = await freelancerBidderId(token);
    if (!bidderId) return { status: "failed", detail: "bidder id not found" };
    const currency = (input.currency || "USD").toUpperCase();
    // Low bid, but never below the project's own minimum (the API rejects that).
    const amount = Math.max(autoBidAmountFor(currency), input.budgetMin ?? 0);
    const period = autoBidPeriodDays();
    const res = await fetch(`${API_BASE}/projects/0.1/bids/`, {
      method: "POST",
      headers: { "Freelancer-OAuth-V1": token, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        project_id: Number(input.projectId),
        bidder_id: bidderId,
        amount,
        period,
        milestone_percentage: 100,
        description: input.message.slice(0, 1500)
      })
    });
    const body = await res.text().catch(() => "");
    if (!res.ok) {
      const detail = `HTTP ${res.status}: ${body.slice(0, 200)}`;
      console.error(`[freelancer] auto-bid failed for project ${input.projectId}: ${detail}`);
      const now = new Date();
      await database.auditEvent.create({
        data: {
          actorType: "SYSTEM",
          action: "freelancer_auto_bid.failed",
          entityType: "customer_enquiry",
          entityId: input.enquiryId,
          metadata: { enquiryId: input.enquiryId, projectId: input.projectId, amount, currency, detail } as never
        }
      }).catch(() => undefined);

      if (isFreelancerBidLimitError(res.status, body)) {
        // Free bid limit is over: pause auto-bid until reset. One short note the
        // first time only; after that the bot stays quiet and keeps saving leads.
        const resetAt = bidLimitResetAt(now);
        const until = pause?.until && pause.until.getTime() > resetAt.getTime() ? pause.until : resetAt;
        await database.auditEvent.create({
          data: {
            actorType: "SYSTEM",
            action: "freelancer_auto_bid.paused",
            entityType: "customer_enquiry",
            entityId: input.enquiryId,
            metadata: { reason: "bid_limit", until: until.toISOString(), projectId: input.projectId } as never
          }
        }).catch(() => undefined);
        console.log(`[freelancer] bid limit over: auto-bid paused until ${until.toISOString()}`);
        if (!pause) {
          await sendOwnerAlert(
            "Freelancer bid limit khatam — auto-bid pause",
            [
              "Freelancer ka free bid limit is mahine khatam ho gaya. Bot ne auto-bid pause kar diya hai.",
              "Leads admin panel me save hote rahenge. Kuch manually karne ki zarurat nahi.",
              `Reset ke baad (${until.toISOString().slice(0, 10)}) bot khud phir bid karega.`
            ].join("\n")
          );
        }
        return { status: "failed", detail };
      }

      // Other failures: at most one note per day, and no to-do list for the owner.
      if (!(await hadRecentAutoBidFailure(database, now))) {
        await sendOwnerAlert(
          `Auto-bid nahi laga (lead save hai): ${title}`,
          [
            `Freelancer par auto-bid nahi laga (${detail}).`,
            "Lead admin panel me save hai. Bot agle lead par khud try karega."
          ].join("\n")
        );
      }
      return { status: "failed", detail };
    }
    let bidId: number | undefined;
    try {
      const data = JSON.parse(body) as { result?: { id?: number } };
      if (typeof data.result?.id === "number") bidId = data.result.id;
    } catch {
      // ignore parse errors; the bid response shape can change
    }

    // If a project chat thread already exists, send the same short message there too.
    let threadSend: FreelancerMessageResult | null = null;
    try {
      threadSend = await sendFreelancerProjectMessage(input.projectId, input.message);
    } catch {
      threadSend = null;
    }

    await database.auditEvent.create({
      data: {
        actorType: "SYSTEM",
        action: "freelancer_auto_bid.placed",
        entityType: "customer_enquiry",
        entityId: input.enquiryId,
        metadata: {
          enquiryId: input.enquiryId,
          projectId: input.projectId,
          bidId: bidId ?? null,
          amount,
          currency,
          period,
          bidCount: input.bidCount,
          threadSend: threadSend?.status || null
        } as never
      }
    });
    console.log(
      `[freelancer] auto-bid placed: project=${input.projectId} bid=${bidId ?? "-"} amount=${amount} ${currency} period=${period}d thread=${threadSend?.status || "-"}`
    );
    await sendOwnerAlert(
      `Auto-bid lag gaya: ${title}`,
      [
        `Freelancer par bid laga diya: ${amount} ${currency}, ${period} din. (Project par pehle ${input.bidCount ?? "?"} bids the.)`,
        "Bid message me checklist link aur free demo sample dono hain, isliye client pehle hume dekhega.",
        input.checklistUrl ? `Checklist: ${input.checklistUrl}` : "",
        `Project: https://www.freelancer.com/projects/${input.projectId}`
      ].filter(Boolean).join("\n")
    );
    return { status: "placed", ...(bidId !== undefined ? { bidId } : {}), amount, currency };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unknown error";
    console.error(`[freelancer] auto-bid error for project ${input.projectId}:`, detail);
    return { status: "failed", detail };
  }
}

// Demo message sent to the client in the Freelancer project chat after the
// checklist is filled. Built from the client's own checklist details.
export function buildFreelancerDemoMessage(input: {
  previewUrl: string;
  businessName?: string | null;
  features?: string[];
}): string {
  const name = (input.businessName || "").trim().slice(0, 80);
  const features = (input.features || [])
    .map((f) => f.trim())
    .filter(Boolean)
    .slice(0, 6);
  const lines = [
    name
      ? `Hi, thanks for filling the checklist for ${name}.`
      : "Hi, thanks for filling the checklist.",
    "",
    "Your free demo website is ready. Open it on your phone or computer:",
    input.previewUrl
  ];
  if (features.length) lines.push("", `It includes: ${features.join(", ")}.`);
  lines.push(
    "",
    "Tell me what you think. I can change the text, photos, colours or prices. If you like it, we can start the full website.",
    "- ASLAM Software Studio"
  );
  return lines.join("\n").slice(0, 4000);
}

async function findFreelancerProjectThreadId(token: string, projectId: string): Promise<number | null> {
  try {
    const res = await fetch(`${API_BASE}/messages/0.1/threads/?limit=100&offset=0&thread_details=true`, {
      headers: { "Freelancer-OAuth-V1": token, "content-type": "application/json" }
    });
    if (!res.ok) return null;
    type ThreadItem = {
      id?: number;
      context?: { type?: string; id?: number | string };
      thread?: { id?: number; context?: { type?: string; id?: number | string } };
    };
    const data = (await res.json()) as { result?: { threads?: ThreadItem[] } };
    const list: ThreadItem[] = Array.isArray(data.result?.threads) ? data.result!.threads! : [];
    for (const item of list) {
      const thread = item.thread || item;
      if (thread.context?.type === "project" && String(thread.context.id) === projectId) {
        const id = Number(thread.id ?? item.id);
        if (Number.isFinite(id) && id > 0) return id;
      }
    }
    return null;
  } catch (error) {
    console.error("[freelancer] thread lookup error:", error instanceof Error ? error.message : error);
    return null;
  }
}

// Sends a message to the client in the Freelancer project chat. A project chat
// thread exists only after the client / bid chat starts; when it does not exist
// yet the caller retries later.
export async function sendFreelancerProjectMessage(
  projectId: string,
  message: string
): Promise<FreelancerMessageResult> {
  const token = process.env.FREELANCER_ACCESS_TOKEN?.trim();
  if (!token) return { status: "not_configured", detail: "FREELANCER_ACCESS_TOKEN missing" };
  const threadId = await findFreelancerProjectThreadId(token, projectId);
  if (!threadId) return { status: "no_thread", detail: "Project chat thread not started yet" };
  try {
    const res = await fetch(`${API_BASE}/messages/0.1/threads/${threadId}/messages/`, {
      method: "POST",
      headers: { "Freelancer-OAuth-V1": token, "content-type": "application/x-www-form-urlencoded" },
      body: `message=${encodeURIComponent(message)}`
    });
    const body = await res.text().catch(() => "");
    if (!res.ok) {
      console.error(`[freelancer] send message failed ${res.status}: ${body.slice(0, 200)}`);
      return { status: "failed", threadId, detail: `HTTP ${res.status}: ${body.slice(0, 160)}` };
    }
    console.log(`[freelancer] demo message sent: project=${projectId} thread=${threadId}`);
    return { status: "sent", threadId, detail: `thread ${threadId}` };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "network error";
    console.error("[freelancer] send message error:", detail);
    return { status: "failed", threadId, detail };
  }
}

async function sentDemoEnquiryIds(database: DatabaseClient): Promise<Set<string>> {
  try {
    const events = await database.auditEvent.findMany({
      where: { action: "demo_workspace.sent_to_customer" },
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
  } catch {
    return new Set<string>();
  }
}

// Retries demo delivery on Freelancer: for each checklist demo that is ready
// but not sent yet, sends the demo link as soon as the project chat exists.
export async function sendPendingFreelancerDemos(database: DatabaseClient, now: Date = new Date()): Promise<number> {
  const token = process.env.FREELANCER_ACCESS_TOKEN?.trim();
  if (!token) return 0;
  const since = new Date(now.getTime() - 7 * 86_400_000);
  const readyEvents = await database.auditEvent.findMany({
    where: { action: "client_checklist.demo_ready", createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
    take: 40,
    select: { entityId: true, metadata: true }
  });
  if (!readyEvents.length) return 0;
  const sent = await sentDemoEnquiryIds(database);
  let sentCount = 0;
  for (const event of readyEvents) {
    const enquiryId = event.entityId;
    const meta = (event.metadata || {}) as { previewUrl?: unknown; enquiryId?: unknown };
    const previewUrl = typeof meta.previewUrl === "string" ? meta.previewUrl : "";
    if (!enquiryId || !previewUrl || sent.has(enquiryId)) continue;
    try {
      const enquiry = await database.customerEnquiry.findUnique({
        where: { id: enquiryId },
        select: {
          id: true, name: true, companyName: true, source: true, requestedFeatures: true,
          checklist: { select: { businessName: true } }
        }
      });
      if (!enquiry || !enquiry.source.startsWith("PLATFORM:FREELANCER:")) continue;
      const projectId = enquiry.source.slice("PLATFORM:FREELANCER:".length);
      const features = Array.isArray(enquiry.requestedFeatures)
        ? (enquiry.requestedFeatures as unknown[]).filter((f): f is string => typeof f === "string")
        : [];
      const message = buildFreelancerDemoMessage({
        previewUrl,
        businessName: enquiry.checklist?.businessName || enquiry.companyName || enquiry.name,
        features
      });
      const result = await sendFreelancerProjectMessage(projectId, message);
      if (result.status !== "sent") continue;
      sent.add(enquiryId);
      sentCount += 1;
      await database.auditEvent.create({
        data: {
          actorType: "SYSTEM",
          action: "demo_workspace.sent_to_customer",
          entityType: "customer_enquiry",
          entityId: enquiryId,
          metadata: {
            enquiryId, channels: { freelancer: true }, auto: true,
            platform: "FREELANCER", projectId, threadId: result.threadId ?? null
          } as never
        }
      });
      const { sendOwnerAlert } = await import("./notifications.js");
      await sendOwnerAlert(
        `Demo Freelancer chat par bhej diya gaya: ${enquiry.checklist?.businessName || enquiry.name}`,
        `Client ko demo link Freelancer project chat me bhej diya gaya.\n\nDemo: ${previewUrl}\nProject: ${projectId}\n`
      );
    } catch (error) {
      console.error("[freelancer] pending demo send failed:", error instanceof Error ? error.message : error);
    }
  }
  return sentCount;
}

export function startFreelancerDemoSender(database: DatabaseClient): void {
  if (!process.env.FREELANCER_ACCESS_TOKEN?.trim()) return;
  const rawAuto = (process.env.FREELANCER_AUTO_SEND ?? "on").trim().toLowerCase();
  if (["off", "0", "false", "no"].includes(rawAuto)) {
    console.log("[freelancer] demo auto-send disabled (FREELANCER_AUTO_SEND=off)");
    return;
  }
  const intervalMs = Math.max(60_000, Number(process.env.FREELANCER_SEND_CHECK_INTERVAL_MS || "300000") || 300_000);
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    void (async () => {
      try {
        await sendPendingFreelancerDemos(database);
      } catch (error) {
        console.error("[freelancer] demo sender tick failed:", error instanceof Error ? error.message : error);
      } finally {
        running = false;
      }
    })();
  };
  setTimeout(tick, 90_000).unref();
  setInterval(tick, intervalMs).unref();
  console.log(`[freelancer] demo auto-send retry scheduled every ${Math.round(intervalMs / 60_000)} min`);
}

export function startFreelancerSync(database: DatabaseClient): void {
  const token = process.env.FREELANCER_ACCESS_TOKEN?.trim();
  if (!token) {
    console.log("[freelancer] auto-sync disabled: FREELANCER_ACCESS_TOKEN not set");
    return;
  }
  const intervalMs = Math.max(60_000, Number(process.env.FREELANCER_SYNC_INTERVAL_MS || "1800000") || 1800000);
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    void (async () => {
      try {
        await verifyFreelancerToken(token);
        await syncFreelancerProjects(database);
      } finally {
        running = false;
      }
    })();
  };
  setTimeout(tick, 15_000).unref();
  setInterval(tick, intervalMs).unref();
  console.log(`[freelancer] auto-sync scheduled every ${Math.round(intervalMs / 60_000)} min`);
}
