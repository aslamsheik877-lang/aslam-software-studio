// apps/api/src/demo-images.ts
// Automatic image collection for a lead demo.
// Sources, in order:
//  1. The lead's own website (og:image + <img> photos) — the best match for the business.
//  2. Wikimedia Commons search for "<city> <category>" — free licensed real photos.
//  3. AI-generated preview images (Gemini image model when it is available, else
//     the free Hugging Face ZeroGPU FLUX Space when HF_TOKEN is set, else Hugging
//     Face Inference Providers when the account has credits, else the free no-key
//     Pollinations image service) when the research found too few real photos. Prompts are built from the lead's category, city and brand, so
//     the demo never looks empty and never needs a manual fix.
// Each image is downloaded, size-limited, and embedded in the demo HTML as a data
// URI (so the demo page stays self-contained and survives redeploys). When no
// image can be collected, the demo stays as it is.

import type { LeadResearchBrief } from "./lead-research.js";
import { decodeEntities, fetchPage, stripTags } from "./web-search.js";

export interface DemoImage {
  dataUri: string;
  alt: string;
  credit: string;
  sourceUrl: string;
  source: "website" | "wikimedia" | "ai";
}

export interface DemoImageOptions {
  maxImages?: number;
  // Raw bytes before base64. Keeps the stored demo HTML reasonable in size.
  maxImageBytes?: number;
  maxTotalBytes?: number;
}

const MAX_IMAGE_BYTES = 320_000;
const MAX_TOTAL_BYTES = 650_000;
const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);
const IMAGE_SKIP_WORDS = /(logo|icon|favicon|sprite|avatar|placeholder|badge|payment|flag|pixel|tracking|blank|loader|loading|whatsapp|facebook|instagram|twitter|share|banner-ad|spacer|1x1)/i;

function imagesEnabled(): boolean {
  return !["off", "0", "false", "no"].includes((process.env.LEAD_RESEARCH_IMAGES ?? "on").trim().toLowerCase());
}

function cleanAlt(value: string): string {
  return decodeEntities(value).replace(/\s+/g, " ").trim().slice(0, 110);
}

function extensionAlt(url: string, fallback: string): string {
  const last = url.split(/[?#]/)[0]?.split("/").pop() || "";
  const name = decodeURIComponent(last).replace(/\.[a-z0-9]+$/i, "").replace(/[-_+]+/g, " ").replace(/\s+/g, " ").trim();
  return name.length >= 3 && name.length <= 90 && /[a-z]/i.test(name) ? `${fallback}: ${name}` : fallback;
}

function resolveImageUrl(src: string, baseUrl: string): string | null {
  const raw = decodeEntities(src).trim();
  if (!raw || raw.startsWith("data:") || raw.startsWith("blob:")) return null;
  try {
    const url = new URL(raw, baseUrl);
    if (!/^https?:$/.test(url.protocol)) return null;
    if (/\.(svg|gif|ico|bmp)(\?|$)/i.test(url.pathname)) return null;
    if (IMAGE_SKIP_WORDS.test(url.pathname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

// Pulls candidate image URLs from a website's HTML: social preview image first,
// then content images (src / data-src / srcset).
export function extractWebsiteImageUrls(html: string, baseUrl: string): string[] {
  const found: string[] = [];
  const push = (src: string | undefined) => {
    if (!src) return;
    const url = resolveImageUrl(src, baseUrl);
    if (url && !found.includes(url)) found.push(url);
  };
  const metas = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of metas) {
    if (/property=["'](?:og:image(?::secure_url)?|twitter:image)["']/i.test(tag) || /name=["'](?:og:image|twitter:image)["']/i.test(tag)) {
      push(tag.match(/content=["']([^"']+)["']/i)?.[1]);
    }
  }
  const imgTags = html.match(/<img\b[^>]*>/gi) || [];
  for (const tag of imgTags) {
    const lazy = tag.match(/\b(?:data-src|data-lazy-src|data-original|data-srcset)="([^"\s,]+)/i)?.[1];
    const srcset = tag.match(/\bsrcset="([^"\s,]+)/i)?.[1];
    const src = tag.match(/\bsrc="([^"]+)"/i)?.[1];
    push(lazy);
    push(srcset);
    push(src);
  }
  return found.slice(0, 12);
}

async function downloadImage(url: string, timeoutMs = 12_000): Promise<{ buffer: Buffer; mime: string } | null> {
  try {
    const res = await fetch(url, {
      headers: {
        "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        accept: "image/jpeg,image/png,image/webp,image/*;q=0.5,*/*;q=0.2"
      },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "follow"
    });
    if (!res.ok) return null;
    const mime = (res.headers.get("content-type") || "").split(";")[0]!.trim().toLowerCase();
    if (!ALLOWED_MIME.has(mime)) return null;
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length < 6_000 || buffer.length > MAX_IMAGE_BYTES) return null;
    return { buffer, mime };
  } catch {
    return null;
  }
}

