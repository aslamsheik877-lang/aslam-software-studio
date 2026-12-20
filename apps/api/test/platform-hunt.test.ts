import test from "node:test";
import assert from "node:assert/strict";
import type { DatabaseClient } from "@aslam-studio/database";
import {
  buildPlatformOutreach,
  huntPlatformLeads,
  parseFreelancerProjects,
  parsePeoplePerHourHtml,
  scorePlatformProject,
  type PlatformProject
} from "../src/platform-hunt.js";

const NOW = new Date("2026-12-20T00:00:00Z");
const RECENT = Math.floor(Date.parse("2026-12-19T00:00:00Z") / 1000);

const freelancerPayload = {
  result: {
    projects: [
      {
        id: 101,
        title: "Landing page for my bakery",
        description: "Simple one page website with menu, prices and WhatsApp button. No online payment.",
        status: "active",
        type: "fixed",
        seo_url: "landing-page/Landing-page-for-my-bakery-101",
        currency: { code: "USD" },
        budget: { minimum: 150, maximum: 300 },
        bid_stats: { bid_count: 2 },
        submitdate: RECENT,
        time_updated: RECENT
      },
      {
        id: 102,
        title: "Payment gateway integration on Shopify store",
        description: "Need stripe and checkout on my store.",
        status: "active",
        type: "fixed",
        seo_url: "shopify/Payment-gateway-102",
        currency: { code: "USD" },
        budget: { minimum: 50, maximum: 100 },
        time_updated: RECENT
      },
      {
        id: 103,
        title: "Old business website",
        description: "Old closed project.",
        status: "closed",
        type: "fixed",
        seo_url: "web/Old-business-website-103",
        currency: { code: "USD" },
        budget: { minimum: 100, maximum: 200 },
        time_updated: RECENT
      }
    ]
  }
};

const pphHtml = `<script>window.__DATA__={"4534860":{"attributes":{
"proj_id":4534860,"title":"Business website for my salon","budget_bracket":3,"currency":"GBP","proj_status":3,
"proj_desc":"Simple website with price list, gallery and booking form. WhatsApp button preferred.",
"budget":275,"url":"https:\\u002F\\u002Fwww.peopleperhour.com\\u002Ffreelance-jobs\\u002Ftechnology-programming\\u002Fwebsite-development\\u002Fsalon-site-4534860",
"posted_dt":"2026-12-19 20:00:00","client":{"public_name":"Fayza N."}
}}}</script>`;

function project(overrides: Partial<PlatformProject> = {}): PlatformProject {
  return {
    platform: "FREELANCER",
    id: "1",
    title: "Landing page for my bakery",
    description: "Simple one page website with menu and WhatsApp button.",
    url: "https://www.freelancer.com/projects/landing-page/test-1.html",
    budget: "USD 150 - 300 (fixed)",
    postedAt: "2026-12-19T00:00:00.000Z",
    clientName: null,
    bidCount: 2,
    currency: "USD",
    budgetMin: 150,
    budgetMax: 300,
    budgetType: "fixed",
    ...overrides
  };
}

test("parseFreelancerProjects: keeps active projects, drops closed, builds url and budget", () => {
  const parsed = parseFreelancerProjects(freelancerPayload);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0]?.id, "101");
  assert.equal(parsed[0]?.title, "Landing page for my bakery");
  assert.equal(parsed[0]?.url, "https://www.freelancer.com/projects/landing-page/Landing-page-for-my-bakery-101.html");
  assert.equal(parsed[0]?.budget, "USD 150 - 300 (fixed)");
  assert.equal(parsed[0]?.bidCount, 2);
  assert.equal(parsed[0]?.currency, "USD");
  assert.equal(parsed[0]?.budgetMin, 150);
  assert.equal(parsed[0]?.budgetMax, 300);
  assert.equal(parsed[0]?.budgetType, "fixed");
  assert.equal(parsed[0]?.postedAt, "2026-12-19T00:00:00.000Z");
  assert.ok(!parsed.some((p) => p.id === "103"));
});

test("parsePeoplePerHourHtml: reads embedded project json, escaped url and posted date", () => {
  const parsed = parsePeoplePerHourHtml(pphHtml);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0]?.platform, "PEOPLEPERHOUR");
  assert.equal(parsed[0]?.id, "4534860");
  assert.equal(parsed[0]?.title, "Business website for my salon");
  assert.equal(parsed[0]?.budget, "GBP 275");
  assert.equal(parsed[0]?.clientName, "Fayza N.");
  assert.equal(
    parsed[0]?.url,
    "https://www.peopleperhour.com/freelance-jobs/technology-programming/website-development/salon-site-4534860"
  );
  assert.match(parsed[0]?.description || "", /booking form/);
  assert.equal(parsed[0]?.postedAt, "2026-12-19T20:00:00.000Z");
});

test("scorePlatformProject: keeps an easy landing page, pick simple features", () => {
  const scored = scorePlatformProject(project(), NOW, 24, 20);
  assert.equal(scored.keep, true);
  assert.ok(scored.score >= 40);
  assert.ok(scored.reasons.some((r) => r.includes("landing page")));
  assert.ok(scored.features.includes("WhatsApp button"));
});

