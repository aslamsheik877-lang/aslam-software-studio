// apps/api/src/platform-hunt.ts
// Free online-demand lead hunt. No token, no API key, no paid tool.
//
// Sources (public pages only):
//  - Freelancer.com public active-projects API (plain JSON, no token)
//  - PeoplePerHour public job listing page (embedded JSON, no token)
//
// Only EASY website projects are kept: landing page, business website, booking
// form, menu / catalogue, portfolio. Projects that need paid tools are skipped:
// payment gateway / checkout, Shopify, WordPress / Elementor hosting, Wix,
// Webflow, mobile apps, ads, SEO-only, design-only.
//
// Checklist-first: each lead gets an enquiry, a checklist link and an internal
// outreach note. No demo is built here and no platform credits are spent.

import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "@aslam-studio/database";
import { countLeadsToday, leadDailyLimit } from "./ai-budget.js";
import { buildChecklistOutreach, ensureChecklistLink } from "./client-checklist.js";
import { placeFreelancerAutoBid } from "./freelancer.js";
import { BROWSER_UA } from "./web-search.js";

export const PLATFORM_SOURCE_PREFIX = "PLATFORM:";
const FREELANCER_API = "https://www.freelancer.com/api/projects/0.1/projects/active/";
const PEOPLEPERHOUR_URL = "https://www.peopleperhour.com/freelance-jobs/technology-programming";

export type PlatformName = "FREELANCER" | "PEOPLEPERHOUR";

const PLATFORM_LABEL: Record<PlatformName, string> = {
  FREELANCER: "Freelancer.com",
  PEOPLEPERHOUR: "PeoplePerHour"
};

export const DEFAULT_FREELANCER_QUERIES = [
  "website",
  "landing page",
  "web design",
  "web developer",
  "business website",
  "website design",
  "portfolio",
  "booking website"
];

export interface PlatformProject {
  platform: PlatformName;
  id: string;
  title: string;
  description: string;
  url: string;
  budget: string | null;
  postedAt: string | null;
  clientName: string | null;
  // Freelancer: number of bids already placed (null when the platform hides it).
  bidCount: number | null;
  // Currency code of the project budget (used for the auto-bid amount).
  currency: string | null;
  // Numeric budget limits and type ("fixed" | "hourly") for a valid low bid.
  budgetMin: number | null;
  budgetMax: number | null;
  budgetType: string | null;
}

export interface PlatformLeadScore {
  keep: boolean;
  score: number;
  reasons: string[];
  features: string[];
  skipReason?: string;
}

// A project that clearly asks for a website / landing page.
const WEBSITE_RE =
  /\b(landing page|website|web site|web design|web designer|web developer|web development|web page|webpage|business site|portfolio|booking (?:site|website|form|system)|appointment (?:site|website|form|system)|online menu|digital menu|catalog(?:ue)?)\b/i;

// Needs a paid tool / paid platform / paid hosting. We skip these.
const PAID_TOOL_RE =
  /\b(payment gateway|online payments?|payment integration|accept payments?|stripe|paypal|razorpay|checkout|add to cart|e-?commerce|ecommerce|shopify|woocommerce|wordpress|elementor|wix|webflow|squarespace|magento|prestashop|opencart|laravel|django|react native|flutter|android|ios app|mobile app|hosting|host server|dedicated server|gohighlevel|highlevel|crm|domain name|upload (?:my |the )?website|website upload|migrat\w+)\b/i;

// Not our easy static-website service.
const NOT_EASY_RE =
  /\b(seo|ppc|google ads|and ads|\bads\b|backlinks?|lead generation|lead gen|generate (?:\w+ )?leads|website leads|sales partner|sales closer|appointment setter|commission[- ]only|social media management|content writing|website content|content edit\w*|edit konten|konten\w*|blog writing|copywriting|copy writing|website copy|video editing|video editor|logo design|banner design|3d model\w*|figma|ui\/ux|coreldraw|amazon seller|catalogue operator|data analysis|saas|chatbot|ai agent|ai website|business automation|automation|claude|chatgpt|openai|artifact|machine learning|tensorflow|scraping|scraper|data extraction|data entry|translat\w*|terjemahan|transcri\w*|virtual assistant|internship|unpaid|full[- ]time|per year|salary|clone|cloning)\b/i;

