import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EMAIL_SEND_REQUESTED,
  WHATSAPP_SEND_REQUESTED,
  createResendEmailSender,
  createWhatsAppSender,
  processPendingNotificationEvents,
  renderEmail,
  type NotificationOutboxStore,
  type PendingNotificationEvent
} from "../src/index.js";

class FakeStore implements NotificationOutboxStore {
  events: PendingNotificationEvent[];
  published: string[] = [];
  failed: Array<{ id: string; error: string; retryAt: Date | null }> = [];
  audits: Array<{ action: string; entityId: string }> = [];
  constructor(events: PendingNotificationEvent[]) {
    this.events = events;
  }
  async findPending(_now: Date, eventTypes: readonly string[], take: number) {
    return this.events.filter((event) => eventTypes.includes(event.eventType)).slice(0, take);
  }
  async markPublished(eventId: string) {
    this.published.push(eventId);
  }
  async markFailed(eventId: string, error: string, retryAt: Date | null) {
    this.failed.push({ id: eventId, error, retryAt });
  }
  async recordAudit(entry: { action: string; entityId: string }) {
    this.audits.push(entry);
  }
}

function captureFetch(response: Response, seen: Array<Record<string, unknown>> = []) {
  return async (_input: string | URL, init?: RequestInit) => {
    seen.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
    return response.clone();
  };
}

const baseEmail = {
  apiKey: "test-key-not-real",
  fromEmail: "studio@example.com"
};

test("Resend sender posts a rendered email and enforces the per-minute cap", async () => {
  const seen: Array<Record<string, unknown>> = [];
  const sender = createResendEmailSender({
    ...baseEmail,
    maxPerMinute: 2,
    fetcher: captureFetch(new Response(JSON.stringify({ id: "email_123" }), { status: 200 }), seen)
  });
  const message = renderEmail("customer@example.com", "enquiry_received", {
    name: "Aslam",
    enquiryId: "enq-1"
  });
  const result = await sender.send(message);
  assert.equal(result.id, "email_123");
  assert.equal(seen[0]?.from, "studio@example.com");
  assert.deepEqual(seen[0]?.to, ["customer@example.com"]);
  assert.match(String(seen[0]?.subject), /received your enquiry/);

  await sender.send(message);
  await assert.rejects(sender.send(message), /rate limit reached/);
});

test("Resend sender surfaces the HTTP status and never returns a body", async () => {
  const sender = createResendEmailSender({
    ...baseEmail,
    fetcher: async () => new Response("invalid key", { status: 422 })
  });
  await assert.rejects(
    sender.send(renderEmail("customer@example.com", "enquiry_received", { name: "A", enquiryId: "e" })),
    /HTTP 422/
  );
});

test("WhatsApp sender posts a template message and enforces the daily cap", async () => {
  const seen: Array<Record<string, unknown>> = [];
  const sender = createWhatsAppSender({
    accessToken: "test-token",
    phoneNumberId: "123456789",
    dailyLimit: 1,
    fetcher: captureFetch(new Response(JSON.stringify({ messages: [{ id: "wamid.1" }] }), { status: 200 }), seen)
  });
  const result = await sender.send({ to: "+91 90000 00000", template: "enquiry_ack", params: ["Aslam"] });
  assert.equal(result.messageId, "wamid.1");
  assert.equal(seen[0]?.to, "919000000000");
  assert.equal(seen[0]?.type, "template");
  await assert.rejects(
    sender.send({ to: "+919000000000", template: "enquiry_ack" }),
    /daily limit reached/
  );
});

test("templates escape HTML and reject unknown names", () => {
  const message = renderEmail("a@b.co", "quotation_sent", {
    name: "<script>alert(1)</script>",
    title: "Site & app",
    total: "1000.00",
    currency: "USD"
  });
  assert.doesNotMatch(message.html, /<script>/);
  assert.match(message.html, /&lt;script&gt;/);
  assert.throws(() => renderEmail("a@b.co", "nope", {}), /Unknown notification template/);
  assert.throws(() => renderEmail("bad", "enquiry_received", { name: "A", enquiryId: "e" }), /valid recipient/);
});

test("outbox sends an email event, marks it published and audits it", async () => {
  const store = new FakeStore([
    {
      id: "evt-1",
      eventType: EMAIL_SEND_REQUESTED,
      attempts: 0,
      payload: {
        to: "customer@example.com",
        template: "enquiry_received",
        data: { name: "Aslam", enquiryId: "enq-1" }
      }
    }
  ]);
  const result = await processPendingNotificationEvents(store, {
    email: { send: async () => ({ id: "email_9" }) }
  });
  assert.deepEqual(result, { sent: 1, failed: 0 });
  assert.deepEqual(store.published, ["evt-1"]);
  assert.equal(store.audits[0]?.action, "notification.email.sent");
});

test("outbox retries a failure and stops after three attempts", async () => {
  const thirdAttempt = new FakeStore([
    {
      id: "evt-2",
      eventType: EMAIL_SEND_REQUESTED,
      attempts: 2,
      payload: { to: "customer@example.com", template: "enquiry_received", data: { name: "A", enquiryId: "e" } }
    }
  ]);
  const result = await processPendingNotificationEvents(thirdAttempt, {
    email: { send: async () => { throw new Error("network down"); } }
  });
  assert.deepEqual(result, { sent: 0, failed: 1 });
  assert.equal(thirdAttempt.failed[0]?.retryAt, null);
  assert.equal(thirdAttempt.audits[0]?.action, "notification.email.failed");
});

test("outbox rejects an invalid payload and an unconfigured channel is skipped", async () => {
  const bad = new FakeStore([
    { id: "evt-3", eventType: WHATSAPP_SEND_REQUESTED, attempts: 0, payload: { to: "123" } }
  ]);
  const result = await processPendingNotificationEvents(bad, {
    whatsapp: { send: async () => ({ messageId: "never" }) }
  });
  assert.deepEqual(result, { sent: 0, failed: 1 });
  assert.match(bad.failed[0]?.error ?? "", /template/);

  const none = await processPendingNotificationEvents(bad, {});
  assert.deepEqual(none, { sent: 0, failed: 0 });
});
