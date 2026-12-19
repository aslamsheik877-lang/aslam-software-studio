// apps/api/src/demo-templates.ts
// The 16 handcrafted premium demo pages from the public site (apps/web/site/demos)
// are reused as the quality base for every auto-generated customer demo.
// - pickTemplate() chooses the best matching template from the enquiry text.
// - buildTemplateDemoHtml() loads that template, personalizes the brand name and
//   the demo ribbon for the customer, so every lead gets the same premium look,
//   working interactions and full sections as the public gallery demos.

import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const WEB_DIR = process.env.WEB_DIR?.trim() || join(dirname(fileURLToPath(import.meta.url)), "../../../web");

export interface DemoTemplateMeta {
  id: string;
  label: string;
  keywords: string[];
  summary: string;
  brands: string[];
}

export interface TemplateEnquiry {
  name: string;
  companyName: string | null;
  projectType: string;
  requirements: string;
  requestedFeatures: string[];
  source?: string;
}

export const DEMO_TEMPLATES: DemoTemplateMeta[] = [
  {
    id: "spice",
    label: "Restaurant website",
    keywords: ["restaurant", "food", "kitchen", "menu", "dining", "dine", "biryani", "catering", "cloud kitchen", "tiffin", "chef", "cuisine"],
    summary: "Dark warm restaurant site with hero, full menu, table booking form, gallery, reviews and WhatsApp ordering.",
    brands: ["Spice Route"]
  },
  {
    id: "cafe",
    label: "Cafe website",
    keywords: ["cafe", "café", "coffee", "bakery", "bakes", "tea shop", "juice"],
    summary: "Warm cream cafe site with hero, menu cards, gallery, story section, visit/contact and WhatsApp.",
    brands: ["Cafe Aroma"]
  },
  {
    id: "dental",
    label: "Clinic / dental website",
    keywords: ["dental", "dentist", "clinic", "doctor", "teeth", "hospital", "patient", "health", "medical"],
    summary: "Trust-focused clinic site with services, doctors, online appointment form, testimonials and FAQ.",
    brands: ["Sharma Dental Clinic", "Sharma Dental"]
  },
  {
    id: "fitzone",
    label: "Gym website",
    keywords: ["gym", "fitness", "workout", "yoga", "trainer", "zumba", "crossfit"],
    summary: "Bold dark gym site with membership plans, class timetable, trainers, free-trial form and reviews.",
    brands: ["FitZone Gym", "FitZone"]
  },
  {
    id: "salon",
    label: "Salon & spa website",
    keywords: ["salon", "spa", "beauty", "parlour", "parlor", "hair", "makeup", "nails", "massage"],
    summary: "Elegant salon site with services + price list, gallery, online appointment booking and reviews.",
    brands: ["Glow Salon & Spa", "Glow Salon"]
  },
  {
    id: "myshop",
    label: "Online store / e-commerce",
    keywords: ["shopify", "woocommerce", "ecommerce", "e-commerce", "online store", "store", "shop", "product", "cart", "checkout", "retail", "dropshipping"],
    summary: "Full e-commerce store with product grid, category tabs, cart drawer, offer strip and WhatsApp order.",
    brands: ["MyShop Store", "MyShop"]
  },
  {
    id: "school",
    label: "School / education website",
    keywords: ["school", "college", "education", "admission", "student", "coaching", "institute", "academy", "lms", "learning"],
    summary: "School site with admissions, programmes, facilities, gallery, enquiry form and announcements.",
    brands: ["Bright Minds School", "Bright Minds"]
  },
  {
    id: "verma",
    label: "Real estate website",
    keywords: ["real estate", "property", "properties", "builder", "apartment", "flat", "land", "estate", "realty"],
    summary: "Real estate site with property listings, filters, featured homes, EMI/visit enquiry and agent contact.",
    brands: ["Verma Estates"]
  },
  {
    id: "wanderly",
    label: "Travel / hotel website",
    keywords: ["travel", "tour", "trip", "holiday", "hotel", "resort", "homestay", "visa", "flight"],
    summary: "Travel site with tour packages, destination filters, itinerary cards, booking enquiry and reviews.",
    brands: ["Wanderly Travels", "Wanderly"]
  },
  {
    id: "royal",
    label: "Event planner website",
    keywords: ["wedding", "event", "events", "planner", "decor", "party"],
    summary: "Event planner site with services, packages, gallery, enquiry form and testimonials.",
    brands: ["Royal Events"]
  },
  {
    id: "quickfix",
    label: "Home services website",
    keywords: ["repair", "plumber", "electrician", "plumbing", "cleaning", "maintenance", "carpenter", "ac service", "handyman"],
    summary: "Home services site with service list, pricing, same-day booking form, testimonials and WhatsApp.",
    brands: ["QuickFix Services", "QuickFix"]
  },
  {
    id: "urban",
    label: "Interior design website",
    keywords: ["interior", "interiors", "architecture", "architect", "furniture", "modular", "design studio"],
    summary: "Interior design portfolio site with project gallery, services, process, consultation booking.",
    brands: ["Urban Interiors"]
  },
  {
    id: "hope",
    label: "NGO / charity website",
    keywords: ["ngo", "charity", "foundation", "donation", "nonprofit", "non-profit", "welfare", "trust"],
    summary: "NGO site with mission, programmes, impact stats, donation form and volunteer section.",
    brands: ["Hope Foundation"]
  },
  {
    id: "alex",
    label: "Personal portfolio website",
    keywords: ["portfolio", "resume", "personal website", "profile", "photographer", "designer portfolio"],
    summary: "Personal portfolio with hero, projects, skills, testimonials, contact form and resume download.",
    brands: ["Alex Mehra"]
  },
  {
    id: "launchpad",
    label: "SaaS dashboard / web app",
    keywords: ["dashboard", "saas", "crm", "erp", "admin panel", "analytics", "trading", "tradingview", "filtering", "inventory", "management system", "portal", "web app", "web application", "automation", "scraper", "bot", "app", "software", "api", "excel", "script", "python", "php", "react", "laravel", "django", "node", "next.js"],
    summary: "SaaS business dashboard with KPI cards, charts, orders/customers tables, filters, search and actions.",
    brands: ["LaunchPad"]
  },
  {
    id: "nova",
    label: "Business website",
    keywords: ["business website", "corporate", "company profile", "office supplies", "b2b", "wholesale", "catalog", "catalogue", "wordpress", "landing page", "website"],
    summary: "Clean corporate business site with product catalogue, category tabs, cart/quote, why-us, reviews and enquiry form.",
    brands: ["Nova Enterprises", "Nova"]
  }
];