async function collectWebsiteImages(
  brief: LeadResearchBrief,
  enquiryName: string,
  limit: number
): Promise<DemoImage[]> {
  if (!brief.website) return [];
  const page = await fetchPage(brief.website, { timeoutMs: 12_000, maxBytes: 400_000 });
  if (!page) return [];
  const urls = extractWebsiteImageUrls(page.html, page.finalUrl);
  const images: DemoImage[] = [];
  for (const url of urls) {
    if (images.length >= limit) break;
    const file = await downloadImage(url);
    if (!file) continue;
    images.push({
      dataUri: `data:${file.mime};base64,${file.buffer.toString("base64")}`,
      alt: extensionAlt(url, enquiryName),
      credit: `Photo from ${enquiryName} website`,
      sourceUrl: url,
      source: "website"
    });
  }
  return images;
}

interface CommonsPage {
  title?: string;
  imageinfo?: Array<{
    thumburl?: string;
    url?: string;
    mime?: string;
    extmetadata?: Record<string, { value?: string }>;
  }>;
}

// Wikimedia Commons search (free, CC-licensed). The search backend is sometimes
// busy, so it is retried a few times before giving up.
export async function searchCommonsImages(query: string, limit = 6): Promise<Array<{ url: string; title: string; credit: string }>> {
  const api =
    "https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6" +
    `&gsrsearch=${encodeURIComponent(query.slice(0, 120))}&gsrlimit=${Math.min(10, Math.max(limit, 4))}` +
    "&prop=imageinfo&iiprop=url|mime|extmetadata&iiurlwidth=960";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
    try {
      const res = await fetch(api, {
        headers: {
          "user-agent": "ASLAM-Software-Studio-Lead-Research/1.0 (https://aslam-software-studio-production.up.railway.app; contact: aslamsheik877@gmail.com)",
          accept: "application/json"
        },
        signal: AbortSignal.timeout(12_000)
      });
      if (!res.ok) continue;
      const data = (await res.json()) as { query?: { pages?: Record<string, CommonsPage> } };
      const pages = Object.values(data.query?.pages || {}).sort((a, b) => (a.title || "").localeCompare(b.title || ""));
      const out: Array<{ url: string; title: string; credit: string }> = [];
      for (const page of pages) {
        const info = page.imageinfo?.[0];
        const url = info?.thumburl || info?.url;
        const title = page.title || "";
        const mime = (info?.mime || "").toLowerCase();
        if (!url || !ALLOWED_MIME.has(mime)) continue;
        if (/(logo|icon|map|diagram|coat of arms|flag|seal|portrait)/i.test(title)) continue;
        const meta = info?.extmetadata || {};
        const artist = meta.Artist?.value ? stripTags(meta.Artist.value).slice(0, 60) : "Wikimedia Commons";
        const license = meta.LicenseShortName?.value ? stripTags(meta.LicenseShortName.value).slice(0, 30) : "free license";
        out.push({
          url,
          title: cleanAlt(title.replace(/^File:/i, "").replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ")),
          credit: `Wikimedia Commons — ${artist} (${license})`
        });
        if (out.length >= limit) break;
      }
      if (out.length) return out;
    } catch {
      // try again
    }
  }
  return [];
}

async function collectCommonsImages(query: string, limit: number): Promise<DemoImage[]> {
  if (!query.trim()) return [];
  const candidates = await searchCommonsImages(query, limit + 2);
  const images: DemoImage[] = [];
  for (const candidate of candidates) {
    if (images.length >= limit) break;
    const file = await downloadImage(candidate.url, 15_000);
    if (!file) continue;
    images.push({
      dataUri: `data:${file.mime};base64,${file.buffer.toString("base64")}`,
      alt: candidate.title,
      credit: candidate.credit,
      sourceUrl: candidate.url,
      source: "wikimedia"
    });
  }
  return images;
}

