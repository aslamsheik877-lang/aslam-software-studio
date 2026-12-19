import assert from "node:assert/strict";
import { test } from "node:test";
import type { DatabaseClient } from "@aslam-studio/database";
import { parseBingHtml, parseSearxngHtml, stripTags } from "../src/web-search.js";
import { analyzeCompetitorHtml, buildCompetitorQuery, researchCompetitors } from "../src/competitor-research.js";
import { extractWebsiteImageUrls, injectDemoImages, type DemoImage } from "../src/demo-images.js";
import { detectCategory, detectCity } from "../src/lead-research.js";
import { isBespokeDemoUsable } from "../src/demo.js";

const searxHtml = `<div id="links" class="results">
<article class="result results_links web-result">
<h3 class="result__title"><a rel="nofollow" class="result__a result-link" href="https://www.tripadvisor.com/Hotels-g1-Riyadh.html">The 10 best hotels in Riyadh</a></h3>
<a class="result__url url_header" href="https://www.tripadvisor.com/Hotels-g1-Riyadh.html">tripadvisor.com</a>
<p class="result__snippet content">Top hotels in Riyadh with rooms, booking and reviews.</p>
</article>
<article class="result results_links web-result">
<h3 class="result__title"><a class="result__a" href="https://example-hotel.sa/">Example Hotel &amp; Spa</a></h3>
<p class="result__snippet content">Book rooms from SAR 450 per night.</p>
</article>
</div>`;

function bingLink(target: string): string {
  const token = Buffer.from(target, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `https://www.bing.com/ck/a?!&amp;&amp;p=abc&amp;u=a1${token}&amp;ntb=1`;
}

const bingHtml = `<ol><li class="b_algo" data-id iid=SERP.1><h2><a href="${bingLink("https://www.booking.com/hotels/riyadh")}">Booking.com Riyadh hotels</a></h2><div class="b_caption"><p class="b_lineclamp2">Great hotels in Riyadh. Book now.</p></div></li>
<li class="b_algo"><h2><a href="https://example-direct.sa/rooms">Direct hotel site</a></h2><p>Rooms and suites.</p></li></ol>`;

const competitorHtml = `<!doctype html><html><head><title>Riyadh Grand Hotel</title></head><body>
<h1>Welcome to Riyadh Grand Hotel</h1>
<h2>Rooms &amp; Suites</h2><h2>Book Now — Rooms from SAR 450 per night</h2>
<h3>Photo Gallery</h3><h3>Guest Reviews</h3><h3>Frequently Asked Questions</h3>
<p>Contact us, find us on the map. Our restaurant, pool, spa and gym are open daily. Offers and packages available.</p>
</body></html>`;

const tinyJpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(7000, 7)]);

test("searxng results are parsed with title, url and snippet", () => {
  const results = parseSearxngHtml(searxHtml, "searxng.world");
  assert.equal(results.length, 2);
  assert.equal(results[0]?.url, "https://www.tripadvisor.com/Hotels-g1-Riyadh.html");
  assert.match(results[0]?.title || "", /best hotels in Riyadh/);
  assert.match(results[0]?.snippet || "", /booking and reviews/);
  assert.equal(results[1]?.title, "Example Hotel & Spa");
});

test("bing results decode the redirect link to the real URL", () => {
  const results = parseBingHtml(bingHtml);
  assert.equal(results.length, 2);
  assert.equal(results[0]?.url, "https://www.booking.com/hotels/riyadh");
  assert.equal(results[1]?.url, "https://example-direct.sa/rooms");
  assert.match(results[0]?.snippet || "", /Book now/);
});

test("competitor page analysis finds sections, price hints and market patterns", () => {
  const analysis = analyzeCompetitorHtml(competitorHtml);
  assert.equal(analysis.title, "Riyadh Grand Hotel");
  assert.ok(analysis.headings.includes("Rooms & Suites"));
  assert.ok(analysis.highlights.some((h) => /SAR 450/.test(h)));
  assert.ok(analysis.patterns.includes("Online booking"));
  assert.ok(analysis.patterns.includes("Photo gallery"));
  assert.ok(analysis.patterns.includes("Reviews / testimonials"));
  assert.ok(analysis.patterns.includes("FAQ"));
});

test("lead location and category are read from the Maps hunt requirements", () => {
  const requirements = 'Local Hotel business "Crowne Plaza Riyadh Palace" found via Maps hunt near Riyadh, Riyadh Province, Saudi Arabia.\nOpportunity: build a website.';
  assert.equal(detectCity(requirements, "Saudi Arabia"), "Riyadh");
  assert.equal(detectCategory(requirements, "Website"), "hotel");
  assert.equal(buildCompetitorQuery({ id: "1", name: "Crowne Plaza", companyName: null, projectType: "Website", requirements }, { city: "Riyadh", country: "Saudi Arabia", category: "hotel" }), "best hotel in Riyadh");
});

test("website image extraction resolves URLs and skips icons and svg", () => {
  const html = `<meta property="og:image" content="/img/hero.jpg" />
    <img src="images/logo.png" /><img data-src="https://cdn.site.sa/rooms/suite-1.webp" src="data:image/gif;base64,AAA" />
    <img src="icons/sprite.svg" /><img srcset="/photos/lobby.jpg 1x, /photos/lobby@2x.jpg 2x" />`;
  const urls = extractWebsiteImageUrls(html, "https://hotel.example.sa/");
  assert.deepEqual(urls, [
    "https://hotel.example.sa/img/hero.jpg",
    "https://cdn.site.sa/rooms/suite-1.webp",
    "https://hotel.example.sa/photos/lobby.jpg"
  ]);
});

