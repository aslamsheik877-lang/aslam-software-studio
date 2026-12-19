import test from "node:test";
import assert from "node:assert/strict";
import { isMobilePhone, isSocialOnlyWebsite, leadFreshnessDays, scoreLeadCandidate } from "../src/maps-hunt.js";
import { pickOpenLead } from "../src/lead-hunt-auto.js";
import { followUpStage } from "../src/follow-up.js";
import { extractEmailFromText } from "../src/owner-actions.js";

test("isMobilePhone: Saudi mobile/landline, India, UAE", () => {
  assert.equal(isMobilePhone("+966 55 123 4567"), true);
  assert.equal(isMobilePhone("0551234567"), true);
  assert.equal(isMobilePhone("+966 11 405 4444"), false);
  assert.equal(isMobilePhone("+91 98765 43210"), true);
  assert.equal(isMobilePhone("+91 11 2345 6789"), false);
  assert.equal(isMobilePhone("+971 50 123 4567"), true);
});

test("scoreLeadCandidate: no website + mobile + fresh beats website + landline + old", () => {
  const now = new Date("2026-12-19T00:00:00Z");
  const hot = scoreLeadCandidate({
    website: "",
    phone: "+966 55 123 4567",
    email: null,
    timestamp: "2026-12-01T00:00:00Z",
    now
  });
  const weak = scoreLeadCandidate({
    website: "https://example-hotel.com",
    phone: "+966 11 405 4444",
    email: null,
    timestamp: "2021-01-01T00:00:00Z",
    now
  });
  assert.ok(hot.score > weak.score, `${hot.score} should be > ${weak.score}`);
  assert.ok(hot.reasons.some((r) => r.includes("no website")));
  assert.ok(hot.reasons.some((r) => r.includes("recently updated")));

  const social = scoreLeadCandidate({ website: "https://facebook.com/xyz", email: "a@b.com", now });
  assert.ok(social.reasons.some((r) => r.includes("social page")));
  assert.ok(social.score > weak.score);
});

test("leadFreshnessDays and social website detection", () => {
  const now = new Date("2026-12-19T00:00:00Z");
  assert.equal(leadFreshnessDays("2026-12-09T00:00:00Z", now), 10);
  assert.equal(leadFreshnessDays(null, now), null);
  assert.equal(leadFreshnessDays("not-a-date", now), null);
  assert.equal(isSocialOnlyWebsite("https://www.instagram.com/salon"), true);
  assert.equal(isSocialOnlyWebsite("https://salon-riyadh.com"), false);
  assert.equal(isSocialOnlyWebsite(""), false);
});

test("pickOpenLead: a lead whose demo was already sent does not block the next hunt", () => {
  const open = [
    { id: "lead-crowne", name: "Crowne Plaza" },
    { id: "lead-older", name: "Older Lead" }
  ];
  assert.equal(pickOpenLead(open, new Set<string>())?.id, "lead-crowne");
  assert.equal(pickOpenLead(open, new Set(["lead-crowne"]))?.id, "lead-older");
  assert.equal(pickOpenLead(open, new Set(["lead-crowne", "lead-older"])), null);
});

test("followUpStage: reminders are due after the first and second delay only", () => {
  const hours = [48, 120];
  const sentAt = new Date("2026-12-19T00:00:00Z");
  assert.equal(followUpStage(sentAt, 0, new Date("2026-12-20T12:00:00Z"), hours), null);
  assert.equal(followUpStage(sentAt, 0, new Date("2026-12-21T01:00:00Z"), hours), 1);
  assert.equal(followUpStage(sentAt, 1, new Date("2026-12-22T00:00:00Z"), hours), null);
  assert.equal(followUpStage(sentAt, 1, new Date("2026-12-24T01:00:00Z"), hours), 2);
  assert.equal(followUpStage(sentAt, 2, new Date("2026-12-30T00:00:00Z"), hours), null);
});

test("extractEmailFromText: skips images and our own domains, picks the real email", () => {
  const text =
    "Website: https://hotel.example.com | <img src=\"logo@2x.png\"> " +
    "Email: reservations@crowneplaza-riyadh.com | sentry@aslam-software.in valid@example.com";
  assert.equal(extractEmailFromText(text), "reservations@crowneplaza-riyadh.com");
  assert.equal(extractEmailFromText("no email here, only logo@2x.png"), null);
});