// Arabic city names are mapped to their common English search name, because
// Wikimedia Commons and image models find far more results in English.
const CITY_ENGLISH: Record<string, string> = {
  "الرياض": "Riyadh", "جدة": "Jeddah", "مكة": "Makkah", "مكة المكرمة": "Makkah",
  "المدينة": "Medina", "المدينة المنورة": "Medina", "الدمام": "Dammam", "الخبر": "Khobar",
  "الظهران": "Dhahran", "دبي": "Dubai", "أبوظبي": "Abu Dhabi", "الشارقة": "Sharjah",
  "الدوحة": "Doha", "الكويت": "Kuwait City", "مسقط": "Muscat", "المنامة": "Manama"
};

export function citySearchName(city: string): string {
  const raw = city.trim();
  return CITY_ENGLISH[raw] || raw;
}

// Image prompt sets per business category. Every prompt is a photo brief for one
// section of the demo (hero, interior, product, people). No text or logos, so the
// generated image never shows wrong spelling.
const AI_IMAGE_PROMPTS: Record<string, string[]> = {
  cafe: [
    "Warm modern specialty coffee shop interior with wood and brass details, soft golden light, guests in the background, premium editorial photograph",
    "Close-up of barista pouring latte art in a ceramic cup on a marble counter, cozy cafe, shallow depth of field",
    "Fresh pastries and desserts on a wooden cafe table beside a cappuccino, warm ambient light, appetizing food photography"
  ],
  restaurant: [
    "Elegant restaurant dining room in the evening with warm pendant lights, set tables and happy guests, premium interior photograph",
    "Signature grilled dish plated beautifully with herbs and sauce, rustic table, appetizing professional food photography",
    "Chef preparing food in an open kitchen, flames and fresh ingredients, warm cinematic light"
  ],
  hotel: [
    "Luxury hotel lobby with marble floors, elegant seating, tall windows and warm golden lighting, wide architectural photograph",
    "Premium hotel bedroom with a made king bed, soft linens, city view window and warm lamps, interior photography",
    "Hotel pool terrace at sunset with lounge chairs and palm trees, resort photography"
  ],
  gym: [
    "Modern premium gym interior with strength machines, dumbbells and dramatic dark lighting with accent colours, wide photograph",
    "Personal trainer coaching a client in a bright fitness studio, energetic mood, candid photograph",
    "Group fitness class in a clean modern studio with large windows, natural light, candid photograph"
  ],
  salon: [
    "Upscale hair and beauty salon interior with elegant mirrors, styling chairs, marble and soft warm lights, interior photograph",
    "Stylist finishing a client's hair in a luxury salon, candid professional photograph",
    "Spa treatment room with candles, folded towels and soft neutral tones, calm relaxing atmosphere"
  ],
  store: [
    "Modern boutique retail store interior with neatly arranged products on wooden shelves and warm spotlighting, wide photograph",
    "Close-up of premium products displayed on a clean counter with soft shadows, product photography",
    "Friendly shop assistant helping a customer at the counter, bright candid photograph"
  ],
  clinic: [
    "Clean modern medical clinic reception with soft blue and white tones, comfortable seating and bright natural light, interior photograph",
    "Friendly doctor in a white coat talking with a patient in a bright modern consultation room, professional photograph",
    "Modern dental treatment room with advanced equipment, clean and calm, interior photograph"
  ],
  generic: [
    "Modern storefront exterior of a local business in the evening with warm lighting and glass windows, architectural photograph",
    "Inviting interior of a modern local business with warm lighting, clean design and friendly atmosphere",
    "Close-up of a friendly business owner welcoming a customer, bright natural light, candid photograph"
  ]
};

function categoryKey(category: string): string {
  const value = (category || "").toLowerCase();
  if (/cafe|café|coffee|bakery|tea|juice/.test(value)) return "cafe";
  if (/restaurant|food|kitchen|dining|grill/.test(value)) return "restaurant";
  if (/hotel|resort|suites|hospitality/.test(value)) return "hotel";
  if (/gym|fitness|sport/.test(value)) return "gym";
  if (/salon|spa|beauty|hair|barber|nails/.test(value)) return "salon";
  if (/clinic|dental|medical|doctor|health/.test(value)) return "clinic";
  if (/store|shop|retail|boutique|market/.test(value)) return "store";
  return "generic";
}

