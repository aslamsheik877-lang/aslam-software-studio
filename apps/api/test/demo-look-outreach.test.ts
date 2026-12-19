import test from "node:test";
import assert from "node:assert/strict";
import type { DatabaseClient } from "@aslam-studio/database";
import { buildImagePrompts, citySearchName, injectDemoImages, type DemoImage } from "../src/demo-images.js";
import { pickTemplate } from "../src/demo-templates.js";
import { buildOutreachPlan, saveOutreachPlan } from "../src/outreach-plan.js";
import { friendlySendError } from "../src/notifications.js";

test("friendlySendError: known provider errors become clear owner-facing hints", () => {
  const wa = friendlySendError(
    "whatsapp",
    'WhatsApp 400: {"error":{"message":"(#131030) Recipient phone number not in allowed list"}}'
  );
  assert.match(wa, /test number/);
  assert.match(wa, /recipient list/);
  const email = friendlySendError(
    "email",
    "Resend 403: {\"message\":\"You can only send testing emails to your own email address\"}"
  );
  assert.match(email, /domain verify/);
  assert.match(friendlySendError("email", "RESEND_API_KEY missing"), /setting missing/);
  assert.match(friendlySendError("whatsapp", "blocked by admin"), /blocked by admin/);
});

test("citySearchName: Arabic city names map to English for image search", () => {
  assert.equal(citySearchName("الرياض"), "Riyadh");
  assert.equal(citySearchName("جدة"), "Jeddah");
  assert.equal(citySearchName("Riyadh"), "Riyadh");
  assert.equal(citySearchName("  "), "");
});

test("buildImagePrompts: category + city prompts for AI preview images", () => {
  const prompts = buildImagePrompts({ category: "cafe", city: "الرياض", country: "Saudi Arabia" }, 3);
  assert.equal(prompts.length, 3);
  assert.equal(new Set(prompts).size, 3);
  for (const prompt of prompts) {
    assert.match(prompt, /Riyadh, Saudi Arabia/);
    assert.match(prompt, /No text, no logo, no watermark/);
  }
  const gym = buildImagePrompts({ category: "gym", city: "Riyadh" }, 2);
  assert.equal(gym.length, 2);
  assert.match(gym[0] || "", /gym/i);
  const generic = buildImagePrompts({ category: "", city: "" }, 1);
  assert.equal(generic.length, 1);
  assert.equal(buildImagePrompts({ category: "cafe" }, 0).length, 0);
});

test("AI preview images get an AI caption note in the demo gallery", () => {
  const image: DemoImage = {
    dataUri: "data:image/jpeg;base64,AAAA",
    alt: "cafe preview 1 — Riyadh",
    credit: "AI-generated preview visual",
    sourceUrl: "ai:generated",
    source: "ai"
  };
  const html = "<html><body><header>Hi</header><footer>End</footer></body></html>";
  const out = injectDemoImages(html, [image], "Photo gallery — Test Cafe");
  assert.match(out, /AI-generated preview visuals/);
  assert.match(out, /cafe preview 1 — Riyadh/);
  assert.ok(out.indexOf('id="aslam-photo-gallery"') < out.indexOf("<footer>"));
});

test("buildOutreachPlan: mobile + Arabic lead gets WhatsApp-first plan with English and Arabic text", () => {
  const plan = buildOutreachPlan({
    name: "مقهى التحلية",
    companyName: "مقهى التحلية",
    city: "الرياض",
    country: "Saudi Arabia",
    category: "cafe",
    language: "ar",
    rtl: true,
    phone: "+966 580 694 203",
    email: "basemb@gmail.com",
    demoUrl: "https://example.app/demo/demo-123"
  });
  assert.match(plan.channel, /WhatsApp first/);
  assert.ok(plan.whatsappLocal);
  assert.match(plan.whatsappLocal || "", /https:\/\/example\.app\/demo\/demo-123/);
  assert.match(plan.whatsappEnglish, /https:\/\/example\.app\/demo\/demo-123/);
  assert.match(plan.emailSubject, /Free demo website for/);
  assert.match(plan.callScript, /مقهى التحلية/);
  assert.match(plan.followUp, /48 hours/);
  assert.match(plan.planText, /HOW TO APPROACH THIS LEAD/);
  assert.ok(plan.planText.length <= 4900);
});

test("buildOutreachPlan: landline lead gets call-first advice, non-Arabic lead gets no Arabic text", () => {
  const plan = buildOutreachPlan({
    name: "Crowne Plaza Riyadh Palace",
    city: "Riyadh",
    country: "Saudi Arabia",
    category: "hotel",
    language: "en",
    rtl: false,
    phone: "+966 114-054-444",
    email: "rph@crowneplazariyadh.com",
    demoUrl: "https://example.app/demo/demo-456"
  });
  assert.match(plan.channel, /Call first/);
  assert.equal(plan.whatsappLocal, null);
  assert.match(plan.planText, /WhatsApp https:\/\/wa\.me\/966114054444/);
});

test("pickTemplate: Maps-hunt category wins over competitor words in the requirements", () => {
  const template = pickTemplate({
    name: "مقهى التحلية",
    companyName: "مقهى التحلية",
    projectType: "Website",
    requirements:
      'Local Cafe business "مقهى التحلية" found via Maps hunt near الرياض, Saudi Arabia.\n' +
      "Market expects these sections: Online order / delivery, Restaurant menu, Food kitchen, Photo gallery.",
    requestedFeatures: []
  });
  assert.equal(template.id, "cafe");
});

test("saveOutreachPlan: stores an internal note on the lead and logs an audit event", async () => {
  const notes: Array<Record<string, unknown>> = [];
  const audits: Array<Record<string, unknown>> = [];
  const database = {
    user: { findFirst: async () => ({ id: "owner-1" }) },
    customerEnquiryMessage: {
      create: async ({ data }: { data: Record<string, unknown> }) => { notes.push(data); return {}; }
    },
    auditEvent: {
      create: async ({ data }: { data: Record<string, unknown> }) => { audits.push(data); return {}; }
    }
  } as unknown as DatabaseClient;
  const ok = await saveOutreachPlan(database, "00000000-0000-4000-8000-000000000999", {
    name: "Test Cafe",
    city: "Riyadh",
    category: "cafe",
    phone: "+966 55 123 4567",
    demoUrl: "https://example.app/demo/demo-789"
  });
  assert.equal(ok, true);
  assert.equal(notes.length, 1);
  assert.equal(notes[0]?.visibility, "INTERNAL");
  assert.match(String(notes[0]?.body || ""), /https:\/\/example\.app\/demo\/demo-789/);
  assert.equal(audits[0]?.action, "lead.outreach_plan");
});
