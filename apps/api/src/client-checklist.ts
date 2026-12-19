// apps/api/src/client-checklist.ts
// Client checklist collected BEFORE a free demo is built.
//
// Why: a free demo costs AI + image + hosting resources. A lead that never
// replies must not burn those credits. The owner (or the daily lead hunt) sends
// one checklist link per lead. The client fills business details, picks features
// and recommended add-ons, and uploads logo/photos/menu. A submitted checklist
// proves real interest and starts the demo build automatically. The demo still
// goes to the owner for approval before it is sent to the client.
//
// Uploaded photos are embedded into the demo as data URIs; files are size-capped
// so the single-file demo stays fast and small.

import { randomBytes } from "node:crypto";
import type { DatabaseClient } from "@aslam-studio/database";
import type { DemoImage } from "./demo-images.js";

export const MAX_CHECKLIST_UPLOADS = 6;
export const MAX_UPLOAD_BYTES = 1_500_000;
export const MAX_TOTAL_UPLOAD_BYTES = 6_000_000;
export const CHECKLIST_WAIT_DEFAULT_HOURS = 48;
const MAX_DEMO_UPLOAD_BYTES = 720_000;
const MAX_DEMO_UPLOAD_IMAGES = 4;

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const ALLOWED_UPLOAD_TYPES = new Set([...IMAGE_TYPES, "application/pdf"]);
export const CHECKLIST_BLOCK_MARKER = "--- Client checklist (filled by customer) ---";

export interface ChecklistOption {
  id: string;
  label: string;
  hint?: string;
  recommended?: boolean;
}

// Core website features the client can pick. Labels are saved as ids.
export const CHECKLIST_NEEDS: ChecklistOption[] = [
  { id: "whatsapp_order", label: "WhatsApp order / booking button" },
  { id: "booking_slots", label: "Booking form with date + time slots" },
  { id: "menu_prices", label: "Services / menu / products with prices" },
  { id: "gallery", label: "Photo gallery" },
  { id: "location_map", label: "Address + Google Maps location" },
  { id: "reviews", label: "Customer reviews / testimonials" },
  { id: "offers", label: "Offers / packages section" },
  { id: "bilingual", label: "Arabic + English language" },
  { id: "contact_form", label: "Contact form (email)" },
  { id: "delivery_info", label: "Delivery / branches / hours info" }
];

// Recommended add-ons. "not_sure" lets a client who does not know say so; the
// studio then suggests what a business like theirs normally needs.
export const CHECKLIST_ADDONS: ChecklistOption[] = [
  { id: "dashboard", label: "Owner dashboard (login)", hint: "All orders in one place, status update, Excel download", recommended: true },
  { id: "online_payment", label: "Online payment on website", hint: "Mada / Visa / Apple Pay (client's own gateway account)", recommended: true },
  { id: "daily_summary", label: "Daily order summary on WhatsApp / email", hint: "Every day end-of-day report for the owner", recommended: true },
  { id: "excel_export", label: "Excel / Google Sheet export of orders", hint: "Daily data for accounting", recommended: true },
  { id: "domain_hosting", label: "Domain + hosting help", hint: "We set up and manage domain + hosting", recommended: true },
  { id: "multi_branch", label: "Multi-branch orders / reports" },
  { id: "staff_logins", label: "Staff logins with limited access" },
  { id: "maintenance", label: "Monthly maintenance & support" },
  { id: "content_writing", label: "Content / menu writing by our team" },
  { id: "not_sure", label: "Not sure — please suggest what my business needs" }
];

const NEED_IDS = new Set(CHECKLIST_NEEDS.map((o) => o.id));
const ADDON_IDS = new Set(CHECKLIST_ADDONS.map((o) => o.id));
export const PAYMENT_GATEWAY_CHOICES = ["NO", "YES", "NOT_SURE"] as const;
export type PaymentGatewayChoice = (typeof PAYMENT_GATEWAY_CHOICES)[number];

export interface ChecklistUpload {
  name: string;
  type: string;
  size: number;
  dataUrl: string;
}

export interface ChecklistValue {
  businessName: string;
  ownerName: string;
  whatsapp: string;
  email: string | null;
  address: string | null;
  timings: string | null;
  socialLinks: string | null;
  about: string;
  offerings: string | null;
  needs: string[];
  addons: string[];
  paymentGateway: PaymentGatewayChoice;
  languages: string | null;
  domainHosting: string | null;
  budget: string | null;
  timeline: string | null;
  notes: string | null;
  uploads: ChecklistUpload[];
}