// Builds AI image prompts from the lead's category, city and country. The city is
// added to every prompt so the visuals feel local to the customer.
export function buildImagePrompts(
  input: { category?: string; city?: string; country?: string },
  count: number
): string[] {
  const pool = AI_IMAGE_PROMPTS[categoryKey(input.category || "")] || AI_IMAGE_PROMPTS.generic!;
  const place = [citySearchName(input.city || ""), input.country && input.country !== "Unknown" ? input.country : ""]
    .filter(Boolean).join(", ");
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const base = pool[i % pool.length]!;
    out.push(`${base}${place ? `, in ${place}` : ""}. No text, no logo, no watermark.`);
  }
  return out;
}

// Gemini image model (Nano Banana family). The API may be paid-only or out of
// quota; in that case it is disabled for the rest of this process and the free
// Pollinations fallback is used instead.
let geminiImageDisabled = false;

async function generateGeminiImage(prompt: string): Promise<{ buffer: Buffer; mime: string } | null> {
  if (geminiImageDisabled) return null;
  const key = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  if (!key) return null;
  const model = (process.env.GEMINI_IMAGE_MODEL || "gemini-2.5-flash-image").trim();
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: { "x-goog-api-key": key, "content-type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { responseModalities: ["IMAGE"] }
        }),
        signal: AbortSignal.timeout(60_000)
      }
    );
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      if (res.status === 429 || res.status === 401 || res.status === 403) geminiImageDisabled = true;
      console.log(`[demo-images] gemini image skipped (${res.status}): ${body.replace(/\s+/g, " ").slice(0, 120)}`);
      return null;
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { mimeType?: string; data?: string }; inline_data?: { mime_type?: string; data?: string } }> } }>;
    };
    const parts = data.candidates?.[0]?.content?.parts || [];
    for (const part of parts) {
      const inline = part.inlineData || part.inline_data;
      const mime = ((inline as { mimeType?: string; mime_type?: string } | undefined)?.mimeType || (inline as { mime_type?: string } | undefined)?.mime_type || "").toLowerCase();
      const b64 = inline?.data || "";
      if (!b64 || !ALLOWED_MIME.has(mime)) continue;
      const buffer = Buffer.from(b64, "base64");
      if (buffer.length < 6_000 || buffer.length > MAX_IMAGE_BYTES) continue;
      return { buffer, mime };
    }
    return null;
  } catch (error) {
    console.log(`[demo-images] gemini image error: ${error instanceof Error ? error.message : error}`);
    return null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Hugging Face Inference Providers (Bearer token, e.g. HF_TOKEN=hf_...).
// Free accounts get a small monthly credit; image models such as FLUX.1-schnell
// are cheap. When the token is missing or out of credit, this provider is skipped
// and the free Pollinations fallback is used instead.
let huggingFaceImageDisabled = false;

async function generateHuggingFaceImage(prompt: string): Promise<{ buffer: Buffer; mime: string } | null> {
  if (huggingFaceImageDisabled) return null;
  const token = (process.env.HF_TOKEN || process.env.HUGGINGFACE_API_KEY || process.env.HUGGINGFACE_HUB_TOKEN || "").trim();
  if (!token) return null;
  const model = (process.env.HF_IMAGE_MODEL || "stabilityai/stable-diffusion-3-medium-diffusers").trim();
  const modelPath = model.split("/").map(encodeURIComponent).join("/");
  const url = `https://router.huggingface.co/hf-inference/models/${modelPath}`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          accept: "image/jpeg,image/png,image/webp,image/*;q=0.5,*/*;q=0.2"
        },
        body: JSON.stringify({ inputs: prompt.slice(0, 900), parameters: { width: 1024, height: 720 } }),
        signal: AbortSignal.timeout(90_000)
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        if (res.status === 401 || res.status === 402 || res.status === 403 || res.status === 429) huggingFaceImageDisabled = true;
        // 503 usually means the model is waking up; wait once and try again.
        if (res.status === 503 && attempt === 0) {
          await sleep(10_000);
          continue;
        }
        console.log(`[demo-images] huggingface image skipped (${res.status}): ${body.replace(/\s+/g, " ").slice(0, 140)}`);
        return null;
      }
      const mime = (res.headers.get("content-type") || "").split(";")[0]!.trim().toLowerCase();
      if (!ALLOWED_MIME.has(mime)) return null;
      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length < 6_000 || buffer.length > MAX_IMAGE_BYTES) return null;
      return { buffer, mime };
    } catch (error) {
      console.log(`[demo-images] huggingface image error: ${error instanceof Error ? error.message : error}`);
      if (attempt === 0) await sleep(4000);
    }
  }
  return null;
}

