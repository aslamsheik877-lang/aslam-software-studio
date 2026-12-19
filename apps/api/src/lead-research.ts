// apps/api/src/lead-research.ts
// Step 1 of demo building: understand the lead before creating its demo.
// Collects the lead's own website details (title, description, headings, phone,
// email, images) when a website is known, detects the lead's country / currency /
// language, and stores the research brief on the enquiry so the demo uses the
// customer's real details (SAR, Arabic/English, real address) instead of generic
// sample content. Zero cost: plain HTTP fetch only.

import type { DatabaseClient } from "@aslam-studio/database";

export interface LeadResearchBrief {
  website: string | null;
  title: string | null;
  description: string | null;
  headings: string[];
  phones: string[];
  emails: string[];
  imageCount: number;
  city: string;
  category: string;
  country: string;
  currency: string;
  currencyLabel: string;
  language: string;
  rtl: boolean;
  notes: string[];
  researchedAt: string;
}

export interface ResearchEnquiry {
  id: string;
  name: string;
  companyName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  projectType: string;
  requirements: string;
}

const USER_AGENT = "ASLAM-Software-Studio-Lead-Research/1.0 (https://aslam-software-studio-production.up.railway.app)";
const MAX_HTML_BYTES = 400_000;

export function extractWebsite(requirements: string): string | null {
  const labelled = requirements.match(/website\s*:\s*(https?:\/\/[^\s|]+)/i);
  const raw = labelled?.[1] ?? requirements.match(/https?:\/\/[^\s|)]+/i)?.[0] ?? null;
  if (!raw) return null;
  const cleaned = raw.replace(/[.,;]+$/, "");
  if (!/^https?:\/\//i.test(cleaned) || cleaned.length > 300) return null;
  return cleaned;
}

// Currency and language from the lead's address / area text. Saudi leads get
// SAR and Arabic-first content; other countries get their own currency.
const LOCALES: Array<{ match: RegExp; country: string; currency: string; currencyLabel: string; language: string; rtl: boolean }> = [
  { match: /saudi|riyadh|jeddah|dammam|makkah|mecca|madinah|medina|khobar|ksa|المملكة|الرياض|جدة/i, country: "Saudi Arabia", currency: "SAR", currencyLabel: "SAR", language: "ar", rtl: true },
  { match: /dubai|abu dhabi|sharjah|uae|united arab emirates/i, country: "United Arab Emirates", currency: "AED", currencyLabel: "AED", language: "ar", rtl: true },
  { match: /qatar|doha/i, country: "Qatar", currency: "QAR", currencyLabel: "QAR", language: "ar", rtl: true },
  { match: /kuwait/i, country: "Kuwait", currency: "KWD", currencyLabel: "KWD", language: "ar", rtl: true },
  { match: /bahrain|manama/i, country: "Bahrain", currency: "BHD", currencyLabel: "BHD", language: "ar", rtl: true },
  { match: /oman|muscat/i, country: "Oman", currency: "OMR", currencyLabel: "OMR", language: "ar", rtl: true },
  { match: /india|bengaluru|bangalore|mumbai|delhi|hyderabad|chennai|pune|kolkata|kerala|karnataka/i, country: "India", currency: "INR", currencyLabel: "INR", language: "en", rtl: false },
  { match: /pakistan|karachi|lahore|islamabad/i, country: "Pakistan", currency: "PKR", currencyLabel: "PKR", language: "en", rtl: false }
];

// City of the lead: first part of the "near <place>" text from the Maps hunt
// (for example "near Riyadh, Riyadh Province, Saudi Arabia" -> "Riyadh").
export function detectCity(requirements: string, country: string): string {
  const near = requirements.match(/\bnear\s+([^\n.;]+)/i)?.[1] || requirements.match(/\bAddress:\s*([^\n.;]+)/i)?.[1] || "";
  const first = near.split(",")[0]?.trim() || "";
  if (first.length >= 2 && first.length <= 60 && !/^(the|a|an)$/i.test(first) && !/^local\b/i.test(first)) return first;
  return country && country !== "Unknown" ? country : "";
}

// Business category label from the Maps hunt text ("Local Hotel business ...").
export function detectCategory(requirements: string, projectType: string, requestedFeatures: string[] = []): string {
  const local = requirements.match(/\bLocal\s+([A-Za-z &]{2,30}?)\s+business\b/i)?.[1]?.trim();
  if (local) return local.toLowerCase();
  const text = [requirements, projectType, ...requestedFeatures].join(" ").toLowerCase();
  const known: Array<[RegExp, string]> = [
    [/\bhotel|resort\b/, "hotel"], [/\brestaurant\b/, "restaurant"], [/\bcafe|coffee\b/, "cafe"],
    [/\bgym|fitness\b/, "gym"], [/\bsalon|spa|beauty\b/, "salon"], [/\bclinic|dental\b/, "clinic"],
    [/\bstore|shop|retail\b/, "store"]
  ];
  return known.find(([re]) => re.test(text))?.[1] || "";
}

export function detectLocale(text: string): Pick<LeadResearchBrief, "country" | "currency" | "currencyLabel" | "language" | "rtl"> {
  for (const locale of LOCALES) {
    if (locale.match.test(text)) {
      return { country: locale.country, currency: locale.currency, currencyLabel: locale.currencyLabel, language: locale.language, rtl: locale.rtl };
    }
  }
  return { country: "Unknown", currency: "USD", currencyLabel: "USD", language: "en", rtl: false };
}

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ").trim();
}

function firstMatch(html: string, re: RegExp): string | null {
  const m = html.match(re);
  return m?.[1] ? decodeEntities(m[1]).slice(0, 300) : null;
}