function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name]?.trim() ? Number(process.env[name]) : NaN;
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(raw)));
}

export function platformHuntEnabled(): boolean {
  const raw = (process.env.PLATFORM_HUNT_ENABLED ?? "on").trim().toLowerCase();
  return !["off", "0", "false", "no"].includes(raw);
}

export function platformHuntMaxAgeDays(): number {
  return envInt("PLATFORM_HUNT_MAX_AGE_DAYS", 14, 1, 60);
}

// Fast-response window: only fresh projects (default 48 hours old or newer).
export function platformHuntMaxAgeHours(): number {
  if (process.env.PLATFORM_HUNT_MAX_AGE_HOURS?.trim()) {
    return envInt("PLATFORM_HUNT_MAX_AGE_HOURS", 48, 1, 24 * 60);
  }
  if (process.env.PLATFORM_HUNT_MAX_AGE_DAYS?.trim()) {
    return platformHuntMaxAgeDays() * 24;
  }
  return 48;
}

// Low-competition cap. Live data: easy website projects on Freelancer usually
// have 25-150 bids within hours, so default 100 keeps leads coming; the
// quietest + freshest project is always picked first. PLATFORM_HUNT_MAX_BIDS
// can lower it (for example 20).
export function platformHuntMaxBids(): number {
  return envInt("PLATFORM_HUNT_MAX_BIDS", 100, 0, 500);
}