// Free Hugging Face ZeroGPU Space (black-forest-labs/FLUX.1-schnell).
// A free HF account gets 5 minutes of GPU per day (2 minutes without a token).
// One image takes about 8 seconds. Calls use the Gradio queue API: POST
// /gradio_api/call/infer returns an event id; GET .../<id> streams the result.
let huggingFaceSpaceDisabled = false;

async function generateHuggingFaceSpaceImage(prompt: string): Promise<{ buffer: Buffer; mime: string } | null> {
  if (huggingFaceSpaceDisabled) return null;
  const space = (process.env.HF_IMAGE_SPACE_URL || "https://black-forest-labs-flux-1-schnell.hf.space").trim().replace(/\/+$/, "");
  const token = (process.env.HF_TOKEN || process.env.HUGGINGFACE_API_KEY || process.env.HUGGINGFACE_HUB_TOKEN || "").trim();
  const authHeaders: Record<string, string> = {};
  if (token) {
    authHeaders["X-HF-Authorization"] = `Bearer ${token}`;
    authHeaders.authorization = `Bearer ${token}`;
  }
  const base = `${space}/gradio_api/call/infer`;
  try {
    const submit = await fetch(base, {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders },
      body: JSON.stringify({ data: [prompt.slice(0, 900), Math.floor(Math.random() * 2_000_000_000), true, 1024, 720, 4] }),
      signal: AbortSignal.timeout(30_000)
    });
    if (!submit.ok) {
      const body = await submit.text().catch(() => "");
      if (submit.status === 429 || /quota|exceeded/i.test(body)) huggingFaceSpaceDisabled = true;
      console.log(`[demo-images] hf space submit skipped (${submit.status}): ${body.replace(/\s+/g, " ").slice(0, 120)}`);
      return null;
    }
    const { event_id: eventId } = (await submit.json()) as { event_id?: string };
    if (!eventId) return null;
    const stream = await fetch(`${base}/${encodeURIComponent(eventId)}`, {
      headers: { ...authHeaders, accept: "text/event-stream" },
      signal: AbortSignal.timeout(120_000)
    });
    const text = await stream.text();
    const complete = text.match(/event:\s*complete\s*\ndata:\s*(\[[^\n]*\])/);
    if (!complete) {
      if (/quota|exceeded|rate limit|too many/i.test(text)) huggingFaceSpaceDisabled = true;
      console.log(`[demo-images] hf space no image: ${text.replace(/\s+/g, " ").slice(0, 140)}`);
      return null;
    }
    const data = JSON.parse(complete[1]!) as Array<{ url?: string } | null>;
    const imageUrl = data[0]?.url;
    if (!imageUrl) return null;
    return await downloadImage(imageUrl, 45_000);
  } catch (error) {
    console.log(`[demo-images] hf space error: ${error instanceof Error ? error.message : error}`);
    return null;
  }
}

// Free no-key Pollinations classic endpoint: ONE image per 45 seconds per IP.
// When rate-limited it answers 402 with a Retry-After header; we wait for that
// slot and retry, so a few images finish in about 1-2 minutes.
async function generatePollinationsImage(prompt: string): Promise<{ buffer: Buffer; mime: string } | null> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const url =
      `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt.slice(0, 500))}` +
      `?width=1024&height=720&nologo=true&seed=${Math.floor(Math.random() * 1_000_000)}`;
    try {
      const res = await fetch(url, {
        headers: {
          "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
          accept: "image/jpeg,image/png,image/webp,image/*;q=0.5,*/*;q=0.2"
        },
        signal: AbortSignal.timeout(75_000),
        redirect: "follow"
      });
      if (!res.ok) {
        const retryAfter = Number(res.headers.get("retry-after") || 0);
        const wait = Math.min(50, Math.max(5, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 20));
        console.log(`[demo-images] pollinations ${res.status}, waiting ${wait}s for the free image slot`);
        await sleep(wait * 1000);
        continue;
      }
      const mime = (res.headers.get("content-type") || "").split(";")[0]!.trim().toLowerCase();
      if (!ALLOWED_MIME.has(mime)) return null;
      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length < 6_000 || buffer.length > MAX_IMAGE_BYTES) return null;
      return { buffer, mime };
    } catch (error) {
      console.log(`[demo-images] pollinations error: ${error instanceof Error ? error.message : error}`);
      if (attempt < 2) await sleep(5000);
    }
  }
  return null;
}