const DEFAULT_TEMPLATE_ID = "nova";

function haystack(enquiry: TemplateEnquiry): string {
  return [
    enquiry.name,
    enquiry.companyName || "",
    enquiry.projectType,
    enquiry.requirements,
    ...(enquiry.requestedFeatures || [])
  ].join(" \n ").toLowerCase();
}

// Generic web words must not beat a specific business type (for example a
// "cafe website" lead must pick the cafe template, not the generic business one).
const GENERIC_KEYWORDS = new Set([
  "website", "app", "landing page", "wordpress", "business website", "web app", "web application"
]);

// Picks the best matching template. Specific keywords score higher, and hits in
// the business name / company / project type count double.
export function pickTemplate(enquiry: TemplateEnquiry): DemoTemplateMeta {
  const text = haystack(enquiry);
  const identity = [enquiry.name, enquiry.companyName || "", enquiry.projectType].join(" \n ").toLowerCase();
  // Maps-hunt leads name their category ("Local Cafe business ..."). Competitor
  // research words (menu, food, restaurant) must not pick the wrong template.
  const localCategory = (enquiry.requirements.match(/\bLocal\s+([A-Za-z &]{2,30}?)\s+business\b/i)?.[1] || "").trim().toLowerCase();
  const CATEGORY_TEMPLATE: Record<string, string> = {
    cafe: "cafe", restaurant: "spice", gym: "fitzone", hotel: "wanderly", salon: "salon", store: "myshop"
  };
  const preferredId = CATEGORY_TEMPLATE[localCategory] || "";
  let best: DemoTemplateMeta | null = null;
  let bestScore = 0;
  for (const template of DEMO_TEMPLATES) {
    let score = preferredId === template.id ? 50 : 0;
    for (const keyword of template.keywords) {
      const key = keyword.toLowerCase();
      if (!text.includes(key)) continue;
      let weight = key.includes(" ") ? 4 : key.length >= 7 ? 3 : 2;
      if (GENERIC_KEYWORDS.has(key)) weight = 1;
      score += weight + (identity.includes(key) ? weight : 0);
    }
    if (score > bestScore) {
      best = template;
      bestScore = score;
    }
  }
  if (best) return best;
  return DEMO_TEMPLATES.find((t) => t.id === DEFAULT_TEMPLATE_ID) || DEMO_TEMPLATES[0]!;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// A brand name we can safely put on the customer's demo. Freelancer project
// titles ("Looking for wordpress expert") are not brand names, so they are skipped.
// Website / manual enquiries without a company name keep the sample brand and
// only show the customer name in the demo ribbon.
export function usableBrandName(enquiry: TemplateEnquiry): string | null {
  const fromCompany = (enquiry.companyName || "").trim();
  const source = String(enquiry.source || "");
  const raw = (fromCompany || (source.startsWith("FREELANCER") ? enquiry.name : "")).trim().replace(/\s+/g, " ");
  if (raw.length < 2 || raw.length > 34) return null;
  if (/\b(looking for|need|needs|hire|hiring|expert|developer|designer|wordpress|shopify|website|project|build|create|fix|edit|help|required|freelancer|web|app|site)\b/i.test(raw)) {
    return null;
  }
  return raw;
}

export async function loadTemplateHtml(templateId: string): Promise<string | null> {
  const known = DEMO_TEMPLATES.some((t) => t.id === templateId);
  if (!known) return null;
  try {
    return await readFile(join(WEB_DIR, "site", "demos", `${templateId}.html`), "utf8");
  } catch (error) {
    console.error(`[demo] template ${templateId} not readable:`, error instanceof Error ? error.message : error);
    return null;
  }
}

// Personalizes a template for the enquiry: customer brand, title and demo ribbon.
export function personalizeTemplate(html: string, enquiry: TemplateEnquiry, template: DemoTemplateMeta): string {
  let result = html;
  const brand = usableBrandName(enquiry);
  const displayName = (enquiry.companyName || enquiry.name || brand || "your business").trim().slice(0, 60);

  if (brand) {
    const safeBrand = escapeHtml(brand);
    for (const sample of template.brands) {
      result = result.replace(new RegExp(escapeRegex(sample), "g"), safeBrand);
    }
  }

  // Clear, honest title + a ribbon that names the customer.
  const titleBrand = brand ? escapeHtml(brand) : template.label;
  result = result.replace(/<title>[\s\S]*?<\/title>/i, `<title>${titleBrand} — Free live demo by ASLAM Software Studio</title>`);

  const ribbon = `<div class="demo-ribbon" style="pointer-events:none"><b>✦ Free live demo</b> prepared for ${escapeHtml(displayName)} <span>by ASLAM Software Studio</span></div>`;
  if (/<a class="demo-ribbon"[^>]*>[\s\S]*?<\/a>/i.test(result)) {
    result = result.replace(/<a class="demo-ribbon"[^>]*>[\s\S]*?<\/a>/i, ribbon);
  } else {
    const lower = result.toLowerCase();
    const bodyIdx = lower.indexOf("<body");
    if (bodyIdx !== -1) {
      const tagEnd = result.indexOf(">", bodyIdx);
      if (tagEnd !== -1) result = result.slice(0, tagEnd + 1) + "\n" + ribbon + result.slice(tagEnd + 1);
    } else {
      result = ribbon + result;
    }
  }
  return result;
}

export async function buildTemplateDemoHtml(enquiry: TemplateEnquiry): Promise<{ html: string; template: DemoTemplateMeta } | null> {
  const template = pickTemplate(enquiry);
  const raw = await loadTemplateHtml(template.id);
  if (!raw) return null;
  return { html: personalizeTemplate(raw, enquiry, template), template };
}