// Free sample demo shown in the first bid message.
export function platformSampleDemoUrl(): string {
  const raw = process.env.PLATFORM_SAMPLE_DEMO_URL?.trim();
  if (raw && /^https?:\/\//i.test(raw)) return raw;
  const base = (process.env.PUBLIC_BASE_URL || process.env.APP_URL || "https://aslam-software-studio-production.up.railway.app")
    .trim()
    .replace(/\/+$/, "");
  return `${base}/demos/cafe`;
}

export function freelancerQueries(): string[] {
  const raw = (process.env.PLATFORM_HUNT_QUERIES || "").trim();
  if (!raw) return DEFAULT_FREELANCER_QUERIES;
  const list = raw.split(",").map((q) => q.trim()).filter(Boolean).slice(0, 12);
  return list.length ? list : DEFAULT_FREELANCER_QUERIES;
}

// Decodes a JSON string body (without the outer quotes) that came from a
// JSON.parse-able payload or from an escaped HTML blob.
function decodeJsonString(raw: string): string {
  try {
    const value = JSON.parse(`"${raw}"`) as unknown;
    return typeof value === "string" ? value : raw;
  } catch {
    return raw;
  }
}

function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

function unixToIso(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  const ms = value > 10_000_000_000 ? value : value * 1000;
  const date = new Date(ms);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function formatBudget(currency: string | null, min: unknown, max: unknown, type: string | null): string | null {
  const lo = typeof min === "number" && Number.isFinite(min) && min > 0 ? min : null;
  const hi = typeof max === "number" && Number.isFinite(max) && max > 0 ? max : null;
  if (lo === null && hi === null) return null;
  const amount = lo !== null && hi !== null && hi > lo ? `${lo} - ${hi}` : String(lo ?? hi);
  const cur = currency ? `${currency} ` : "";
  return `${cur}${amount}${type ? ` (${type})` : ""}`.trim();
}

interface FreelancerRawProject {
  id?: number | string;
  title?: string;
  description?: string;
  preview_description?: string;
  status?: string;
  type?: string;
  seo_url?: string;
  currency?: { code?: string };
  budget?: { minimum?: number | null; maximum?: number | null };
  bid_stats?: { bid_count?: number | null };
  time_updated?: number;
  submitdate?: number;
}

// Parses the public Freelancer.com projects payload. Closed projects are dropped.
export function parseFreelancerProjects(payload: unknown): PlatformProject[] {
  const result = (payload as { result?: { projects?: unknown; id?: unknown } } | null)?.result;
  const list = Array.isArray(result?.projects)
    ? result!.projects!
    : result && typeof result === "object" && result.id !== undefined
      ? [result]
      : [];
  const out: PlatformProject[] = [];
  for (const item of list as FreelancerRawProject[]) {
    const id = item?.id !== undefined && item?.id !== null ? String(item.id) : "";
    const title = cleanText(item?.title, 160);
    if (!id || title.length < 4) continue;
    if (item?.status && item.status.toLowerCase() === "closed") continue;
    const seo = cleanText(item?.seo_url, 200).replace(/^\/+/, "");
    const url = seo
      ? `https://www.freelancer.com/projects/${seo}${/\.html?$/i.test(seo) ? "" : ".html"}`
      : `https://www.freelancer.com/projects/${id}`;
    const description = cleanText(item?.description || item?.preview_description, 4000);
    const bidCountRaw = item?.bid_stats?.bid_count;
    const bidCount = typeof bidCountRaw === "number" && Number.isFinite(bidCountRaw) && bidCountRaw >= 0
      ? Math.floor(bidCountRaw)
      : null;
    const toAmount = (v: unknown): number | null =>
      typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
    const budgetMin = toAmount(item?.budget?.minimum) ?? toAmount(item?.budget?.maximum);
    const budgetMax = toAmount(item?.budget?.maximum) ?? budgetMin;
    out.push({
      platform: "FREELANCER",
      id,
      title,
      description,
      url,
      budget: formatBudget(
        cleanText(item?.currency?.code, 8) || null,
        item?.budget?.minimum,
        item?.budget?.maximum,
        cleanText(item?.type, 20) || null
      ),
      postedAt: unixToIso(item?.submitdate) || unixToIso(item?.time_updated),
      clientName: null,
      bidCount,
      currency: cleanText(item?.currency?.code, 8) || null,
      budgetMin,
      budgetMax,
      budgetType: cleanText(item?.type, 20).toLowerCase() || null
    });
  }
  return out;
}

// Parses the public PeoplePerHour job listing page (embedded JSON blob).
export function parsePeoplePerHourHtml(html: string): PlatformProject[] {
  const out: PlatformProject[] = [];
  const headRe = /"proj_id":(\d+),"title":"((?:[^"\\]|\\.)*)"/g;
  const heads: Array<{ id: string; title: string; index: number; end: number }> = [];
  let match: RegExpExecArray | null;
  while ((match = headRe.exec(html)) !== null) {
    heads.push({ id: match[1]!, title: decodeJsonString(match[2]!), index: match.index, end: headRe.lastIndex });
  }
  for (let i = 0; i < heads.length; i += 1) {
    const head = heads[i]!;
    const stop = i + 1 < heads.length ? heads[i + 1]!.index : Math.min(html.length, head.end + 12_000);
    const seg = html.slice(head.end, stop);
    const title = cleanText(head.title, 160);
    if (title.length < 4) continue;
    const descMatch = seg.match(/"proj_desc":"((?:[^"\\]|\\.)*)"/);
    const urlMatch = seg.match(/"url":"((?:[^"\\]|\\.)*)"/);
    const budgetMatch = seg.match(/"budget":([\d.]+)/);
    const currencyMatch = seg.match(/"currency":"([A-Z]{3})"/);
    const postedMatch = seg.match(/"posted_dt":"([^"]+)"/);
    const clientMatch = seg.match(/"public_name":"((?:[^"\\]|\\.)*)"/);
    const rawUrl = urlMatch ? decodeJsonString(urlMatch[1]!) : "";
    const url = /^https?:\/\//i.test(rawUrl)
      ? rawUrl
      : `https://www.peopleperhour.com/freelance-jobs/technology-programming`;
    const budgetValue = budgetMatch ? Number(budgetMatch[1]) : NaN;
    const currency = currencyMatch?.[1] || "";
    const postedRaw = postedMatch?.[1] ? postedMatch[1].replace(" ", "T") : "";
    const posted = postedRaw && Number.isFinite(Date.parse(postedRaw)) ? new Date(`${postedRaw}Z`).toISOString() : null;
    out.push({
      platform: "PEOPLEPERHOUR",
      id: head.id,
      title,
      description: descMatch ? cleanText(decodeJsonString(descMatch[1]!), 4000) : "",
      url,
      budget: currency && Number.isFinite(budgetValue) && budgetValue > 0 ? `${currency} ${budgetValue}` : null,
      postedAt: posted,
      clientName: clientMatch ? cleanText(decodeJsonString(clientMatch[1]!), 80) || null : null,
      bidCount: null,
      currency: currency || null,
      budgetMin: currency && Number.isFinite(budgetValue) && budgetValue > 0 ? budgetValue : null,
      budgetMax: currency && Number.isFinite(budgetValue) && budgetValue > 0 ? budgetValue : null,
      budgetType: null
    });
  }
  return out;
}