// Generates preview images with AI when the research found too few real photos.
// Tries Gemini first (when GEMINI_API_KEY is set and the image model is usable),
// then the free Hugging Face ZeroGPU Space (HF_TOKEN gives the account's daily
// quota), then Hugging Face Inference Providers (when HF_TOKEN has credits),
// then the free no-key Pollinations image service. Requests run one by one
// because Pollinations allows one image per 45 seconds.
export async function generateAiImages(
  input: { category?: string; city?: string; country?: string },
  limit: number
): Promise<DemoImage[]> {
  const mode = (process.env.DEMO_AI_IMAGES ?? "on").trim().toLowerCase();
  if (["off", "0", "false", "no"].includes(mode)) return [];
  const prompts = buildImagePrompts(input, Math.max(0, limit));
  if (!prompts.length) return [];
  const label = (input.category || "business").trim() || "business";
  const place = citySearchName(input.city || "");
  const images: DemoImage[] = [];
  for (let index = 0; index < prompts.length; index += 1) {
    const prompt = prompts[index]!;
    const file =
      (await generateGeminiImage(prompt)) ||
      (await generateHuggingFaceSpaceImage(prompt)) ||
      (await generateHuggingFaceImage(prompt)) ||
      (await generatePollinationsImage(prompt));
    if (!file) continue;
    images.push({
      dataUri: `data:${file.mime};base64,${file.buffer.toString("base64")}`,
      alt: `${label} preview ${index + 1}${place ? ` — ${place}` : ""}`,
      credit: "AI-generated preview visual",
      sourceUrl: "ai:generated",
      source: "ai"
    });
  }
  return images;
}