export type ChecklistValidation =
  | { ok: true; value: ChecklistValue }
  | { ok: false; error: string };

function publicBaseUrl(): string {
  return (process.env.PUBLIC_BASE_URL || process.env.APP_URL || "https://aslam-software-studio-production.up.railway.app")
    .trim()
    .replace(/\/+$/, "");
}

export function checklistPublicUrl(token: string): string {
  return `${publicBaseUrl()}/checklist/${token}`;
}

export function newChecklistToken(): string {
  return randomBytes(18).toString("base64url");
}

export function checklistWaitHours(): number {
  const raw = process.env.CHECKLIST_WAIT_HOURS?.trim() ? Number(process.env.CHECKLIST_WAIT_HOURS) : NaN;
  if (!Number.isFinite(raw)) return CHECKLIST_WAIT_DEFAULT_HOURS;
  return Math.min(24 * 30, Math.max(1, Math.floor(raw)));
}

// True while a pending (unfilled) checklist still blocks the next auto lead.
export function isChecklistStillWaiting(createdAt: Date | string, now: Date = new Date(), waitHours: number = checklistWaitHours()): boolean {
  const time = createdAt instanceof Date ? createdAt.getTime() : Date.parse(String(createdAt));
  if (!Number.isFinite(time)) return false;
  return now.getTime() - time < waitHours * 3_600_000;
}

function cleanText(value: unknown, min: number, max: number): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return min > 0 ? null : null;
  if (trimmed.length < min || trimmed.length > max) return undefined;
  return trimmed;
}

function cleanOptional(value: unknown, max: number): string | null | undefined {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed.length > max) return undefined;
  return trimmed || null;
}

function cleanChoiceList(value: unknown, allowed: Set<string>, max: number): string[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > max) return null;
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") return null;
    if (!allowed.has(entry)) return null;
    if (!out.includes(entry)) out.push(entry);
  }
  return out;
}

function sniffFileType(buffer: Buffer): string | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return "image/png";
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
  return null;
}

function validEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
}

function phoneDigits(value: string): string {
  return value.replace(/\D/g, "");
}