test("scorePlatformProject: skips projects that need paid tools or a paid platform", () => {
  assert.equal(scorePlatformProject(project({ title: "Payment gateway for my website" }), NOW).keep, false);
  assert.equal(scorePlatformProject(project({ title: "WordPress website redesign" }), NOW).keep, false);
  assert.equal(scorePlatformProject(project({ title: "Shopify store website" }), NOW).keep, false);
  assert.equal(
    scorePlatformProject(project({ title: "Simple website", description: "Need hosting and Stripe checkout." }), NOW).keep,
    false
  );
  assert.equal(scorePlatformProject(project({ title: "SEO expert for website ranking" }), NOW).keep, false);
  assert.equal(scorePlatformProject(project({ title: "Mobile app for my shop" }), NOW).keep, false);
  assert.equal(scorePlatformProject(project({ title: "GoHighLevel landing page and CRM integration" }), NOW).keep, false);
  assert.equal(scorePlatformProject(project({ title: "AI Website and Business Automation" }), NOW).keep, false);
  assert.equal(scorePlatformProject(project({ title: "Upload my website to the domain name" }), NOW).keep, false);
});

test("scorePlatformProject: skips projects older than the max age", () => {
  const old = project({ postedAt: "2026-11-20T00:00:00.000Z" });
  assert.equal(scorePlatformProject(old, NOW, 24).keep, false);
  assert.equal(scorePlatformProject(old, NOW, 45 * 24).keep, true);
});

test("scorePlatformProject: skips projects with too many bids, keeps quiet fresh ones", () => {
  const busy = project({ bidCount: 25 });
  const skipped = scorePlatformProject(busy, NOW, 24, 20);
  assert.equal(skipped.keep, false);
  assert.match(skipped.skipReason || "", /too many bids/);
  assert.equal(scorePlatformProject(project({ bidCount: 19 }), NOW, 24, 20).keep, true);
  assert.equal(scorePlatformProject(project({ bidCount: 0 }), NOW, 24, 20).keep, true);
  // Fresh low-bid project scores higher than an older, busier one.
  const fresh = scorePlatformProject(project({ bidCount: 1, postedAt: "2026-12-19T23:30:00.000Z" }), NOW, 24, 20);
  const older = scorePlatformProject(project({ bidCount: 15, postedAt: "2026-12-19T01:00:00.000Z" }), NOW, 24, 20);
  assert.ok(fresh.score > older.score);
});

test("buildPlatformOutreach: checklist-first message, free account, no paid bids", () => {
  const outreach = buildPlatformOutreach({
    platform: "FREELANCER",
    title: "Landing page for my bakery",
    url: "https://www.freelancer.com/projects/landing-page/test-1.html",
    budget: "USD 150 - 300 (fixed)",
    checklistUrl: "https://example.test/checklist/abc",
    sampleDemoUrl: "https://example.test/demos/cafe"
  });
  assert.match(outreach.message, /checklist/);
  assert.match(outreach.message, /https:\/\/example\.test\/checklist\/abc/);
  assert.match(outreach.message, /https:\/\/example\.test\/demos\/cafe/);
  assert.ok(outreach.message.split("\n").length <= 5);
  assert.match(outreach.channel, /free account/);
  assert.match(outreach.planText, /CHECKLIST FIRST/);
  assert.match(outreach.planText, /Freelancer\.com/);
  assert.match(outreach.planText, /auto-bid|bid/i);
});

test("huntPlatformLeads: creates one lead with checklist link and platform outreach note", async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("freelancer.com/api")) {
      return new Response(JSON.stringify(freelancerPayload), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
    if (url.includes("peopleperhour.com")) {
      return new Response(pphHtml, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    }
    return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  const savedToken = process.env.FREELANCER_ACCESS_TOKEN;
  delete process.env.FREELANCER_ACCESS_TOKEN;
  t.after(() => { if (savedToken !== undefined) process.env.FREELANCER_ACCESS_TOKEN = savedToken; });

  const createdEnquiries: Array<Record<string, unknown>> = [];
  const messages: Array<Record<string, unknown>> = [];
  const audits: Array<Record<string, unknown>> = [];
  const checklists: Array<Record<string, unknown>> = [];
  const tx = {
    customerEnquiry: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        createdEnquiries.push(data);
        return { id: "00000000-0000-4000-8000-000000000201" };
      }
    },
    auditEvent: { create: async ({ data }: { data: Record<string, unknown> }) => { audits.push(data); return {}; } },
    outboxEvent: { create: async () => ({}) }
  };
  const database = {
    $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
    customerEnquiry: {
      findFirst: async () => null,
      update: async () => ({})
    },
    clientChecklist: {
      findUnique: async () => null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        checklists.push(data);
        return { id: "chk-1", token: "token-abc", status: "PENDING" };
      }
    },
    user: { findFirst: async () => ({ id: "owner-1" }) },
    customerEnquiryMessage: {
      create: async ({ data }: { data: Record<string, unknown> }) => { messages.push(data); return {}; }
    },
    auditEvent: { create: async ({ data }: { data: Record<string, unknown> }) => { audits.push(data); return {}; } }
  } as unknown as DatabaseClient;

  const result = await huntPlatformLeads(database, { maxLeads: 1, now: NOW });
  assert.equal(result.found, 3);
  assert.equal(result.created.length, 1);
  assert.equal(result.created[0]?.platform, "PEOPLEPERHOUR");
  assert.equal(result.created[0]?.name, "Business website for my salon");
  assert.match(result.created[0]?.checklistUrl || "", /\/checklist\/token-abc$/);
  assert.equal(createdEnquiries.length, 1);
  assert.equal(createdEnquiries[0]?.source, "PLATFORM:PEOPLEPERHOUR:4534860");
  assert.equal(checklists.length, 1);
  assert.equal(messages.length, 1);
  assert.match(String(messages[0]?.body), /ONLINE PROJECT/);
  assert.match(String(messages[0]?.body), /token-abc/);
  assert.ok(audits.some((a) => a.action === "customer_enquiry.platform_lead_imported"));
});
