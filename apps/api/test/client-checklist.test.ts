import test from "node:test";
import assert from "node:assert/strict";
import {
  buildChecklistOutreach,
  checklistRequirementBlock,
  checklistSummaryText,
  demoImagesFromChecklist,
  isChecklistStillWaiting,
  validateChecklistSubmission
} from "../src/client-checklist.js";

// Smallest valid 1x1 PNG (magic bytes + base64).
const TINY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function validBody(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    businessName: "Tahliya Cafe",
    ownerName: "Basem",
    whatsapp: "+966 580 694 203",
    about: "Speciality coffee shop in Riyadh with desserts and breakfast.",
    needs: ["whatsapp_order", "menu_prices"],
    addons: ["dashboard", "not_sure"],
    paymentGateway: "NOT_SURE",
    uploads: [],
    ...extra
  };
}

test("validateChecklistSubmission: accepts a valid checklist with features and add-ons", () => {
  const result = validateChecklistSubmission(validBody({ uploads: [{ name: "logo.png", dataUrl: TINY_PNG }] }));
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.businessName, "Tahliya Cafe");
  assert.deepEqual(result.value.addons, ["dashboard", "not_sure"]);
  assert.equal(result.value.paymentGateway, "NOT_SURE");
  assert.equal(result.value.uploads.length, 1);
  assert.equal(result.value.uploads[0]?.type, "image/png");
});

test("validateChecklistSubmission: rejects missing features, unknown add-ons and missing payment answer", () => {
  assert.equal(validateChecklistSubmission(validBody({ needs: [] })).ok, false);
  assert.equal(validateChecklistSubmission(validBody({ addons: ["free-money"] })).ok, false);
  assert.equal(validateChecklistSubmission(validBody({ paymentGateway: "" })).ok, false);
  assert.equal(validateChecklistSubmission(validBody({ whatsapp: "123" })).ok, false);
  assert.equal(validateChecklistSubmission(validBody({ about: "short" })).ok, false);
});

test("validateChecklistSubmission: upload type is checked by magic bytes, not only the mime label", () => {
  // A PNG data URL that actually contains JPEG bytes must be rejected.
  const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString("base64");
  const fake = `data:image/png;base64,${jpegBytes}`;
  const result = validateChecklistSubmission(validBody({ uploads: [{ name: "fake.png", dataUrl: fake }] }));
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.error, /does not match/i);
  // Unsupported types are rejected too.
  assert.equal(validateChecklistSubmission(validBody({ uploads: [{ name: "x.svg", dataUrl: "data:image/svg+xml;base64,AAAA" }] })).ok, false);
});

test("demoImagesFromChecklist: uses uploaded photos first and skips PDFs", () => {
  const pdf = "data:application/pdf;base64,JVBERi0xLjQK";
  const images = demoImagesFromChecklist(
    [
      { name: "menu.pdf", type: "application/pdf", dataUrl: pdf },
      { name: "shop.png", type: "image/png", dataUrl: TINY_PNG }
    ],
    "Tahliya Cafe"
  );
  assert.equal(images.length, 1);
  assert.equal(images[0]?.dataUri, TINY_PNG);
  assert.equal(images[0]?.credit, "Customer photo");
  assert.match(images[0]?.alt || "", /Tahliya Cafe/);
});

test("buildChecklistOutreach: sends the checklist link first (not a demo), with Arabic for RTL leads", () => {
  const url = "https://example.app/checklist/abc123";
  const plan = buildChecklistOutreach({
    name: "Tahliya Cafe",
    companyName: "Tahliya Cafe",
    city: "Riyadh",
    country: "Saudi Arabia",
    category: "cafe",
    language: "ar",
    rtl: true,
    phone: "+966 580 694 203",
    email: "basemb@gmail.com",
    checklistUrl: url
  });
  assert.match(plan.channel, /WhatsApp first/);
  assert.match(plan.whatsappEnglish, /ABC|checklist/i);
  assert.ok(plan.whatsappEnglish.includes(url));
  assert.ok(plan.whatsappLocal && plan.whatsappLocal.includes(url));
  assert.match(plan.planText, /CLIENT CHECKLIST FIRST/);
  assert.match(plan.planText, /NOT sent to the client automatically/);
  assert.match(plan.emailSubject, /checklist/i);
});

test("checklist blocks: requirements include business data + add-on reminder; summary for internal note", () => {
  const value = {
    businessName: "Tahliya Cafe",
    ownerName: "Basem",
    whatsapp: "+966 580 694 203",
    email: null,
    address: "Olaya, Riyadh",
    timings: "9 AM - 11 PM",
    socialLinks: null,
    about: "Speciality coffee shop in Riyadh.",
    offerings: "Spanish Latte - SAR 18",
    needs: ["whatsapp_order"],
    addons: ["dashboard"],
    paymentGateway: "YES" as const,
    languages: "Arabic + English",
    domainHosting: null,
    budget: null,
    timeline: null,
    notes: null,
    uploads: [{ name: "shop.png", type: "image/png", size: 100, dataUrl: TINY_PNG }]
  };
  const block = checklistRequirementBlock(value);
  assert.match(block, /Client checklist \(filled by customer\)/);
  assert.match(block, /Tahliya Cafe/);
  assert.match(block, /Spanish Latte/);
  assert.match(block, /Owner dashboard \(login\)/);
  assert.match(block, /Online payment: YES/);
  assert.match(block, /Order\/booking flow|order\/booking/i);
  const summary = checklistSummaryText(value);
  assert.match(summary, /real interest/i);
  assert.match(summary, /Uploads \(1\): shop\.png/);
});

test("isChecklistStillWaiting: pending checklist blocks the hunt only inside the wait window", () => {
  const now = new Date("2026-12-19T12:00:00Z");
  assert.equal(isChecklistStillWaiting("2026-12-18T12:00:00Z", now, 48), true);
  assert.equal(isChecklistStillWaiting("2026-12-16T12:00:00Z", now, 48), false);
  assert.equal(isChecklistStillWaiting("not-a-date", now, 48), false);
});
