// apps/api/src/competitor-research.ts
// Step 2 of automatic lead research: study the market before building the demo.
// Searches the web for the lead's category + city (free search engines, no key),
// reads the top competitor / directory pages, and saves what they have in common
// (sections, features, price hints) as a research brief. The brief goes into the
// enquiry requirements so every demo step follows the market instead of guessing.
// It only reads structure and wording patterns; it never copies competitor images
// or text into the demo.

import type { DatabaseClient } from "@aslam-studio/database";
import type { LeadResearchBrief } from "./lead-research.js";
import { fetchPage, searchWeb, stripTags, type WebSearchResult } from "./web-search.js";

export interface CompetitorSite {
  url: string;
  site: string;
  title: string;
  snippet: string;
  headings: string[];
  highlights: string[];
  fetched: boolean;
}

export interface CompetitorBrief {
  query: string;
  competitors: CompetitorSite[];
  patterns: string[];
  notes: string[];
  researchedAt: string;
}

export interface CompetitorEnquiry {
  id: string;
  name: string;
  companyName: string | null;
  projectType: string;
  requirements: string;
}

// Sites that are never useful as a business competitor to study.
const SKIP_DOMAINS = [
  "facebook.com", "instagram.com", "youtube.com", "youtu.be", "twitter.com", "x.com",
  "tiktok.com", "pinterest.com", "linkedin.com", "reddit.com", "wikipedia.org",
  "wikimedia.org", "amazon.com", "apple.com", "play.google.com", "google.com",
  "bing.com", "duckduckgo.com", "searx", "whatsapp.com", "threads.net"
];

// Common website sections / features of local business websites. If competitor
// pages use them, the demo brief lists them as market expectations.
const SECTION_PATTERNS: Array<{ label: string; re: RegExp }> = [
  { label: "Online booking", re: /\b(book now|book online|book a|booking|reserve|reservation|appointment)\b/i },
  { label: "Rooms / services / menu", re: /\b(rooms?|suites?|menu|services|treatments?|packages?|plans?)\b/i },
  { label: "Prices / tariff", re: /\b(prices?|pricing|tariff|rates?|starting at|from)\b/i },
  { label: "Offers / deals", re: /\b(offers?|deals?|discount|promotions?|packages?|special)\b/i },
  { label: "Photo gallery", re: /\b(gallery|photos?|gallery)\b/i },
  { label: "Reviews / testimonials", re: /\b(reviews?|testimonials?|rating|rated|guests say|clients say)\b/i },
  { label: "FAQ", re: /\b(faq|frequently asked|questions)\b/i },
  { label: "Contact + map", re: /\b(contact|location|find us|directions|map|address)\b/i },
  { label: "About / story", re: /\b(about us|our story|who we are|about)\b/i },
  { label: "Team / experts", re: /\b(team|experts?|specialists?|staff|stylists?|trainers?|chefs?|doctors?)\b/i },
  { label: "WhatsApp / chat", re: /\b(whatsapp|live chat|chat with us)\b/i },
  { label: "Opening hours", re: /\b(opening hours|open daily|hours|timings?)\b/i },
  { label: "Online order / delivery", re: /\b(order online|order now|delivery|takeaway|pickup)\b/i },
  { label: "Arabic / bilingual", re: /العربية|\bar\b|dir=["']rtl["']|lang=["']ar/i },
  { label: "Amenities / facilities", re: /\b(amenities|facilities|pool|spa|gym|parking|wi-?fi|jacuzzi|sauna)\b/i },
  { label: "Membership / loyalty", re: /\b(membership|member|subscribe|loyalty|rewards)\b/i },
  { label: "Gift cards / vouchers", re: /\b(gift cards?|vouchers?|e-?gift)\b/i },
  { label: "Events / occasions", re: /\b(events?|weddings?|banquet|meetings?|conferences?|parties)\b/i }
];

const PRICE_LINE = /(?:SAR|ر\.س|ريال|AED|USD|INR|₹|PKR)\s?\d[\d,.]*|\d[\d,.]*\s?(?:SAR|ر\.س|ريال|AED|USD|INR|₹|PKR)/i;

function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}

function uniqueList(values: string[], max: number, limit: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const clean = value.replace(/\s+/g, " ").trim().slice(0, limit);
    if (clean.length < 3) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= max) break;
  }
  return out;
}

// Reads one competitor page and pulls out its headings, price hints and the
// common website sections it uses.
export function analyzeCompetitorHtml(html: string): { title: string; headings: string[]; highlights: string[]; patterns: string[] } {
  const title = stripTags(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").slice(0, 180);
  const headings = uniqueList(
    Array.from(html.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi)).slice(0, 40).map((m) => stripTags(m[1] || "")),
    12,
    90
  );
  const text = stripTags(html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " "));
  const patterns = SECTION_PATTERNS.filter((item) => item.re.test(text) || item.re.test(html)).map((item) => item.label);
  const highlights = uniqueList(
    headings.filter((h) => PRICE_LINE.test(h) || /\b(offer|deal|discount|off|night|package|from)\b/i.test(h)),
    5,
    100
  );
  return { title, headings, highlights, patterns };
}

function isLeadOwnSite(result: WebSearchResult, leadDomain: string, leadName: string): boolean {
  const domain = domainOf(result.url);
  if (leadDomain && (domain === leadDomain || domain.endsWith(`.${leadDomain}`))) return true;
  const leadTokens = leadName.toLowerCase().split(/\s+/).filter((t) => t.length >= 4);
  if (leadTokens.length >= 2) {
    const first = leadTokens[0]!;
    const second = leadTokens[1]!;
    if (domain.includes(first) && domain.includes(second)) return true;
  }
  return false;
}