// Validates the public checklist submission (text fields + uploads).
export function validateChecklistSubmission(body: Record<string, unknown>): ChecklistValidation {
  const businessName = cleanText(body.businessName, 2, 160);
  if (!businessName) return { ok: false, error: "Business name is required (2-160 characters)." };
  const ownerName = cleanText(body.ownerName, 2, 120);
  if (!ownerName) return { ok: false, error: "Owner / contact name is required (2-120 characters)." };
  const whatsappRaw = cleanText(body.whatsapp, 7, 40);
  if (!whatsappRaw || phoneDigits(whatsappRaw).length < 7) {
    return { ok: false, error: "A valid WhatsApp number with country code is required." };
  }
  const email = cleanOptional(body.email, 254);
  if (email === undefined) return { ok: false, error: "Email is invalid." };
  if (email && !validEmail(email)) return { ok: false, error: "A valid email address is required." };

  const address = cleanOptional(body.address, 300);
  if (address === undefined) return { ok: false, error: "Address must be 300 characters or fewer." };
  const timings = cleanOptional(body.timings, 500);
  if (timings === undefined) return { ok: false, error: "Opening hours must be 500 characters or fewer." };
  const socialLinks = cleanOptional(body.socialLinks, 1000);
  if (socialLinks === undefined) return { ok: false, error: "Links must be 1000 characters or fewer." };

  const about = cleanText(body.about, 10, 2000);
  if (!about) return { ok: false, error: "Please describe your business in 10-2000 characters." };
  const offerings = cleanOptional(body.offerings, 4000);
  if (offerings === undefined) return { ok: false, error: "Services / products / prices must be 4000 characters or fewer." };

  const needs = cleanChoiceList(body.needs, NEED_IDS, 10);
  if (!needs || needs.length < 1) return { ok: false, error: "Select at least one website feature." };
  const addons = cleanChoiceList(body.addons, ADDON_IDS, 10);
  if (!addons) return { ok: false, error: "Invalid add-on selection." };

  const paymentGatewayRaw = typeof body.paymentGateway === "string" ? body.paymentGateway.trim().toUpperCase() : "";
  if (!PAYMENT_GATEWAY_CHOICES.includes(paymentGatewayRaw as PaymentGatewayChoice)) {
    return { ok: false, error: "Please answer the online payment question (Yes / No / Not sure)." };
  }
  const paymentGateway = paymentGatewayRaw as PaymentGatewayChoice;

  const languages = cleanOptional(body.languages, 80);
  if (languages === undefined) return { ok: false, error: "Languages must be 80 characters or fewer." };
  const domainHosting = cleanOptional(body.domainHosting, 1000);
  if (domainHosting === undefined) return { ok: false, error: "Domain / hosting answer is too long." };
  const budget = cleanOptional(body.budget, 80);
  if (budget === undefined) return { ok: false, error: "Budget must be 80 characters or fewer." };
  const timeline = cleanOptional(body.timeline, 120);
  if (timeline === undefined) return { ok: false, error: "Timeline must be 120 characters or fewer." };
  const notes = cleanOptional(body.notes, 2000);
  if (notes === undefined) return { ok: false, error: "Notes must be 2000 characters or fewer." };

  // Uploads: up to 6 files, 1.5 MB each, 6 MB total. Type is checked by magic
  // bytes, not by the browser-supplied mime only.
  const rawUploads = body.uploads === undefined || body.uploads === null ? [] : body.uploads;
  if (!Array.isArray(rawUploads) || rawUploads.length > MAX_CHECKLIST_UPLOADS) {
    return { ok: false, error: `Upload up to ${MAX_CHECKLIST_UPLOADS} files.` };
  }
  const uploads: ChecklistUpload[] = [];
  let totalBytes = 0;
  for (const entry of rawUploads) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return { ok: false, error: "Invalid upload entry." };
    }
    const record = entry as Record<string, unknown>;
    const name = typeof record.name === "string" ? record.name.trim().replace(/[\\/\r\n\t]/g, "_").slice(0, 120) : "file";
    if (!name) return { ok: false, error: "Each upload needs a file name." };
    const dataUrl = typeof record.dataUrl === "string" ? record.dataUrl.trim() : "";
    if (!dataUrl || dataUrl.length > 2_200_000) {
      return { ok: false, error: "Each file must be 1.5 MB or smaller (JPG, PNG, WebP or PDF)." };
    }
    const match = dataUrl.match(/^data:([a-z0-9.+/-]+);base64,([A-Za-z0-9+/=]+)$/i);
    if (!match) return { ok: false, error: "Upload data is invalid. Use JPG, PNG, WebP or PDF files." };
    const declaredType = match[1]!.toLowerCase();
    if (!ALLOWED_UPLOAD_TYPES.has(declaredType)) {
      return { ok: false, error: "Only JPG, PNG, WebP or PDF files are allowed." };
    }
    const buffer = Buffer.from(match[2]!, "base64");
    if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
      return { ok: false, error: "Each file must be 1.5 MB or smaller." };
    }
    if (sniffFileType(buffer) !== declaredType) {
      return { ok: false, error: "File content does not match its type. Use JPG, PNG, WebP or PDF." };
    }
    totalBytes += buffer.length;
    if (totalBytes > MAX_TOTAL_UPLOAD_BYTES) {
      return { ok: false, error: "Total upload size must be 6 MB or smaller." };
    }
    uploads.push({ name, type: declaredType, size: buffer.length, dataUrl: `data:${declaredType};base64,${match[2]!}` });
  }

  return {
    ok: true,
    value: {
      businessName,
      ownerName,
      whatsapp: whatsappRaw,
      email,
      address,
      timings,
      socialLinks,
      about,
      offerings,
      needs,
      addons,
      paymentGateway,
      languages,
      domainHosting,
      budget,
      timeline,
      notes,
      uploads
    }
  };
}

function listLabels(ids: unknown, options: ChecklistOption[]): string[] {
  if (!Array.isArray(ids)) return [];
  const byId = new Map(options.map((o) => [o.id, o.label]));
  const out: string[] = [];
  for (const id of ids) {
    if (typeof id !== "string") continue;
    out.push(byId.get(id) || id);
  }
  return out;
}

function paymentGatewayLabel(value: string | null | undefined): string {
  if (value === "YES") return "YES — client wants online payment (ask about gateway + add integration fee)";
  if (value === "NO") return "NO — cash / WhatsApp / pay on delivery";
  if (value === "NOT_SURE") return "NOT SURE — suggest the right option";
  return "-";
}