function featuresFor(text: string): string[] {
  const low = text.toLowerCase();
  const features = ["Home page", "Mobile friendly", "Contact form"];
  if (/whatsapp/.test(low)) features.push("WhatsApp button");
  if (/booking|appointment|reservation/.test(low)) features.push("Booking form");
  if (/menu|price list|prices/.test(low)) features.push("Services / menu / prices");
  if (/catalog(?:ue)?/.test(low)) features.push("Product catalogue");
  if (/gallery|photos?|images?/.test(low)) features.push("Photo gallery");
  if (/map|location|address/.test(low)) features.push("Location + Google Maps");
  if (/arabic|bilingual|two languages/.test(low)) features.push("Arabic + English language");
  return Array.from(new Set(features)).slice(0, 10);
}

// Decides if a project is an easy, no-paid-tool website lead and scores it.
// Fast-response rules: fresh projects only, few bids only, newest + quietest first.
export function scorePlatformProject(
  project: PlatformProject,
  now: Date = new Date(),
  maxAgeHours: number = platformHuntMaxAgeHours(),
  maxBids: number | null = platformHuntMaxBids()
): PlatformLeadScore {
  const title = (project.title || "").trim();
  const description = (project.description || "").trim();
  const text = `${title}\n${description}`;
  const skip = (skipReason: string): PlatformLeadScore => ({ keep: false, score: 0, reasons: [], features: [], skipReason });

  if (title.length < 4) return skip("empty title");
  if (NOT_EASY_RE.test(title)) return skip("not an easy website project");
  if (PAID_TOOL_RE.test(text)) return skip("needs a paid tool / paid platform");
  if (!WEBSITE_RE.test(title)) return skip("title is not about a website");

  // Too much competition: the client already has many offers.
  if (maxBids !== null && project.bidCount !== null && project.bidCount > maxBids) {
    return skip(`too many bids (${project.bidCount} > ${maxBids})`);
  }

  let ageHours: number | null = null;
  if (project.postedAt) {
    const posted = Date.parse(project.postedAt);
    if (Number.isFinite(posted)) {
      ageHours = Math.max(0, (now.getTime() - posted) / 3_600_000);
      if (ageHours > maxAgeHours) return skip(`older than ${maxAgeHours} hour(s)`);
    }
  }

  const low = text.toLowerCase();
  const reasons: string[] = [];
  let score = 25;

  if (/landing page|one[- ]page|single page/i.test(title)) {
    score += 12;
    reasons.push("landing page project");
  } else {
    score += 8;
    reasons.push("website project");
  }
  if (/restaurant|cafe|salon|clinic|gym|hotel|real estate|store|shop|bakery|school|tutor|agency|studio|law|dentist/i.test(title)) {
    score += 6;
    reasons.push("local business website");
  }
  if (/booking|appointment|reservation|menu|price list|catalog(?:ue)?|portfolio/i.test(text)) {
    score += 8;
    reasons.push("simple pages: booking / menu / catalogue");
  }
  if (/whatsapp|contact form|enquiry|inquiry/i.test(text)) {
    score += 5;
    reasons.push("contact / WhatsApp flow (no payment gateway)");
  }
  if (/static|html|css|simple|basic|from scratch|new website|redesign|fix/i.test(low)) {
    score += 4;
    reasons.push("simple static delivery");
  }
  if (project.budget) {
    score += 3;
    reasons.push(`budget listed (${project.budget})`);
  }
  if (project.bidCount !== null) {
    if (project.bidCount <= 3) {
      score += 12;
      reasons.push(`only ${project.bidCount} bid(s)`);
    } else if (project.bidCount <= 8) {
      score += 9;
      reasons.push(`${project.bidCount} bids`);
    } else if (project.bidCount <= 15) {
      score += 5;
      reasons.push(`${project.bidCount} bids`);
    } else {
      score += 2;
      reasons.push(`${project.bidCount} bids`);
    }
  }
  if (ageHours !== null) {
    if (ageHours <= 1) {
      score += 15;
      reasons.push("posted less than 1 hour ago");
    } else if (ageHours <= 6) {
      score += 10;
      reasons.push("posted in the last 6 hours");
    } else if (ageHours <= 24) {
      score += 6;
      reasons.push("posted today");
    } else {
      score += 2;
      reasons.push(`posted ${Math.floor(ageHours / 24)} day(s) ago`);
    }
  }

  return { keep: true, score, reasons, features: featuresFor(text) };
}

