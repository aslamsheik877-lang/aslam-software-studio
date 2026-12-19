// apps/api/src/maps-hunt.ts
// Local business lead hunt using free OpenStreetMap data (no API key, no billing).
// Owner types an area (e.g. "Indiranagar, Bengaluru") and categories (cafe, gym,
// hotel, store...). Nearby businesses become customer enquiries with source
// "MAPS:<type>/<id>" so the dashboard shows exactly where each lead came from.
// Respects LEAD_DAILY_LIMIT: no more than the daily cap of auto-found leads.

import { randomUUID } from "node:crypto";
import { resolveMx } from "node:dns/promises";
import type { DatabaseClient } from "@aslam-studio/database";
import { countLeadsToday, leadDailyLimit } from "./ai-budget.js";

const USER_AGENT = "ASLAM-Software-Studio-Lead-Hunt/1.0 (https://aslam-software-studio-production.up.railway.app)";

interface CategoryConfig {
  osm: string[];
  label: string;
  pitch: string;
  features: string[];
}

export const MAP_CATEGORIES: Record<string, CategoryConfig> = {
  cafe: {
    osm: ['["amenity"="cafe"]'],
    label: "Cafe",
    pitch: "modern website with a digital menu, photos, location map, opening hours and WhatsApp ordering / table booking",
    features: ["Home page", "Digital menu", "Photo gallery", "Location + opening hours", "WhatsApp order / table booking"]
  },
  restaurant: {
    osm: ['["amenity"="restaurant"]'],
    label: "Restaurant",
    pitch: "modern website with a digital menu, photos, table booking and WhatsApp ordering",
    features: ["Home page", "Digital menu", "Photo gallery", "Table booking form", "WhatsApp order"]
  },
  gym: {
    osm: ['["leisure"="fitness_centre"]'],
    label: "Gym",
    pitch: "website with membership plans, class timetable, trainer profiles and a free-trial booking form",
    features: ["Home page", "Membership plans", "Class timetable", "Trainer profiles", "Free trial / WhatsApp enquiry"]
  },
  hotel: {
    osm: ['["tourism"="hotel"]'],
    label: "Hotel",
    pitch: "website with room types, photos, tariff, amenities, location and a booking enquiry form",
    features: ["Home page", "Room types + photos", "Tariff / offers", "Booking enquiry form", "Location + amenities"]
  },
  salon: {
    osm: ['["shop"~"beauty|hairdresser"]'],
    label: "Salon",
    pitch: "website with service + price list, photo gallery and appointment booking",
    features: ["Home page", "Services + price list", "Photo gallery", "Appointment booking form", "WhatsApp booking"]
  },
  store: {
    osm: ['["shop"]'],
    label: "Store",
    pitch: "website with a product catalogue, categories, photo gallery and WhatsApp order enquiry",
    features: ["Home page", "Product catalogue", "Categories + search", "Photo gallery", "WhatsApp order / enquiry"]
  }
};

interface OverpassElement {
  type: string;
  id: number;
  tags?: Record<string, string>;
  // Present with "out meta": last time this business was edited on the map.
  timestamp?: string;
}

export interface MapHuntResult {
  area: string;
  resolvedArea: string;
  found: number;
  created: Array<{
    id: string; name: string; category: string; phone: string | null; email: string | null; source: string;
    score?: number; reasons?: string[];
  }>;
  skipped: number;
  limitReached: boolean;
  leadsToday: number;
  leadLimit: number;
}

// A website link that is only a social page or map listing: the business still
// has no real website.
const SOCIAL_ONLY_HOSTS = /(facebook\.com|fb\.com|instagram\.com|linktr\.ee|wa\.me|whatsapp\.com|tiktok\.com|twitter\.com|x\.com|snapchat\.com|youtube\.com|google\.com\/maps|maps\.app\.goo\.gl|business\.site|wixsite\.com)/i;

export function isSocialOnlyWebsite(website: string): boolean {
  const value = website.trim().toLowerCase();
  if (!value) return false;
  return SOCIAL_ONLY_HOSTS.test(value);
}

// True for a mobile number (WhatsApp possible), false for a landline.
// Covers Saudi Arabia, UAE, Pakistan, India and a generic fallback.
export function isMobilePhone(phone: string): boolean {
  const digits = phone.replace(/\D/g, "");
  if (!digits) return false;
  if (digits.startsWith("966")) return /^9665\d{8}$/.test(digits);
  if (digits.startsWith("971")) return /^9715\d{8}$/.test(digits);
  if (digits.startsWith("92")) return /^923\d{9}$/.test(digits);
  if (digits.startsWith("91")) return /^91[6-9]\d{9}$/.test(digits);
  if (/^0?5\d{8}$/.test(digits)) return true; // Saudi local 05xxxxxxxx
  if (/^0?[6-9]\d{9}$/.test(digits)) return true; // India local
  return digits.length >= 11;
}