export interface ChecklistSummaryInput {
  businessName?: string | null;
  ownerName?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  address?: string | null;
  timings?: string | null;
  socialLinks?: string | null;
  about?: string | null;
  offerings?: string | null;
  needs?: unknown;
  addons?: unknown;
  paymentGateway?: string | null;
  languages?: string | null;
  domainHosting?: string | null;
  budget?: string | null;
  timeline?: string | null;
  notes?: string | null;
  uploads?: unknown;
}

function uploadNames(uploads: unknown): string[] {
  if (!Array.isArray(uploads)) return [];
  return uploads
    .map((u) => {
      if (!u || typeof u !== "object") return "";
      const rec = u as Record<string, unknown>;
      const name = typeof rec.name === "string" ? rec.name : "file";
      const size = typeof rec.size === "number" ? ` (${Math.max(1, Math.round(rec.size / 1024))} KB)` : "";
      return `${name}${size}`;
    })
    .filter(Boolean);
}

// Text block appended to the enquiry requirements (goes into the demo prompt).
export function checklistRequirementBlock(input: ChecklistSummaryInput): string {
  const needs = listLabels(input.needs, CHECKLIST_NEEDS);
  const addons = listLabels(input.addons, CHECKLIST_ADDONS);
  const files = uploadNames(input.uploads);
  return [
    CHECKLIST_BLOCK_MARKER,
    `Business: ${input.businessName || "-"} | Owner: ${input.ownerName || "-"} | WhatsApp: ${input.whatsapp || "-"} | Email: ${input.email || "-"}`,
    input.address ? `Address: ${input.address}` : "",
    input.timings ? `Opening hours: ${input.timings}` : "",
    input.socialLinks ? `Links: ${input.socialLinks}` : "",
    `Languages needed: ${input.languages || "English"}`,
    `About: ${input.about || "-"}`,
    input.offerings ? `Services / products / prices:\n${input.offerings}` : "",
    `Website features selected by customer: ${needs.join(", ") || "-"}`,
    `Add-ons selected by customer: ${addons.join(", ") || "none"}`,
    `Online payment: ${paymentGatewayLabel(input.paymentGateway)}`,
    input.domainHosting ? `Domain / hosting: ${input.domainHosting}` : "",
    input.budget ? `Budget: ${input.budget}` : "",
    input.timeline ? `Timeline: ${input.timeline}` : "",
    input.notes ? `Extra notes: ${input.notes}` : "",
    files.length ? `Customer uploaded files (use these real photos/logo/menu in the demo): ${files.join(", ")}` : "",
    "Instruction: use the customer's real business name, owner name, WhatsApp number, address, services/prices and uploaded photos. Build the order/booking flow to the customer's WhatsApp number. Owner dashboard and online payment are add-ons (not in the free demo unless already provided)."
  ].filter(Boolean).join("\n");
}

// Short internal note for the admin panel.
export function checklistSummaryText(input: ChecklistSummaryInput): string {
  const needs = listLabels(input.needs, CHECKLIST_NEEDS);
  const addons = listLabels(input.addons, CHECKLIST_ADDONS);
  const files = uploadNames(input.uploads);
  const lines = [
    "Client checklist RECEIVED — customer showed real interest.",
    `Business: ${input.businessName || "-"} | Owner: ${input.ownerName || "-"}`,
    `WhatsApp: ${input.whatsapp || "-"} | Email: ${input.email || "-"}`,
    input.address ? `Address: ${input.address}` : "",
    input.timings ? `Hours: ${input.timings}` : "",
    `About: ${input.about || "-"}`,
    input.offerings ? `Services / prices: ${String(input.offerings).slice(0, 600)}` : "",
    `Features: ${needs.join(", ") || "-"}`,
    `Add-ons: ${addons.join(", ") || "none"}`,
    `Online payment: ${paymentGatewayLabel(input.paymentGateway)}`,
    input.domainHosting ? `Domain/hosting: ${String(input.domainHosting).slice(0, 300)}` : "",
    input.budget || input.timeline ? `Budget: ${input.budget || "-"} | Timeline: ${input.timeline || "-"}` : "",
    input.notes ? `Notes: ${String(input.notes).slice(0, 500)}` : "",
    files.length ? `Uploads (${files.length}): ${files.join(", ")}` : "Uploads: none"
  ];
  return lines.filter(Boolean).join("\n").slice(0, 4900);
}