async function fetchFreelancerProjects(queries: string[]): Promise<{ projects: PlatformProject[]; error?: string }> {
  const all = new Map<string, PlatformProject>();
  let lastError: string | undefined;
  for (const query of queries) {
    try {
      const url =
        `${FREELANCER_API}?limit=100&query=${encodeURIComponent(query)}` +
        "&full_description=true&job_details=true&sort=latest";
      const res = await fetch(url, {
        headers: { "user-agent": BROWSER_UA, accept: "application/json" },
        signal: AbortSignal.timeout(15_000)
      });
      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
        continue;
      }
      const payload = (await res.json()) as unknown;
      for (const project of parseFreelancerProjects(payload)) {
        if (!all.has(project.id)) all.set(project.id, project);
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : "network error";
    }
  }
  return { projects: [...all.values()], ...(all.size ? {} : { error: lastError || "no projects" }) };
}

// Fetches one Freelancer project by id (used when the owner picks a project).
async function fetchFreelancerProjectById(id: string): Promise<{ projects: PlatformProject[]; error?: string }> {
  try {
    const res = await fetch(
      `https://www.freelancer.com/api/projects/0.1/projects/${encodeURIComponent(id)}/?full_description=true&job_details=true`,
      {
        headers: { "user-agent": BROWSER_UA, accept: "application/json" },
        signal: AbortSignal.timeout(15_000)
      }
    );
    if (!res.ok) return { projects: [], error: `HTTP ${res.status}` };
    const payload = (await res.json()) as unknown;
    return { projects: parseFreelancerProjects(payload) };
  } catch (error) {
    return { projects: [], error: error instanceof Error ? error.message : "network error" };
  }
}

async function fetchPeoplePerHourProjects(): Promise<{ projects: PlatformProject[]; error?: string }> {
  try {
    const res = await fetch(PEOPLEPERHOUR_URL, {
      headers: { "user-agent": BROWSER_UA, accept: "text/html" },
      signal: AbortSignal.timeout(15_000)
    });
    if (!res.ok) return { projects: [], error: `HTTP ${res.status}` };
    const html = await res.text();
    return { projects: parsePeoplePerHourHtml(html) };
  } catch (error) {
    return { projects: [], error: error instanceof Error ? error.message : "network error" };
  }
}

export interface PlatformOutreachInput {
  platform: PlatformName;
  title: string;
  url: string;
  budget: string | null;
  checklistUrl: string;
  sampleDemoUrl?: string;
}

export interface PlatformOutreach {
  channel: string;
  message: string;
  planText: string;
}