// Days since the business was last edited on OpenStreetMap (null when unknown).
export function leadFreshnessDays(timestamp: string | null | undefined, now: Date = new Date()): number | null {
  if (!timestamp) return null;
  const time = Date.parse(timestamp);
  if (!Number.isFinite(time)) return null;
  const days = Math.floor((now.getTime() - time) / 86_400_000);
  return days < 0 ? 0 : days;
}

export interface LeadScoreInput {
  website?: string | null;
  phone?: string | null;
  email?: string | null;
  timestamp?: string | null;
  openingHours?: boolean;
  now?: Date;
}

export interface LeadScore {
  score: number;
  reasons: string[];
}

// Picks the best lead for the studio: a business that clearly NEEDS a website and
// is likely to REPLY.
//  - Need: no website (+10), only a social page (+7), website to upgrade (+1).
//  - Reply: email (+6), mobile number for WhatsApp (+5), landline only (+1).
//  - Latest: recently updated map entry (up to +4).
//  - Active: opening hours listed (+1).
export function scoreLeadCandidate(input: LeadScoreInput): LeadScore {
  let score = 0;
  const reasons: string[] = [];
  const website = (input.website || "").trim();
  if (!website) {
    score += 10;
    reasons.push("no website yet (clearly needs one)");
  } else if (isSocialOnlyWebsite(website)) {
    score += 7;
    reasons.push("only a social page, no real website");
  } else {
    score += 1;
    reasons.push("has a website (website upgrade)");
  }
  if (input.email) {
    score += 6;
    reasons.push("email listed");
  }
  if (input.phone) {
    if (isMobilePhone(input.phone)) {
      score += 5;
      reasons.push("mobile number (WhatsApp possible)");
    } else {
      score += 1;
      reasons.push("landline only");
    }
  }
  const age = leadFreshnessDays(input.timestamp, input.now);
  if (age !== null) {
    if (age <= 180) {
      score += 4;
      reasons.push(`recently updated on the map (${age} days ago)`);
    } else if (age <= 365) {
      score += 3;
      reasons.push(`updated on the map (${age} days ago)`);
    } else if (age <= 730) {
      score += 1;
      reasons.push(`updated on the map (${age} days ago)`);
    }
  }
  if (input.openingHours) {
    score += 1;
    reasons.push("opening hours listed (active business)");
  }
  return { score, reasons };
}

// Email domain must exist (MX record). Free mail domains are accepted directly.
// Unknown DNS errors do not block the lead.
async function emailDomainAcceptsMail(email: string): Promise<boolean> {
  const domain = email.split("@")[1]?.trim().toLowerCase();
  if (!domain) return false;
  if (["gmail.com", "yahoo.com", "hotmail.com", "outlook.com", "icloud.com"].includes(domain)) return true;
  try {
    const records = await Promise.race([
      resolveMx(domain),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("mx timeout")), 4000))
    ]);
    return Array.isArray(records) && records.length > 0;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "ENOTFOUND" || code === "ENODATA") return false;
    return true;
  }
}

function detectCategory(tags: Record<string, string>): string {
  if (tags.amenity === "cafe") return "cafe";
  if (tags.amenity === "restaurant") return "restaurant";
  if (tags.leisure === "fitness_centre") return "gym";
  if (tags.tourism === "hotel") return "hotel";
  if (tags.shop === "beauty" || tags.shop === "hairdresser") return "salon";
  return "store";
}