// Labels of add-ons selected (used for the required add-on reminder in quotes).
export function selectedAddonLabels(ids: unknown): string[] {
  return listLabels(ids, CHECKLIST_ADDONS);
}

export function checklistFeatures(input: ChecklistSummaryInput): string[] {
  const features = [...listLabels(input.needs, CHECKLIST_NEEDS)];
  for (const addon of listLabels(input.addons, CHECKLIST_ADDONS)) {
    features.push(`Add-on: ${addon}`);
  }
  if (input.paymentGateway === "YES") features.push("Add-on: Online payment gateway");
  return features.slice(0, 30);
}

// Photos uploaded by the client, ready to embed in the demo. PDFs are stored
// for the owner but never embedded. Keeps the demo HTML small.
export function demoImagesFromChecklist(uploads: unknown, label: string): DemoImage[] {
  const out: DemoImage[] = [];
  if (!Array.isArray(uploads)) return out;
  let total = 0;
  for (const raw of uploads) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Partial<ChecklistUpload>;
    const dataUrl = typeof item.dataUrl === "string" ? item.dataUrl : "";
    if (!dataUrl.startsWith("data:image/")) continue;
    const semi = dataUrl.indexOf(";");
    const comma = dataUrl.indexOf(",");
    if (semi < 0 || comma < 0) continue;
    const mime = dataUrl.slice(5, semi).toLowerCase();
    if (!IMAGE_TYPES.has(mime)) continue;
    const rawBytes = Math.floor((dataUrl.length - comma - 1) * 0.75);
    if (rawBytes <= 0 || rawBytes > MAX_DEMO_UPLOAD_BYTES) continue;
    if (total + rawBytes > MAX_DEMO_UPLOAD_BYTES) continue;
    total += rawBytes;
    const name = typeof item.name === "string" && item.name ? item.name.slice(0, 60) : "photo";
    out.push({
      dataUri: dataUrl,
      alt: `Photo from ${label} (${name})`,
      credit: "Customer photo",
      sourceUrl: `upload:${name}`,
      source: "website"
    });
    if (out.length >= MAX_DEMO_UPLOAD_IMAGES) break;
  }
  return out;
}

// ---------- DB helpers ----------

export interface ChecklistLink {
  id: string;
  token: string;
  status: "PENDING" | "SUBMITTED" | "ARCHIVED";
  url: string;
  created: boolean;
}

export async function ensureChecklistLink(database: DatabaseClient, enquiryId: string): Promise<ChecklistLink> {
  const existing = await database.clientChecklist.findUnique({
    where: { enquiryId },
    select: { id: true, token: true, status: true }
  });
  if (existing) {
    return {
      id: existing.id,
      token: existing.token,
      status: existing.status,
      url: checklistPublicUrl(existing.token),
      created: false
    };
  }
  const created = await database.clientChecklist.create({
    data: { enquiryId, token: newChecklistToken() },
    select: { id: true, token: true, status: true }
  });
  return {
    id: created.id,
    token: created.token,
    status: created.status,
    url: checklistPublicUrl(created.token),
    created: true
  };
}

export interface ChecklistOutreachInput {
  name: string;
  companyName?: string | null;
  ownerName?: string | null;
  city?: string;
  country?: string;
  category?: string;
  language?: string;
  rtl?: boolean;
  phone?: string | null;
  email?: string | null;
  checklistUrl: string;
}

export interface ChecklistOutreach {
  channel: string;
  whatsappEnglish: string;
  whatsappLocal: string | null;
  emailSubject: string;
  emailBody: string;
  planText: string;
}

function phoneDigitsOnly(value: string | null | undefined): string {
  return (value || "").replace(/\D/g, "");
}

function isMobilePhone(phone: string | null | undefined): boolean {
  const digits = phoneDigitsOnly(phone);
  if (!digits) return false;
  if (digits.startsWith("966")) return /^9665\d{8}$/.test(digits);
  if (digits.startsWith("971")) return /^9715\d{8}$/.test(digits);
  if (digits.startsWith("92")) return /^923\d{9}$/.test(digits);
  if (digits.startsWith("91")) return /^91[6-9]\d{9}$/.test(digits);
  return digits.length >= 11;
}