// First message for an online project: short, checklist link first, free demo
// sample second. The demo itself is built only after the checklist is filled.
// Reply happens from the studio's free account on the platform.
export function buildPlatformOutreach(input: PlatformOutreachInput): PlatformOutreach {
  const label = PLATFORM_LABEL[input.platform];
  const shortTitle = input.title.trim().slice(0, 80) || "your website project";
  const sampleUrl = input.sampleDemoUrl || platformSampleDemoUrl();
  const message =
    `Hi, 2-minute checklist for your "${shortTitle}" website: ${input.checklistUrl}\n` +
    `Free demo sample: ${sampleUrl}\n` +
    `I can deliver the full website in 2 days — clean, fast, mobile-friendly.\n` +
    `The first demo is free, no obligation. — ASLAM Software Studio`;
  const channel =
    `Reply on ${label} from your free account (do not buy bids, credits or connectors). ` +
    (input.platform === "FREELANCER"
      ? "On Freelancer the studio bot sends the bid and this message by itself; nothing to copy by hand."
      : "The studio bot prepares the message below for the project chat.");
  const planText = [
    "--- ONLINE PROJECT — CHECKLIST FIRST (demo NOT built yet) ---",
    `Project: ${shortTitle} (${label}) | Budget: ${input.budget || "not listed"}`,
    `Project link: ${input.url}`,
    `Checklist link: ${input.checklistUrl}`,
    `Demo sample: ${sampleUrl}`,
    "",
    `1) Which channel first: ${channel}`,
    "",
    "2) Message to send (copy and paste):",
    message,
    "",
    "3) After the client submits the checklist:",
    "The demo website is built automatically from the checklist and uploaded photos.",
    "For Freelancer leads the demo link is sent to the project chat automatically (when the chat exists).",
    "The owner gets email alerts on checklist submit and when the demo is ready/sent.",
    "On Freelancer the studio bot also places the bid with this short message right away (low competition projects only).",
    "If the client does not fill the checklist within the wait hours, the next daily lead hunt can continue."
  ].join("\n");
  return { channel, message, planText: planText.slice(0, 4900) };
}

export type ChecklistSendKind = "PLATFORM" | "WHATSAPP" | "EMAIL" | "LINK";

export interface ChecklistSendTarget {
  kind: ChecklistSendKind;
  url: string | null;
  label: string;
  clientMessage: string;
}

// One-click checklist send: picks the client's page (Freelancer / PeoplePerHour
// project page, WhatsApp chat or email compose) and the short ready message that
// carries the checklist link. Works for every lead source.
export function buildChecklistSendTarget(input: {
  source?: string | null;
  requirements?: string | null;
  name: string;
  companyName?: string | null;
  phone?: string | null;
  email?: string | null;
  checklistUrl: string;
}): ChecklistSendTarget {
  const source = String(input.source || "");
  const requirements = String(input.requirements || "");
  const linkMatch = requirements.match(/Project link:\s*(https?:\/\/\S+)/i);
  let platform: PlatformName | null = null;
  if (/^(?:PLATFORM:)?FREELANCER:/i.test(source)) platform = "FREELANCER";
  else if (/^(?:PLATFORM:)?PEOPLEPERHOUR:/i.test(source)) platform = "PEOPLEPERHOUR";

  let projectUrl = linkMatch ? linkMatch[1]! : "";
  if (!projectUrl && platform === "FREELANCER") {
    const id = source.split(":").pop() || "";
    if (/^\d+$/.test(id)) projectUrl = `https://www.freelancer.com/projects/${id}`;
  }

  if (platform && projectUrl) {
    const outreach = buildPlatformOutreach({
      platform,
      title: input.name,
      url: projectUrl,
      budget: null,
      checklistUrl: input.checklistUrl
    });
    return {
      kind: "PLATFORM",
      url: projectUrl,
      label: `${PLATFORM_LABEL[platform]} project page`,
      clientMessage: outreach.message
    };
  }

  const outreach = buildChecklistOutreach({
    name: input.name,
    companyName: input.companyName ?? null,
    phone: input.phone ?? null,
    email: input.email ?? null,
    checklistUrl: input.checklistUrl
  });
  const digits = String(input.phone || "").replace(/\D/g, "");
  if (digits.length >= 7) {
    return {
      kind: "WHATSAPP",
      url: `https://wa.me/${digits}`,
      label: "WhatsApp chat",
      clientMessage: outreach.whatsappEnglish
    };
  }
  if (input.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)) {
    return {
      kind: "EMAIL",
      url: `mailto:${input.email}`,
      label: "Email compose",
      clientMessage: outreach.emailBody
    };
  }
  if (platform) {
    const fallback = buildPlatformOutreach({
      platform,
      title: input.name,
      url: projectUrl || "",
      budget: null,
      checklistUrl: input.checklistUrl
    });
    return { kind: "LINK", url: null, label: "Checklist link", clientMessage: fallback.message };
  }
  return { kind: "LINK", url: null, label: "Checklist link", clientMessage: outreach.whatsappEnglish };
}