// Collects fresh photos for the lead demo: the lead's own website photos first,
// then free Wikimedia Commons photos for the lead's city + category, then
// AI-generated preview images when real photos are still missing.
export async function collectDemoImages(
  brief: LeadResearchBrief,
  enquiryName: string,
  options: DemoImageOptions & { category?: string } = {}
): Promise<DemoImage[]> {
  if (!imagesEnabled()) {
    console.log("[demo-images] disabled (LEAD_RESEARCH_IMAGES=off)");
    return [];
  }
  const maxImages = Math.min(6, Math.max(1, options.maxImages ?? 4));
  const maxTotalBytes = options.maxTotalBytes ?? MAX_TOTAL_BYTES;
  const images: DemoImage[] = [];
  const seenUrls = new Set<string>();

  const websiteImages = await collectWebsiteImages(brief, enquiryName, Math.min(3, maxImages));
  for (const image of websiteImages) {
    if (images.length >= maxImages) break;
    seenUrls.add(image.sourceUrl);
    images.push(image);
  }

    if (images.length < maxImages) {
    const place = [brief.city, brief.country !== "Unknown" ? brief.country : ""].filter(Boolean).join(" ");
    const category = (options.category || brief.category || "").trim();
    const placeText = citySearchName(brief.city || "") || (brief.country !== "Unknown" ? brief.country : "");
    const query = [placeText, category].filter(Boolean).join(" ").trim();
    if (query) {
      const commons = await collectCommonsImages(query, maxImages - images.length);
      for (const image of commons) {
        if (images.length >= maxImages) break;
        if (seenUrls.has(image.sourceUrl)) continue;
        seenUrls.add(image.sourceUrl);
        images.push(image);
      }
      if (place) console.log(`[demo-images] commons query="${query}" (${place})`);
    }
  }

  // Still not enough real photos: generate preview images with AI from the
  // lead's category + city, so the demo never looks empty.
  if (images.length < maxImages) {
    const aiWant = Math.min(3, maxImages - images.length);
    const aiImages = await generateAiImages(
      { category: options.category || brief.category, city: brief.city, country: brief.country },
      aiWant
    );
    for (const image of aiImages) {
      if (images.length >= maxImages) break;
      images.push(image);
    }
    if (aiImages.length) console.log(`[demo-images] ${aiImages.length} AI preview image(s) generated for "${enquiryName}"`);
  }

  // Keep the embedded HTML within a sensible size.
  const kept: DemoImage[] = [];
  let total = 0;
  for (const image of images) {
    const rawBytes = Math.floor((image.dataUri.length - image.dataUri.indexOf(",") - 1) * 0.75);
    if (total + rawBytes > maxTotalBytes) continue;
    total += rawBytes;
    kept.push(image);
  }
  console.log(
    `[demo-images] ${enquiryName}: ${kept.length} image(s) collected ` +
    `(website=${kept.filter((i) => i.source === "website").length}, commons=${kept.filter((i) => i.source === "wikimedia").length}, ` +
    `ai=${kept.filter((i) => i.source === "ai").length}, ` +
    `${Math.round(kept.reduce((sum, i) => sum + i.dataUri.length, 0) / 1024)} KB embedded)`
  );
  return kept;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// Adds a photo gallery section with the collected images before the footer of a
// demo page. Inline styles only, so it works with every template.
export function injectDemoImages(html: string, images: DemoImage[], title = "Photo gallery"): string {
  if (!images.length) return html;
  const hasAi = images.some((image) => image.source === "ai");
  const hasSample = hasAi || images.some((image) => image.source === "wikimedia");
  const figures = images
    .map((image, index) =>
      `<figure class="aslam-shot${index === 0 && images.length > 1 ? " aslam-shot-lead" : ""}" style="margin:0;min-width:0;position:relative">` +
      `<img src="${image.dataUri}" alt="${escapeHtml(image.alt)}" loading="lazy" style="width:100%;height:${index === 0 && images.length > 1 ? "320px" : "250px"};object-fit:cover;border-radius:20px;display:block;box-shadow:0 18px 40px rgba(0,0,0,.18);transition:transform .6s cubic-bezier(.2,.7,.2,1)" />` +
      (image.source === "ai"
        ? `<span style="position:absolute;bottom:34px;inset-inline-end:12px;background:rgba(0,0,0,.62);color:#fff;font:600 10px/1 system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase;padding:6px 10px;border-radius:999px;backdrop-filter:blur(4px)">AI preview</span>`
        : "") +
      `<figcaption style="font-size:11px;line-height:1.45;opacity:.72;margin-top:8px">${escapeHtml(image.alt)} · ${escapeHtml(image.credit)}</figcaption>` +
      `</figure>`
    )
    .join("");
  const style =
    `<style>` +
    `#aslam-photo-gallery figure{overflow:hidden;border-radius:20px}` +
    `#aslam-photo-gallery figure:hover img{transform:scale(1.045)}` +
    `#aslam-photo-gallery .aslam-shot-lead{grid-column:span 2}` +
    `@media(max-width:640px){#aslam-photo-gallery .aslam-shot-lead{grid-column:auto}}` +
    `@media(prefers-reduced-motion:reduce){#aslam-photo-gallery figure img{transition:none}}` +
    `</style>`;
  const section =
    `<section id="aslam-photo-gallery" style="padding:64px 20px;border-top:1px solid rgba(128,128,128,.22)">` +
    style +
    `<div style="max-width:1120px;margin:0 auto">` +
    `<h2 style="font:700 clamp(24px,3.2vw,36px)/1.2 Georgia,'Times New Roman',serif;margin:0 0 8px">${escapeHtml(title)}</h2>` +
    (hasSample
      ? `<p style="font-size:13px;opacity:.7;margin:0 0 22px">Sample preview visuals for this demo. The final website uses your own photos${hasAi ? " (some images are AI-generated preview visuals)" : ""}.</p>`
      : `<p style="font-size:13px;opacity:.7;margin:0 0 22px">Photos collected from your website.</p>`) +
    `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:18px">${figures}</div>` +
    `</div></section>`;
  const lower = html.toLowerCase();
  const footerIdx = lower.lastIndexOf("<footer");
  if (footerIdx !== -1) return html.slice(0, footerIdx) + section + "\n" + html.slice(footerIdx);
  const bodyEnd = lower.lastIndexOf("</body>");
  if (bodyEnd !== -1) return html.slice(0, bodyEnd) + section + "\n" + html.slice(bodyEnd);
  return html + section;
}