// First message to a new lead: send the checklist, NOT the demo. The demo is
// built only after the client fills the checklist.
export function buildChecklistOutreach(input: ChecklistOutreachInput): ChecklistOutreach {
  const brand = (input.companyName || input.name).trim();
  const greeting = (input.ownerName || input.name).trim();
  const label = (input.category || "business").trim().toLowerCase() || "business";
  const place = [input.city, input.country && input.country !== "Unknown" ? input.country : ""].filter(Boolean).join(", ");
  const local = Boolean(input.rtl || (input.language || "").toLowerCase() === "ar");
  const hasPhone = Boolean(phoneDigitsOnly(input.phone));
  const hasEmail = Boolean(input.email && /.+@.+\..+/.test(input.email));
  const mobile = isMobilePhone(input.phone);

  const channel = mobile
    ? "WhatsApp first (mobile number on record). Send the checklist message below, then call after 24 hours if there is no reply."
    : hasPhone
      ? "Call first (landline on record), ask for the owner, then send the checklist link on WhatsApp."
      : hasEmail
        ? "Email first. Send the checklist link by email, then call after 24 hours if there is no reply."
        : "No phone or email on record. Find a contact number on their social page before sending the checklist.";

  const whatsappEnglish =
    `Hello ${greeting} 👋\n` +
    `I am Aslam from ASLAM Software Studio. We can prepare a FREE demo website for ${brand}${place ? ` in ${place}` : ""}.\n` +
    `Before we start, please fill this short checklist (2 minutes). You can also upload your logo and photos there:\n` +
    `${input.checklistUrl}\n\n` +
    `It helps us use your real ${label} details, prices and photos. Free, no obligation.\n` +
    `Thank you!`;

  const whatsappLocal = local
    ? `مرحباً ${greeting} 👋\n` +
      `أنا أسلم من ASLAM Software Studio. يمكننا تجهيز موقع تجريبي مجاني لـ ${brand}${place ? ` في ${place}` : ""}.\n` +
      `قبل أن نبدأ، يرجى تعبئة هذه القائمة القصيرة (دقيقتان). يمكنك أيضاً رفع الشعار والصور هنا:\n` +
      `${input.checklistUrl}\n\n` +
      `هذا يساعدنا على استخدام تفاصيل وأسعار وصور عملك الحقيقية. مجاناً وبدون أي التزام.\n` +
      `شكراً لك!`
    : null;

  const emailSubject = `Quick checklist for your free demo website — ${brand}`;
  const emailBody =
    `Hello ${greeting},\n\n` +
    `I am Aslam from ASLAM Software Studio. We can prepare a free demo website for ${brand}${place ? ` in ${place}` : ""}.\n\n` +
    `Before we start, please fill this short checklist (2 minutes). You can upload your logo and photos there too:\n` +
    `${input.checklistUrl}\n\n` +
    `This helps us use your real business details, services, prices and photos in the demo.\n\n` +
    `Best regards,\nAslam — ASLAM Software Studio`;

  const planText = [
    "--- CLIENT CHECKLIST FIRST (demo NOT built yet) ---",
    `Lead: ${input.name}${input.companyName && input.companyName !== input.name ? ` (${input.companyName})` : ""} | ${label}${place ? ` | ${place}` : ""}`,
    `Checklist link: ${input.checklistUrl}`,
    `Contact: ${input.phone ? `phone ${input.phone}` : "no phone"} | ${input.email ? `email ${input.email}` : "no email"}`,
    "",
    `1) Which channel first: ${channel}`,
    "",
    "2) WhatsApp message (copy and paste):",
    whatsappEnglish,
    ...(whatsappLocal ? ["", "Arabic version:", whatsappLocal] : []),
    "",
    `3) Email (to: ${hasEmail ? input.email : "add an email first"}):`,
    `Subject: ${emailSubject}`,
    emailBody,
    "",
    "4) After the client submits the checklist:",
    "The demo website is built automatically from the checklist, research and uploaded photos.",
    "The demo is NOT sent to the client automatically. Open it in the admin panel, check it, then send it.",
    `If the client does not fill the checklist within ${checklistWaitHours()} hours, the next daily lead hunt can continue.`
  ].join("\n");

  return {
    channel,
    whatsappEnglish,
    whatsappLocal,
    emailSubject,
    emailBody,
    planText: planText.slice(0, 4900)
  };
}