export interface PlatformHuntOptions {
  maxLeads?: number;
  now?: Date;
  // When set, only this one online project is checked (owner picked it).
  target?: { platform: PlatformName; id: string };
}

export interface PlatformHuntResult {
  found: number;
  matched: number;
  created: Array<{
    id: string;
    name: string;
    platform: PlatformName;
    url: string;
    budget: string | null;
    score: number;
    reasons: string[];
    checklistUrl?: string;
  }>;
  skipped: number;
  limitReached: boolean;
  leadsToday: number;
  leadLimit: number;
  sources: Array<{ platform: PlatformName; fetched: number; error?: string }>;
}

async function savePlatformOutreachNote(
  database: DatabaseClient,
  enquiryId: string,
  checklistUrl: string,
  platform: PlatformName
): Promise<void> {
  try {
    await database.customerEnquiry.update({ where: { id: enquiryId }, data: { status: "QUALIFYING" } });
    await database.auditEvent.create({
      data: {
        actorType: "SYSTEM",
        action: "client_checklist.link_ready",
        entityType: "customer_enquiry",
        entityId: enquiryId,
        metadata: { checklistUrl, platform }
      }
    });
  } catch (error) {
    console.error("[platform-hunt] outreach audit failed:", error instanceof Error ? error.message : error);
  }
}