function uniqueStrings(values: string[], max: number, limit = 60): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const v = decodeEntities(value).slice(0, limit);
    if (v.length < 2) continue;
    const key = v.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(v);
    if (out.length >= max) break;
  }
  return out;
}

function stripTags(value: string): string {
  return decodeEntities(value.replace(/<[^>]*>/g, " "));
}

async function fetchSite(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml" },
      signal: AbortSignal.timeout(12_000),
      redirect: "follow"
    });
    if (!res.ok) {
      console.error(`[lead-research] ${url} failed HTTP ${res.status}`);
      return null;
    }
    const type = res.headers.get("content-type") || "";
    if (!/text\/html|application\/xhtml/i.test(type) && !type.includes("text/plain")) return null;
    const text = await res.text();
    return text.slice(0, MAX_HTML_BYTES);
  } catch (error) {
    console.error(`[lead-research] ${url} error:`, error instanceof Error ? error.message : error);
    return null;
  }
}

// Reads the lead's website and builds the research brief for its demo.
export async function researchLead(database: DatabaseClient, enquiry: ResearchEnquiry, requestedFeatures: string[] = []): Promise<LeadResearchBrief> {
  const website = extractWebsite(enquiry.requirements);
  const locale = detectLocale([enquiry.requirements, enquiry.name, enquiry.companyName || ""].join("\n"));
  const brief: LeadResearchBrief = {
    website,
    title: null,
    description: null,
    headings: [],
    phones: [],
    emails: [],
    imageCount: 0,
    city: detectCity(enquiry.requirements, locale.country),
    category: detectCategory(enquiry.requirements, enquiry.projectType, requestedFeatures),
    ...locale,
    notes: [],
    researchedAt: new Date().toISOString()
  };

  if (website) {
    const html = await fetchSite(website);
    if (html) {
      brief.title = firstMatch(html, /<title[^>]*>([\s\S]*?)<\/title>/i);
      brief.description =
        firstMatch(html, /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) ||
        firstMatch(html, /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);
      const headingMatches = Array.from(html.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi)).slice(0, 14).map((m) => stripTags(m[1] || ""));
      brief.headings = uniqueStrings(headingMatches, 10, 90);
      const htmlPhones = Array.from(html.matchAll(/tel:([+0-9()\-\s]{7,20})/gi)).map((m) => (m[1] || "").trim());
      brief.phones = uniqueStrings(htmlPhones, 4, 24);
      const mailMatches = Array.from(html.matchAll(/mailto:([^\s"'<>?]+)/gi)).map((m) => (m[1] || "").trim());
      brief.emails = uniqueStrings(mailMatches, 4, 80);
      const imgTags = html.match(/<img[\s>]/gi)?.length ?? 0;
      const ogImages = html.match(/property=["']og:image["']/gi)?.length ?? 0;
      brief.imageCount = imgTags + ogImages;
      brief.notes.push(`Website ${website} fetched: title "${brief.title || "-"}", ${brief.imageCount} images referenced.`);
    } else {
      brief.notes.push(`Website ${website} could not be fetched; use the lead details from OpenStreetMap.`);
    }
  } else {
    brief.notes.push("No website on record; details come from the lead listing and local market standards.");
  }

  brief.notes.push(`Lead location: city=${brief.city || "-"}, country=${brief.country}, category=${brief.category || enquiry.projectType}.`);
  brief.notes.push(`Use country=${brief.country}, currency=${brief.currency}, primary language=${brief.language}${brief.rtl ? " (RTL layout supported)" : ""}.`);

  // Save the brief on the enquiry (audit event) and enrich its requirements so
  // every demo step (template or AI) uses the collected details.
  try {
    await database.auditEvent.create({
      data: {
        actorType: "SYSTEM",
        action: "lead.research_brief",
        entityType: "customer_enquiry",
        entityId: enquiry.id,
        metadata: { ...brief }
      }
    });
    const block = [
      "--- Lead research (auto-collected before demo) ---",
      `Country: ${brief.country} | City: ${brief.city || "-"} | Category: ${brief.category || enquiry.projectType} | Currency: ${brief.currency} | Language: ${brief.language}${brief.rtl ? " (Arabic + English, RTL)" : ""}`,
      brief.website ? `Customer website: ${brief.website}` : "Customer website: not listed",
      brief.title ? `Website title: ${brief.title}` : "",
      brief.description ? `Website description: ${brief.description}` : "",
      brief.headings.length ? `Website sections: ${brief.headings.join(" | ")}` : "",
      brief.phones.length ? `Phones on website: ${brief.phones.join(", ")}` : "",
      brief.emails.length ? `Emails on website: ${brief.emails.join(", ")}` : "",
      brief.imageCount ? `Images on website: ${brief.imageCount} (collect matching room/product/service photos for the demo)` : "",
      ...brief.notes
    ].filter(Boolean).join("\n");
    const base = enquiry.requirements.replace(/\n*--- Lead research \(auto-collected before demo\) ---[\s\S]*$/i, "").trim();
    const nextRequirements = `${base}\n\n${block}`.slice(0, 5000);
    await database.customerEnquiry.update({ where: { id: enquiry.id }, data: { requirements: nextRequirements } });
  } catch (error) {
    console.error("[lead-research] save failed:", error instanceof Error ? error.message : error);
  }
  console.log(`[lead-research] ${enquiry.name}: website=${brief.website || "-"} country=${brief.country} currency=${brief.currency} lang=${brief.language} images=${brief.imageCount}`);
  return brief;
}