// Saves the checklist outreach plan as an internal note and sets the lead
// status to QUALIFYING (checklist sent, waiting for the client). Never throws.
export async function saveChecklistOutreachPlan(
  database: DatabaseClient,
  enquiryId: string,
  input: ChecklistOutreachInput
): Promise<ChecklistOutreach | null> {
  try {
    const plan = buildChecklistOutreach(input);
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
          body: plan.planText,
          visibility: "INTERNAL"
        }
      });
    }
    await database.customerEnquiry.update({
      where: { id: enquiryId },
      data: { status: "QUALIFYING" }
    });
    await database.auditEvent.create({
      data: {
        actorType: "SYSTEM",
        action: "client_checklist.link_ready",
        entityType: "customer_enquiry",
        entityId: enquiryId,
        metadata: { checklistUrl: input.checklistUrl, channel: plan.channel }
      }
    });
    return plan;
  } catch (error) {
    console.error("[checklist] outreach save failed:", error instanceof Error ? error.message : error);
    return null;
  }
}

// Saves a submitted checklist, enriches the enquiry (contact details,
// requirements, features), writes an internal note and returns the enquiry id.
export async function submitChecklist(
  database: DatabaseClient,
  checklistId: string,
  value: ChecklistValue
): Promise<{ enquiryId: string }> {
  const existing = await database.clientChecklist.findUnique({
    where: { id: checklistId },
    select: { id: true, enquiryId: true, status: true }
  });
  if (!existing) throw new Error("Checklist not found");

  const current = await database.customerEnquiry.findUnique({
    where: { id: existing.enquiryId },
    select: { requirements: true, requestedFeatures: true, contactEmail: true, contactPhone: true }
  });
  if (!current) throw new Error("Enquiry not found");

  const block = checklistRequirementBlock(value);
  const base = (current.requirements || "").replace(/\n*--- Client checklist \(filled by customer\) ---[\s\S]*$/i, "").trim();
  const nextRequirements = `${block}\n\n${base}`.slice(0, 5000);

  const currentFeatures = Array.isArray(current.requestedFeatures)
    ? (current.requestedFeatures as unknown[]).filter((f): f is string => typeof f === "string")
    : [];
  const mergedFeatures = Array.from(new Set([...currentFeatures, ...checklistFeatures(value)])).slice(0, 40);

  const note = checklistSummaryText(value);
  const owner = await database.user.findFirst({
    where: { status: "ACTIVE" },
    orderBy: { createdAt: "asc" },
    select: { id: true }
  });

  await database.$transaction(async (tx) => {
    await tx.clientChecklist.update({
      where: { id: checklistId },
      data: {
        status: "SUBMITTED",
        businessName: value.businessName,
        ownerName: value.ownerName,
        whatsapp: value.whatsapp,
        email: value.email,
        address: value.address,
        timings: value.timings,
        socialLinks: value.socialLinks,
        about: value.about,
        offerings: value.offerings,
        needs: value.needs,
        addons: value.addons,
        paymentGateway: value.paymentGateway,
        languages: value.languages,
        domainHosting: value.domainHosting,
        budget: value.budget,
        timeline: value.timeline,
        notes: value.notes,
        uploads: value.uploads as never,
        submittedAt: new Date()
      }
    });
    await tx.customerEnquiry.update({
      where: { id: existing.enquiryId },
      data: {
        companyName: value.businessName,
        contactPhone: value.whatsapp,
        ...(value.email ? { contactEmail: value.email } : {}),
        requirements: nextRequirements,
        requestedFeatures: mergedFeatures as never,
        status: "QUALIFYING"
      }
    });
    if (owner) {
      await tx.customerEnquiryMessage.create({
        data: {
          enquiryId: existing.enquiryId,
          authorUserId: owner.id,
          body: note,
          visibility: "INTERNAL"
        }
      });
    }
    await tx.auditEvent.create({
      data: {
        actorType: "SYSTEM",
        action: "client_checklist.submitted",
        entityType: "customer_enquiry",
        entityId: existing.enquiryId,
        metadata: {
          checklistId,
          businessName: value.businessName,
          needs: value.needs,
          addons: value.addons,
          paymentGateway: value.paymentGateway,
          uploads: value.uploads.length
        }
      }
    });
    await tx.outboxEvent.create({
      data: {
        eventKey: `checklist-${checklistId}-${Date.now()}`,
        eventType: "client.checklist.submitted",
        aggregateType: "customer_enquiry",
        aggregateId: existing.enquiryId,
        payload: { enquiryId: existing.enquiryId, checklistId, realInterest: true }
      }
    });
  });

  return { enquiryId: existing.enquiryId };
}