export async function huntPlatformLeads(
  database: DatabaseClient,
  options: PlatformHuntOptions = {}
): Promise<PlatformHuntResult> {
  const now = options.now ?? new Date();
  const leadLimit = leadDailyLimit();
  let leadsToday = await countLeadsToday(now);
  const runCap = Math.min(5, Math.max(1, options.maxLeads ?? 1));
  const target = options.target;
  const maxAgeHours = platformHuntMaxAgeHours();
  // An owner-picked project (target) is always checked; the bid-count filter
  // applies only to automatic hunts.
  const maxBids = target ? null : platformHuntMaxBids();
  const result: PlatformHuntResult = {
    found: 0,
    matched: 0,
    created: [],
    skipped: 0,
    limitReached: false,
    leadsToday,
    leadLimit,
    sources: []
  };

  if (leadsToday >= leadLimit) {
    result.limitReached = true;
    return result;
  }

  const [freelancer, peopleperhour] = target
    ? [
        target.platform === "FREELANCER"
          ? await fetchFreelancerProjectById(target.id)
          : { projects: [] as PlatformProject[] },
        { projects: [] as PlatformProject[] }
      ]
    : await Promise.all([fetchFreelancerProjects(freelancerQueries()), fetchPeoplePerHourProjects()]);
  result.sources.push({
    platform: "FREELANCER",
    fetched: freelancer.projects.length,
    ...(freelancer.error ? { error: freelancer.error } : {})
  });
  result.sources.push({
    platform: "PEOPLEPERHOUR",
    fetched: peopleperhour.projects.length,
    ...(peopleperhour.error ? { error: peopleperhour.error } : {})
  });

  const projects = [...freelancer.projects, ...peopleperhour.projects];
  result.found = projects.length;

  const candidates: Array<{ project: PlatformProject; score: number; reasons: string[]; features: string[] }> = [];
  for (const project of projects) {
    if (target && (project.platform !== target.platform || project.id !== target.id)) continue;
    const scored = scorePlatformProject(project, now, maxAgeHours, maxBids);
    if (!scored.keep) {
      result.skipped += 1;
      continue;
    }
    candidates.push({ project, score: scored.score, reasons: scored.reasons, features: scored.features });
  }
  result.matched = candidates.length;
  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (Date.parse(b.project.postedAt || "") || 0) - (Date.parse(a.project.postedAt || "") || 0);
  });

  for (const candidate of candidates) {
    if (leadsToday >= leadLimit || result.created.length >= runCap) {
      result.limitReached = true;
      break;
    }
    const { project, score, reasons, features } = candidate;
    const source = `${PLATFORM_SOURCE_PREFIX}${project.platform}:${project.id}`;
    const existing = await database.customerEnquiry.findFirst({
      where: { source: { in: [source, `${project.platform}:${project.id}`] } },
      select: { id: true }
    });
    if (existing) {
      result.skipped += 1;
      continue;
    }

    const platformLabel = PLATFORM_LABEL[project.platform];
    const requirements = [
      `Online project posted on ${platformLabel}: "${project.title}".`,
      `Project link: ${project.url}`,
      project.budget ? `Budget: ${project.budget}` : "Budget: not listed",
      project.clientName ? `Client name on platform: ${project.clientName}` : "",
      project.description ? `Project description:\n${project.description}` : "",
      `Why this lead: ${reasons.join("; ")} (score ${score}).`,
      "Easy delivery (no paid tools needed): static website with WhatsApp / booking / contact form. No payment gateway and no paid hosting required for the free demo.",
      `Lead source: online platform hunt (${platformLabel}, free public listing).`
    ].filter(Boolean).join("\n").slice(0, 5000);

    const record = await database.$transaction(async (tx) => {
      const created = await tx.customerEnquiry.create({
        data: {
          name: project.title.slice(0, 120),
          companyName: project.clientName || null,
          contactEmail: null,
          contactPhone: null,
          projectType: "Website",
          requirements,
          requestedFeatures: features,
          status: "NEW",
          source
        },
        select: { id: true }
      });
      await tx.auditEvent.create({
        data: {
          actorType: "SYSTEM",
          action: "customer_enquiry.platform_lead_imported",
          entityType: "customer_enquiry",
          entityId: created.id,
          metadata: {
            source,
            platform: project.platform,
            title: project.title,
            url: project.url,
            budget: project.budget,
            postedAt: project.postedAt,
            score,
            reasons
          } as never
        }
      });
      await tx.outboxEvent.create({
        data: {
          eventKey: randomUUID(),
          eventType: "customer.enquiry.received",
          aggregateType: "customer_enquiry",
          aggregateId: created.id,
          payload: { enquiryId: created.id, source: "PLATFORM", platform: project.platform }
        }
      });
      return created;
    });

    let checklistUrl: string | undefined;
    let outreachMessage = "";
    try {
      const link = await ensureChecklistLink(database, record.id);
      checklistUrl = link.url;
      const outreach = buildPlatformOutreach({
        platform: project.platform,
        title: project.title,
        url: project.url,
        budget: project.budget,
        checklistUrl: link.url
      });
      outreachMessage = outreach.message;
      const owner = await database.user.findFirst({
        where: { status: "ACTIVE" },
        orderBy: { createdAt: "asc" },
        select: { id: true }
      });
      if (owner) {
        await database.customerEnquiryMessage.create({
          data: { enquiryId: record.id, authorUserId: owner.id, body: outreach.planText, visibility: "INTERNAL" }
        });
      }
      await savePlatformOutreachNote(database, record.id, link.url, project.platform);
    } catch (error) {
      console.error("[platform-hunt] checklist link failed:", error instanceof Error ? error.message : error);
    }

    // Fast response: on Freelancer, place the bid with the short message right
    // away (checklist + demo sample), before other freelancers reply.
    if (project.platform === "FREELANCER" && outreachMessage) {
      try {
        await placeFreelancerAutoBid(database, {
          enquiryId: record.id,
          projectId: project.id,
          title: project.title,
          currency: project.currency,
          bidCount: project.bidCount,
          budgetMin: project.budgetMin,
          budgetType: project.budgetType,
          checklistUrl: checklistUrl || null,
          message: outreachMessage
        });
      } catch (error) {
        console.error("[platform-hunt] auto-bid failed:", error instanceof Error ? error.message : error);
      }
    }

    leadsToday += 1;
    result.leadsToday = leadsToday;
    result.created.push({
      id: record.id,
      name: project.title.slice(0, 120),
      platform: project.platform,
      url: project.url,
      budget: project.budget,
      score,
      reasons,
      ...(checklistUrl ? { checklistUrl } : {})
    });
    console.log(
      `[platform-hunt] created lead "${project.title.slice(0, 60)}" (${project.platform}) id=${record.id} score=${score}`
    );
  }

  console.log(
    `[platform-hunt] found=${result.found} matched=${result.matched} created=${result.created.length} skipped=${result.skipped} leadsToday=${result.leadsToday}/${leadLimit}`
  );
  return result;
}