test("collected images become a gallery section before the page footer", () => {
  const image: DemoImage = {
    dataUri: "data:image/jpeg;base64,AAAA",
    alt: "Lobby",
    credit: "Photo from Example website",
    sourceUrl: "https://example.sa/lobby.jpg",
    source: "website"
  };
  const html = "<html><body><header>Hi</header><footer>End</footer></body></html>";
  const out = injectDemoImages(html, [image], "Photo gallery — Example");
  assert.ok(out.indexOf('id="aslam-photo-gallery"') > out.indexOf("<header>"));
  assert.ok(out.indexOf('id="aslam-photo-gallery"') < out.indexOf("<footer>"));
  assert.equal(injectDemoImages(html, []), html);
});

test("bespoke AI demo quality gate accepts a full branded page and rejects weak ones", () => {
  const lead = { name: "Crowne Plaza Riyadh Palace", companyName: "Crowne Plaza Riyadh Palace" };
  const pad = `<p>${"Real local content about Riyadh and the hotel. ".repeat(120)}</p>`;
  const good =
    `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>@keyframes fadeUp{from{opacity:0}to{opacity:1}} body{color:#111}</style></head><body>` +
    `<h1>Crowne Plaza Riyadh Palace</h1>` +
    `<section><h2>Rooms</h2>${pad}</section><section><h2>Dining</h2>${pad}</section>` +
    `<section><h2>Offers</h2>${pad}</section><section><h2>Gallery</h2>${pad}</section>` +
    `<section><h2>Contact</h2>${pad}</section><section><h2>FAQ</h2>${pad}</section>` +
    `<script>new IntersectionObserver(function(){});</script>` +
    `<footer>Demo preview by ASLAM Software Studio</footer></body></html>`;
  assert.ok(good.length >= 20_000);
  assert.equal(isBespokeDemoUsable(good, lead), true);
  // Too small
  assert.equal(isBespokeDemoUsable(good.slice(0, 8000), lead), false);
  // Wrong brand
  assert.equal(isBespokeDemoUsable(good.replace(/Crowne Plaza Riyadh Palace/g, "Wanderly Travels"), lead), false);
  // Depends on an external script (blocked by the demo security policy)
  assert.equal(isBespokeDemoUsable(good.replace("</body>", `<script src="https://cdn.example.com/a.js"></script></body>`), lead), false);
  // Lorem ipsum placeholder text
  assert.equal(isBespokeDemoUsable(good.replace("Real local content", "Lorem ipsum dolor"), lead), false);
  // No motion (no keyframes / no scroll reveal) fails the premium look bar
  assert.equal(isBespokeDemoUsable(good.replace("@keyframes fadeUp", "@media all"), lead), false);
  assert.equal(isBespokeDemoUsable(good.replace(/IntersectionObserver/g, "Observer"), lead), false);
});

test("researchCompetitors searches the market, saves a brief and appends a requirements block", async (t) => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; method: string }> = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, method: init?.method || "GET" });
    if (url.includes("searxng.world/search")) {
      return new Response(searxHtml, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    }
    if (url.includes("tripadvisor.com")) {
      return new Response(competitorHtml, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    }
    if (url.includes("example-hotel.sa")) {
      return new Response("<html><body><h1>Example Hotel</h1><p>Rooms, booking, gallery, reviews and offers. Prices from SAR 500.</p></body></html>", {
        status: 200, headers: { "content-type": "text/html; charset=utf-8" }
      });
    }
    return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  const audits: Array<Record<string, unknown>> = [];
  const updates: Array<Record<string, unknown>> = [];
  const database = {
    auditEvent: { create: async ({ data }: { data: Record<string, unknown> }) => { audits.push(data); return {}; } },
    customerEnquiry: {
      findUnique: async () => ({ requirements: 'Local Hotel business "Crowne Plaza" near Riyadh, Saudi Arabia.\nWebsite: https://crowne.example.sa/' }),
      update: async ({ data }: { data: Record<string, unknown> }) => { updates.push(data); return {}; }
    }
  } as unknown as DatabaseClient;

  const brief = await researchCompetitors(
    database,
    {
      id: "00000000-0000-4000-8000-000000000123",
      name: "Crowne Plaza Riyadh Palace",
      companyName: "Crowne Plaza Riyadh Palace",
      projectType: "Website",
      requirements: 'Local Hotel business "Crowne Plaza" near Riyadh, Saudi Arabia.\nWebsite: https://crowne.example.sa/'
    },
    { city: "Riyadh", country: "Saudi Arabia", category: "hotel", website: "https://crowne.example.sa/" }
  );

  assert.equal(brief.query, "best hotel in Riyadh");
  assert.equal(brief.competitors.length, 2);
  assert.ok(brief.competitors.every((c) => c.fetched));
  assert.ok(brief.patterns.includes("Online booking"));
  assert.ok(audits.some((a) => a.action === "lead.competitor_research"));
  const requirements = String(updates[0]?.requirements || "");
  assert.match(requirements, /--- Competitor research \(auto-collected before demo\) ---/);
  assert.match(requirements, /Market search: "best hotel in Riyadh"/);
  assert.match(requirements, /tripadvisor\.com/);
  assert.ok(calls.some((c) => c.url.includes("tripadvisor.com")));
  assert.equal(stripTags("<b>Hi</b> &amp; bye"), "Hi & bye");
});