export function buildCompetitorQuery(enquiry: CompetitorEnquiry, brief: Pick<LeadResearchBrief, "city" | "country" | "category">): string {
  const category = (brief.category || "").trim().toLowerCase();
  const place = (brief.city || (brief.country && brief.country !== "Unknown" ? brief.country : "") || "").trim();
  if (category && place) return `best ${category} in ${place}`;
  if (category) return `best ${category} website`;
  if (place) return `${enquiry.projectType || "business"} in ${place}`;
  return `${enquiry.name} ${enquiry.projectType || "website"}`.trim();
}

// Searches the market and studies the top competitor pages. Saves the brief on
// the enquiry (audit event + requirements block) and returns it. Failures are
// recorded as notes and never stop the lead hunt.
export async function researchCompetitors(
  database: DatabaseClient,
  enquiry: CompetitorEnquiry,
  brief: Pick<LeadResearchBrief, "city" | "country" | "category" | "website">
): Promise<CompetitorBrief> {
  const query = buildCompetitorQuery(enquiry, brief);
  const result: CompetitorBrief = {
    query,
    competitors: [],
    patterns: [],
    notes: [],
    researchedAt: new Date().toISOString()
  };

  const leadDomain = brief.website ? domainOf(brief.website) : "";
  const results = await searchWeb(query, 8);
  const filtered = results.filter((item) => {
    const domain = domainOf(item.url);
    if (!domain) return false;
    if (SKIP_DOMAINS.some((skip) => domain === skip || domain.endsWith(`.${skip}`))) return false;
    return !isLeadOwnSite(item, leadDomain, enquiry.name);
  });

  if (!filtered.length) {
    result.notes.push(`Web search for "${query}" returned no usable competitor result; market patterns were not collected.`);
  } else {
    const toStudy = filtered.slice(0, 3);
    const pages = await Promise.all(
      toStudy.map((item) =>
        fetchPage(item.url, {
          timeoutMs: 10_000,
          maxBytes: 350_000,
          userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
        })
      )
    );
    const allPatterns: string[] = [];
    toStudy.forEach((item, index) => {
      const page = pages[index];
      const analysis = page ? analyzeCompetitorHtml(page.html) : null;
      if (analysis) {
        allPatterns.push(...analysis.patterns);
        result.competitors.push({
          url: item.url,
          site: domainOf(item.url),
          title: analysis.title || item.title,
          snippet: item.snippet,
          headings: analysis.headings,
          highlights: analysis.highlights,
          fetched: true
        });
      } else {
        result.competitors.push({
          url: item.url,
          site: domainOf(item.url),
          title: item.title,
          snippet: item.snippet,
          headings: [],
          highlights: [],
          fetched: false
        });
        result.notes.push(`Competitor page ${domainOf(item.url)} could not be read; its search snippet was used.`);
      }
    });
    const counts = new Map<string, number>();
    for (const label of allPatterns) counts.set(label, (counts.get(label) || 0) + 1);
    result.patterns = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([label]) => label)
      .slice(0, 10);
    result.notes.push(
      `Studied ${result.competitors.filter((c) => c.fetched).length}/${toStudy.length} competitor or directory pages for "${query}".`
    );
  }

  const block = [
    "--- Competitor research (auto-collected before demo) ---",
    `Market search: "${query}"`,
    ...result.competitors.map((c, index) => {
      const lines = [`${index + 1}. ${c.site} — ${c.title || "result"}`];
      if (c.headings.length) lines.push(`   Sections: ${c.headings.slice(0, 8).join(" | ")}`);
      if (c.highlights.length) lines.push(`   Offers / prices seen: ${c.highlights.slice(0, 4).join(" | ")}`);
      if (c.snippet) lines.push(`   Summary: ${c.snippet.slice(0, 180)}`);
      return lines.join("\n");
    }),
    result.patterns.length ? `Market expects these sections: ${result.patterns.join(", ")}.` : "",
    "Instruction: match or beat this structure and quality, with our own design, own photos and own text. Never copy competitor text or images.",
    ...result.notes
  ].filter(Boolean).join("\n").slice(0, 4500);

  try {
    await database.auditEvent.create({
      data: {
        actorType: "SYSTEM",
        action: "lead.competitor_research",
        entityType: "customer_enquiry",
        entityId: enquiry.id,
        metadata: JSON.parse(JSON.stringify(result)) as never
      }
    });
    const latest = await database.customerEnquiry.findUnique({
      where: { id: enquiry.id },
      select: { requirements: true }
    });
    const base = (latest?.requirements ?? enquiry.requirements)
      .replace(/\n*--- Competitor research \(auto-collected before demo\) ---[\s\S]*$/i, "")
      .trim();
    await database.customerEnquiry.update({
      where: { id: enquiry.id },
      data: { requirements: `${base}\n\n${block}`.slice(0, 6000) }
    });
  } catch (error) {
    console.error("[competitor-research] save failed:", error instanceof Error ? error.message : error);
  }

  console.log(
    `[competitor-research] ${enquiry.name}: query="${query}" results=${result.competitors.length} ` +
    `read=${result.competitors.filter((c) => c.fetched).length} patterns=${result.patterns.length}`
  );
  return result;
}