function cleanEmail(value: string | undefined): string | null {
  const email = (value || "").trim();
  if (!email || email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

function cleanPhone(value: string | undefined): string | null {
  const phone = (value || "").trim().slice(0, 40);
  return phone.replace(/\D/g, "").length >= 7 ? phone : null;
}

async function geocode(area: string): Promise<{ lat: number; lon: number; displayName: string } | null> {
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(area)}`;
  const res = await fetch(url, { headers: { "user-agent": USER_AGENT, accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) {
    console.error(`[maps-hunt] geocode failed ${res.status}`);
    return null;
  }
  const data = JSON.parse(await res.text()) as Array<{ lat?: string; lon?: string; display_name?: string }>;
  const first = Array.isArray(data) ? data[0] : undefined;
  const lat = Number(first?.lat);
  const lon = Number(first?.lon);
  if (!first || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { lat, lon, displayName: (first.display_name || area).slice(0, 200) };
}

// Overpass mirrors: the main server is often busy (502 / timeout), so try a
// few public mirrors before giving up. A busy server must show a clear error,
// not a fake "0 businesses found" result.
const OVERPASS_MAIN = "https://overpass-api.de/api/interpreter";
const OVERPASS_MIRRORS = [
  "https://overpass.openstreetmap.fr/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter"
];
// Main server first, then quick retry (it is often at capacity for a few
// seconds), then mirrors, then a final main retry.
const OVERPASS_ATTEMPTS: Array<{ endpoint: string; waitMs: number }> = [
  { endpoint: OVERPASS_MAIN, waitMs: 0 },
  { endpoint: OVERPASS_MAIN, waitMs: 2000 },
  ...OVERPASS_MIRRORS.map((endpoint) => ({ endpoint, waitMs: 0 })),
  { endpoint: OVERPASS_MAIN, waitMs: 4000 }
];

async function fetchNearby(lat: number, lon: number, categories: string[], radiusMeters: number): Promise<OverpassElement[]> {
  const parts: string[] = [];
  for (const category of categories) {
    const config = MAP_CATEGORIES[category];
    if (!config) continue;
    for (const filter of config.osm) {
      parts.push(`node${filter}(around:${radiusMeters},${lat},${lon});`);
    }
  }
  if (!parts.length) return [];
  const query = `[out:json][timeout:25];\n(\n${parts.join("\n")}\n);\nout meta center 600;`;
  let lastError = "koi server jawab nahi diya";
  for (const { endpoint, waitMs } of OVERPASS_ATTEMPTS) {
    if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "user-agent": USER_AGENT,
          accept: "application/json"
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(25_000)
      });
      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
        console.error(`[maps-hunt] ${endpoint} failed ${res.status}`);
        continue;
      }
      const text = await res.text();
      let data: { elements?: OverpassElement[] };
      try {
        data = JSON.parse(text) as { elements?: OverpassElement[] };
      } catch {
        lastError = "non-JSON reply";
        console.error(`[maps-hunt] ${endpoint} returned non-JSON (${text.slice(0, 80)})`);
        continue;
      }
      if (!Array.isArray(data.elements)) {
        lastError = "missing elements";
        console.error(`[maps-hunt] ${endpoint} reply has no elements`);
        continue;
      }
      console.log(`[maps-hunt] overpass ok via ${endpoint} (${data.elements.length} elements)`);
      return data.elements;
    } catch (error) {
      lastError = error instanceof Error ? error.message : "network error";
      console.error(`[maps-hunt] ${endpoint} error: ${lastError}`);
    }
  }
  throw new Error(`OpenStreetMap server abhi busy hai (${lastError}). 1-2 minute baad dobara try karo.`);
}

export interface MapHuntOptions {
  area: string;
  categories?: string[];
  // Source tag prefix; "AUTO-MAPS:" marks leads found by the daily auto hunt.
  sourcePrefix?: string;
  // Stop after creating this many leads in this run (daily cap still applies).
  maxLeads?: number;
  // Skip businesses that have no phone and no email (cannot be contacted).
  requireContact?: boolean;
  radiusMeters?: number;
}

export async function huntLocalBusinesses(
  database: DatabaseClient,
  input: MapHuntOptions
): Promise<MapHuntResult> {
  const area = input.area.trim().slice(0, 120);
  const categories = (input.categories && input.categories.length ? input.categories : Object.keys(MAP_CATEGORIES))
    .filter((c) => c in MAP_CATEGORIES);
  const sourcePrefix = input.sourcePrefix || "MAPS:";
  const radiusMeters = Math.min(30000, Math.max(500, input.radiusMeters ?? 4000));
  const leadLimit = leadDailyLimit();
  const runCap = input.maxLeads && input.maxLeads > 0 ? input.maxLeads : leadLimit;
  let leadsToday = await countLeadsToday();
  let createdThisRun = 0;

  const located = await geocode(area);
  if (!located) {
    throw new Error(`Area nahi mila: "${area}". City ya area ka pura naam likho (jaise: Indiranagar, Bengaluru).`);
  }

  const elements = await fetchNearby(located.lat, located.lon, categories, radiusMeters);
  const result: MapHuntResult = {
    area,
    resolvedArea: located.displayName,
    found: elements.length,
    created: [],
    skipped: 0,
    limitReached: false,
    leadsToday,
    leadLimit
  };

  // Collect every contactable candidate first, then rank them. The daily hunt
  // wants the lead that most clearly NEEDS a website and is most likely to REPLY
  // (mobile number / email, recently updated map entry, active business).
  interface Candidate {
    element: OverpassElement;
    name: string;
    source: string;
    category: string;
    config: CategoryConfig;
    phone: string | null;
    email: string | null;
    website: string;
    address: string;
    timestamp: string | null;
    score: number;
    reasons: string[];
  }

  const seenNames = new Set<string>();
  const seenSources = new Set<string>();
  const candidates: Candidate[] = [];
  for (const element of elements) {
    const tags = element.tags || {};
    const name = (tags.name || "").trim().slice(0, 120);
    if (name.length < 2) {
      result.skipped += 1;
      continue;
    }
    const nameKey = name.toLowerCase();
    if (seenNames.has(nameKey)) {
      result.skipped += 1;
      continue;
    }
    const source = `${sourcePrefix}${element.type}/${element.id}`;
    if (seenSources.has(source)) {
      result.skipped += 1;
      continue;
    }
    // Same business already imported by any hunt (manual or auto)?
    const existing = await database.customerEnquiry.findFirst({
      where: { source: { endsWith: `:${element.type}/${element.id}` } },
      select: { id: true }
    });
    if (existing) {
      result.skipped += 1;
      continue;
    }
    const category = detectCategory(tags);
    const config = MAP_CATEGORIES[category] || MAP_CATEGORIES.store!;
    const phone = cleanPhone(tags.phone || tags["contact:phone"] || tags["contact:mobile"] || tags["contact:mobile:phone"]);
    const email = cleanEmail(tags.email || tags["contact:email"]);
    if (input.requireContact && !phone && !email) {
      result.skipped += 1;
      continue;
    }
    const website = (tags.website || tags["contact:website"] || "").trim().slice(0, 200);
    const address = [tags["addr:housenumber"], tags["addr:street"], tags["addr:suburb"], tags["addr:city"], tags["addr:postcode"]]
      .filter(Boolean).join(", ").slice(0, 240);
    const timestamp = typeof element.timestamp === "string" && element.timestamp ? element.timestamp : null;
    const { score, reasons } = scoreLeadCandidate({
      website,
      phone,
      email,
      timestamp,
      openingHours: Boolean(tags.opening_hours)
    });
    seenNames.add(nameKey);
    seenSources.add(source);
    candidates.push({ element, name, source, category, config, phone, email, website, address, timestamp, score, reasons });
  }

  // Best lead first; for equal scores the most recently updated entry wins.
  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (Date.parse(b.timestamp || "") || 0) - (Date.parse(a.timestamp || "") || 0);
  });

  for (const candidate of candidates) {
    if (leadsToday >= leadLimit || createdThisRun >= runCap) {
      result.limitReached = true;
      break;
    }
    let { phone, email } = candidate;
    // Email-only lead: check the email domain really accepts mail, otherwise the
    // lead will never reply. No phone and a dead email domain -> skip it.
    if (email && !phone) {
      const acceptsMail = await emailDomainAcceptsMail(email);
      if (!acceptsMail) {
        if (!phone) {
          result.skipped += 1;
          continue;
        }
        email = null;
      }
    }
    const { name, source, category, config, website, address, timestamp, score, reasons } = candidate;
    const requirements = [
      `Local ${config.label} business "${name}" found via Maps hunt near ${located.displayName}.`,
      address ? `Address: ${address}.` : "",
      `Phone: ${phone || "not listed"} | Email: ${email || "not listed"} | Website: ${website || "none"}.`,
      timestamp ? `Map entry last updated: ${timestamp.slice(0, 10)}.` : "",
      `Why this lead: ${reasons.join("; ")} (lead score ${score}).`,
      `Lead source: Maps hunt (owner searched "${area}").`,
      `Opportunity: build a ${config.pitch}.`
    ].filter(Boolean).join("\n").slice(0, 5000);

    const record = await database.$transaction(async (tx) => {
      const created = await tx.customerEnquiry.create({
        data: {
          name,
          companyName: name,
          contactEmail: email,
          contactPhone: phone,
          projectType: "Website",
          requirements,
          requestedFeatures: config.features,
          status: "NEW",
          source
        },
        select: { id: true }
      });
      await tx.auditEvent.create({
        data: {
          actorType: "SYSTEM",
          action: "customer_enquiry.map_lead_imported",
          entityType: "customer_enquiry",
          entityId: created.id,
          metadata: { source, name, category, area, resolvedArea: located.displayName, score, reasons, lastUpdated: timestamp }
        }
      });
      await tx.outboxEvent.create({
        data: {
          eventKey: randomUUID(),
          eventType: "customer.enquiry.received",
          aggregateType: "customer_enquiry",
          aggregateId: created.id,
          payload: { enquiryId: created.id, source: "MAPS" }
        }
      });
      return created;
    });

    leadsToday += 1;
    createdThisRun += 1;
    result.created.push({ id: record.id, name, category, phone, email, source, score, reasons });
    result.leadsToday = leadsToday;
  }

  if (leadsToday >= leadLimit) {
    result.leadsToday = leadsToday;
  }
  console.log(`[maps-hunt] area="${area}" prefix=${sourcePrefix} found=${result.found} created=${result.created.length} skipped=${result.skipped} leadsToday=${result.leadsToday}/${leadLimit}`);
  return result;
}
