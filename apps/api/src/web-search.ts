// apps/api/src/web-search.ts
// Free web search used by the automatic lead research step (no API key, no billing).
// Tries public SearXNG instances first, then Bing HTML. Every provider returns the
// same simple result shape, so one blocked or busy provider just falls through to
// the next one. If every provider fails, the caller continues without research.

export interface WebSearchResult {
  url: string;
  title: string;
  snippet: string;
  engine: string;
}

export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const DEFAULT_SEARX_INSTANCES = [
  "https://searxng.world",
  "https://searx.be",
  "https://search.inetol.net",
  "https://priv.au",
  "https://opnxng.com",
  "https://searx.tiekoetter.com",
  "https://baresearch.org",
  "https://search.rhscz.eu"
];

function searxInstances(): string[] {
  const extra = (process.env.SEARX_INSTANCES || "")
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter((s) => /^https?:\/\//.test(s));
  return [...new Set([...extra, ...DEFAULT_SEARX_INSTANCES])];
}

export function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"").replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, " ")
    .replace(/&#x27;/gi, "'").replace(/&#x2F;/gi, "/")
    .replace(/&#(\d+);/g, (_m, code: string) => {
      const n = Number(code);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : " ";
    })
    .replace(/\s+/g, " ")
    .trim();
}

export function stripTags(value: string): string {
  return decodeEntities(value.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]*>/g, " "));
}

export interface FetchedPage {
  html: string;
  finalUrl: string;
  contentType: string;
}

// Plain HTTP fetch with a browser-like user agent. Used for search pages,
// competitor websites and lead websites. Returns null on any failure.
export async function fetchPage(
  url: string,
  options: { timeoutMs?: number; maxBytes?: number; accept?: string; userAgent?: string; htmlOnly?: boolean } = {}
): Promise<FetchedPage | null> {
  try {
    const res = await fetch(url, {
      headers: {
        "user-agent": options.userAgent || BROWSER_UA,
        accept: options.accept || "text/html,application/xhtml+xml",
        "accept-language": "en-US,en;q=0.9,ar;q=0.6"
      },
      signal: AbortSignal.timeout(options.timeoutMs ?? 12_000),
      redirect: "follow"
    });
    if (!res.ok) return null;
    const contentType = res.headers.get("content-type") || "";
    if (options.htmlOnly !== false && !/text\/html|application\/xhtml/i.test(contentType)) return null;
    const maxBytes = options.maxBytes ?? 400_000;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0) return null;
    return { html: buf.subarray(0, maxBytes).toString("utf8"), finalUrl: res.url || url, contentType };
  } catch {
    return null;
  }
}

// Parses one SearXNG HTML results page into search results.
export function parseSearxngHtml(html: string, engine: string): WebSearchResult[] {
  const results: WebSearchResult[] = [];
  const seen = new Set<string>();
  const blocks = html.split(/<article\b[^>]*class="[^"]*\bresult\b[^"]*"[^>]*>/i).slice(1);
  for (const block of blocks) {
    const body = block.split(/<\/article>/i)[0] || block;
    const linkMatch =
      body.match(/<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"/i) ||
      body.match(/<h3[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"/i);
    const rawUrl = linkMatch?.[1] ? decodeEntities(linkMatch[1]) : "";
    if (!/^https?:\/\//i.test(rawUrl)) continue;
    if (seen.has(rawUrl)) continue;
    seen.add(rawUrl);
    const titleMatch = body.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i);
    const snippetMatch = body.match(/<p[^>]*class="[^"]*(?:result__snippet|content)[^"]*"[^>]*>([\s\S]*?)<\/p>/i);
    results.push({
      url: rawUrl,
      title: titleMatch ? stripTags(titleMatch[1] || "").slice(0, 200) : rawUrl,
      snippet: snippetMatch ? stripTags(snippetMatch[1] || "").slice(0, 300) : "",
      engine
    });
    if (results.length >= 10) break;
  }
  return results;
}

function decodeBingUrl(raw: string): string | null {
  const direct = decodeEntities(raw);
  if (/^https?:\/\//i.test(direct) && !/bing\.com\/ck\//i.test(direct)) return direct;
  const token = direct.match(/[?&]u=a1([A-Za-z0-9_-]+)/);
  if (!token?.[1]) return null;
  try {
    const decoded = Buffer.from(token[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    return /^https?:\/\//i.test(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

// Parses a Bing HTML results page. Bing wraps result links in a base64 "u=a1..."
// redirect parameter, so each link is decoded to its real URL.
export function parseBingHtml(html: string): WebSearchResult[] {
  const results: WebSearchResult[] = [];
  const seen = new Set<string>();
  const blocks = html.split(/class="b_algo"/i).slice(1);
  for (const block of blocks) {
    const body = block.split(/<li\b[^>]*class="b_algo"/i)[0] || block;
    const linkMatch = body.match(/<h2[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"/i) || body.match(/<a[^>]*class="tilk"[^>]*href="([^"]+)"/i);
    const url = linkMatch?.[1] ? decodeBingUrl(linkMatch[1]) : null;
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const titleMatch = body.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
    const snippetMatch = body.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    results.push({
      url,
      title: titleMatch ? stripTags(titleMatch[1] || "").slice(0, 200) : url,
      snippet: snippetMatch ? stripTags(snippetMatch[1] || "").slice(0, 300) : "",
      engine: "bing"
    });
    if (results.length >= 10) break;
  }
  return results;
}

async function searchSearxng(query: string): Promise<WebSearchResult[]> {
  for (const base of searxInstances()) {
    const page = await fetchPage(`${base}/search?q=${encodeURIComponent(query)}`, { timeoutMs: 9000, maxBytes: 500_000 });
    if (!page) continue;
    if (/verifying your browser|not a bot|too many requests|captcha/i.test(page.html.slice(0, 600))) continue;
    const results = parseSearxngHtml(page.html, new URL(base).hostname);
    if (results.length) return results;
  }
  return [];
}

async function searchBing(query: string): Promise<WebSearchResult[]> {
  for (const host of ["https://www.bing.com", "https://www.bing.com"]) {
    const page = await fetchPage(`${host}/search?q=${encodeURIComponent(query)}&mkt=en-US&setlang=en&count=10`, {
      timeoutMs: 10_000,
      maxBytes: 700_000
    });
    if (!page) continue;
    const results = parseBingHtml(page.html);
    // Bing sometimes answers a blocked datacenter IP with unrelated results.
    if (results.length >= 2) return results;
  }
  return [];
}

// Searches the web for free. Returns [] when every provider is busy or blocked;
// never throws, so lead hunting continues without competitor research.
export async function searchWeb(query: string, limit = 8): Promise<WebSearchResult[]> {
  const clean = query.trim().slice(0, 160);
  if (!clean) return [];
  let results = await searchSearxng(clean);
  if (!results.length) results = await searchBing(clean);
  if (results.length) {
    console.log(`[web-search] "${clean}" -> ${results.length} result(s) via ${results[0]?.engine}`);
  } else {
    console.log(`[web-search] "${clean}" -> no results (all engines busy or blocked)`);
  }
  return results.slice(0, limit);
}
