// apps/api/src/maps-hunt.ts
// Local business lead hunt using free OpenStreetMap data (no API key, no billing).
// Owner types an area (e.g. "Indiranagar, Bengaluru") and categories (cafe, gym,
// hotel, store...). Nearby businesses become customer enquiries with source
// "MAPS:<type>/<id>" so the dashboard shows exactly where each lead came from.
// Respects LEAD_DAILY_LIMIT: no more than the daily cap of auto-found leads.

import { randomUUID } from "node:crypto";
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
}

export interface MapHuntResult {
  area: string;
  resolvedArea: string;
  found: number;
  created: Array<{ id: string; name: string; category: string; phone: string | null; email: string | null; source: string }>;
  skipped: number;
  limitReached: boolean;
  leadsToday: number;
  leadLimit: number;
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
  const query = `[out:json][timeout:25];\n(\n${parts.join("\n")}\n);\nout tags center 600;`;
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

  const seenNames = new Set<string>();
  for (const element of elements) {
    const tags = element.tags || {};
    const name = (tags.name || "").trim().slice(0, 120);
    if (name.length < 2) {
      result.skipped += 1;
      continue;
    }
    const source = `${sourcePrefix}${element.type}/${element.id}`;
    // Same business already imported by any hunt (manual or auto)?
    const existing = await database.customerEnquiry.findFirst({
      where: { source: { endsWith: `:${element.type}/${element.id}` } },
      select: { id: true }
    });
    if (existing) {
      result.skipped += 1;
      continue;
    }
    const nameKey = name.toLowerCase();
    if (seenNames.has(nameKey)) {
      result.skipped += 1;
      continue;
    }
    if (leadsToday >= leadLimit || createdThisRun >= runCap) {
      result.limitReached = true;
      break;
    }

    const category = detectCategory(tags);
    const config = MAP_CATEGORIES[category] || MAP_CATEGORIES.store!;
    const phone = cleanPhone(tags.phone || tags["contact:phone"] || tags["contact:mobile"]);
    const email = cleanEmail(tags.email || tags["contact:email"]);
    if (input.requireContact && !phone && !email) {
      result.skipped += 1;
      continue;
    }
    const website = (tags.website || tags["contact:website"] || "").trim().slice(0, 200);
    const address = [tags["addr:housenumber"], tags["addr:street"], tags["addr:suburb"], tags["addr:city"], tags["addr:postcode"]]
      .filter(Boolean).join(", ").slice(0, 240);

    const requirements = [
      `Local ${config.label} business "${name}" found via Maps hunt near ${located.displayName}.`,
      address ? `Address: ${address}.` : "",
      `Phone: ${phone || "not listed"} | Email: ${email || "not listed"} | Website: ${website || "none"}.`,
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
          metadata: { source, name, category, area, resolvedArea: located.displayName }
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

    seenNames.add(nameKey);
    leadsToday += 1;
    createdThisRun += 1;
    result.created.push({ id: record.id, name, category, phone, email, source });
    result.leadsToday = leadsToday;
  }

  if (leadsToday >= leadLimit) {
    result.leadsToday = leadsToday;
  }
  console.log(`[maps-hunt] area="${area}" prefix=${sourcePrefix} found=${result.found} created=${result.created.length} skipped=${result.skipped} leadsToday=${result.leadsToday}/${leadLimit}`);
  return result;
}
