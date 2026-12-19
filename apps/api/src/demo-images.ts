// apps/api/src/demo-images.ts
// Automatic image collection for a lead demo (zero cost, no API key).
// Sources, in order:
//  1. The lead's own website (og:image + <img> photos) — the best match for the business.
//  2. Wikimedia Commons search for "<city> <category>" — free licensed real photos.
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
  source: "website" | "wikimedia";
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

// Collects fresh photos for the lead demo: the lead's own website photos first,
// then free Wikimedia Commons photos for the lead's city + category.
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
    const placeText = brief.city || (brief.country !== "Unknown" ? brief.country : "");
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
  const figures = images
    .map((image) =>
      `<figure style="margin:0;min-width:0">` +
      `<img src="${image.dataUri}" alt="${escapeHtml(image.alt)}" loading="lazy" style="width:100%;height:240px;object-fit:cover;border-radius:18px;display:block;box-shadow:0 10px 28px rgba(0,0,0,.14)" />` +
      `<figcaption style="font-size:11px;line-height:1.45;opacity:.72;margin-top:8px">${escapeHtml(image.alt)} · ${escapeHtml(image.credit)}</figcaption>` +
      `</figure>`
    )
    .join("");
  const hasSample = images.some((image) => image.source === "wikimedia");
  const section =
    `<section id="aslam-photo-gallery" style="padding:56px 20px;border-top:1px solid rgba(128,128,128,.22)">` +
    `<div style="max-width:1120px;margin:0 auto">` +
    `<h2 style="font:700 clamp(22px,3vw,32px)/1.2 Georgia,'Times New Roman',serif;margin:0 0 8px">${escapeHtml(title)}</h2>` +
    (hasSample
      ? `<p style="font-size:13px;opacity:.7;margin:0 0 20px">Sample photos for this preview. Final website uses your own photos.</p>`
      : `<p style="font-size:13px;opacity:.7;margin:0 0 20px">Photos collected from your website.</p>`) +
    `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px">${figures}</div>` +
    `</div></section>`;
  const lower = html.toLowerCase();
  const footerIdx = lower.lastIndexOf("<footer");
  if (footerIdx !== -1) return html.slice(0, footerIdx) + section + "\n" + html.slice(footerIdx);
  const bodyEnd = lower.lastIndexOf("</body>");
  if (bodyEnd !== -1) return html.slice(0, bodyEnd) + section + "\n" + html.slice(bodyEnd);
  return html + section;
}
