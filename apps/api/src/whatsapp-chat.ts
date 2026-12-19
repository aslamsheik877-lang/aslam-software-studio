// apps/api/src/whatsapp-chat.ts
// Inbound WhatsApp chat: a customer messages our WhatsApp number, the AI answers.
//
//  - Meta webhook verification (GET) and message receive (POST).
//  - Matches the sender phone to an existing enquiry, or creates a new one.
//  - AI replies in the customer's language, answers their questions, and accepts
//    the customer's budget / offered price for the first project.
//  - Sends the reply as a WhatsApp text (valid inside the 24h customer window).
//  - Chat history is stored as audit events (no schema change).

import { createHmac, timingSafeEqual } from "node:crypto";
import type { DatabaseClient } from "@aslam-studio/database";
import { generateText } from "./llm.js";

const CHAT_ACTION = "whatsapp.chat_message";
const SEEN_ACTION = "whatsapp.chat_seen_message";
const DEFAULT_VERIFY_TOKEN = "aslam-studio-2026";
// Meta app + WhatsApp Business Account used by this studio. A WABA must be
// subscribed to the app, otherwise real customer messages never reach the webhook
// (the dashboard Test button still works).
const META_APP_ID = "2193398234604293";
const DEFAULT_WABA_ID = "1708560904248388";

function digits(value: string | null | undefined): string {
  return (value || "").replace(/\D/g, "");
}

export function whatsAppVerifyToken(): string {
  return (process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || DEFAULT_VERIFY_TOKEN).trim();
}

// Meta signs the raw POST body with the app secret (x-hub-signature-256).
// When WHATSAPP_APP_SECRET is not set, the check is skipped.
export function verifyWhatsAppSignature(rawBody: string, signatureHeader: string | undefined): boolean {
  const secret = process.env.WHATSAPP_APP_SECRET?.trim();
  if (!secret) return true;
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const given = signatureHeader.slice("sha256=".length);
  if (expected.length !== given.length) return false;
  try {
    return timingSafeEqual(Buffer.from(expected), Buffer.from(given));
  } catch {
    return false;
  }
}

interface InboundMessage {
  from: string;
  name: string;
  text: string;
  messageId: string;
}

interface WhatsAppWebhookPayload {
  entry?: Array<{
    changes?: Array<{
      value?: {
        contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
        messages?: Array<{
          id?: string;
          from?: string;
          type?: string;
          text?: { body?: string };
          button?: { text?: string };
          interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
        }>;
      };
    }>;
  }>;
}

export function extractInboundMessages(payload: unknown): InboundMessage[] {
  const data = payload as WhatsAppWebhookPayload | null;
  const out: InboundMessage[] = [];
  for (const entry of data?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value;
      const profiles = new Map<string, string>();
      for (const contact of value?.contacts ?? []) {
        if (contact.wa_id) profiles.set(digits(contact.wa_id), (contact.profile?.name || "").trim());
      }
      for (const msg of value?.messages ?? []) {
        const from = digits(msg.from);
        if (!from) continue;
        const text = (
          msg.text?.body ||
          msg.button?.text ||
          msg.interactive?.button_reply?.title ||
          msg.interactive?.list_reply?.title ||
          ""
        ).trim();
        if (!text) continue;
        out.push({ from, name: profiles.get(from) || "", text: text.slice(0, 2000), messageId: msg.id || "" });
      }
    }
  }
  return out;
}

async function findEnquiryByPhone(
  database: DatabaseClient,
  from: string
): Promise<{ id: string; name: string; contactPhone: string | null; companyName: string | null; projectType: string; requirements: string } | null> {
  const tail = from.slice(-9);
  if (tail.length < 7) return null;
  const recent = await database.customerEnquiry.findMany({
    where: { contactPhone: { not: null } },
    orderBy: { createdAt: "desc" },
    take: 400,
    select: { id: true, name: true, contactPhone: true, companyName: true, projectType: true, requirements: true }
  });
  return recent.find((e) => {
    const stored = digits(e.contactPhone);
    return stored.length >= 7 && (stored.endsWith(tail) || from.endsWith(stored.slice(-9)));
  }) ?? null;
}

async function appendChatEvent(database: DatabaseClient, enquiryId: string, direction: "IN" | "OUT", text: string): Promise<void> {
  try {
    await database.auditEvent.create({
      data: {
        actorType: "SYSTEM",
        action: CHAT_ACTION,
        entityType: "customer_enquiry",
        entityId: enquiryId,
        metadata: { direction, text: text.slice(0, 2000) }
      }
    });
  } catch (error) {
    console.error("[wa-chat] chat log failed:", error instanceof Error ? error.message : error);
  }
}

async function recentHistory(database: DatabaseClient, enquiryId: string): Promise<Array<{ direction: string; text: string }>> {
  try {
    const events = await database.auditEvent.findMany({
      where: { action: CHAT_ACTION, entityId: enquiryId },
      orderBy: { createdAt: "desc" },
      take: 14,
      select: { metadata: true }
    });
    return events
      .map((e) => e.metadata as { direction?: string; text?: string } | null)
      .filter((m): m is { direction: string; text: string } => Boolean(m && m.text))
      .map((m) => ({ direction: m.direction === "OUT" ? "Studio" : "Customer", text: m.text }))
      .reverse();
  } catch {
    return [];
  }
}

function buildChatSystemPrompt(): string {
  return (
    "You are the WhatsApp assistant for ASLAM Software Studio, a software studio that builds websites and small business apps. " +
    "You are chatting with a real customer. Answer every question they ask, clearly and honestly. " +
    "Use the same language the customer uses (English, Hindi, Urdu, Arabic or any mix). " +
    "Keep the reply under 110 words, short simple sentences, friendly and confident. " +
    "PRICE RULE: this is our first project with this customer, so accept the customer's budget or the price they offer. " +
    "If they said a budget or made an offer, agree to it. Never ask for more money than they offered. " +
    "If they ask the price and have not given a budget, say you can build it within their budget and ask what budget they have in mind. " +
    "Tell them we can first build a free live demo website to see. " +
    "Never invent years of experience, awards, client names, fake discounts or fake results. " +
    "Output only the reply text, no notes."
  );
}

async function sendWhatsAppText(to: string, body: string): Promise<boolean> {
  const waToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const waPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  if (!waToken || !waPhoneId) {
    console.log("[wa-chat] skipped: WHATSAPP_ACCESS_TOKEN/WHATSAPP_PHONE_NUMBER_ID not set");
    return false;
  }
  const apiVersion = (process.env.WHATSAPP_API_VERSION || "v20.0").trim();
  try {
    const res = await fetch(`https://graph.facebook.com/${apiVersion}/${waPhoneId}/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${waToken}`, "content-type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body } })
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      console.error(`[wa-chat] send failed ${res.status}: ${text.slice(0, 300)}`);
      return false;
    }
    console.log(`[wa-chat] reply sent to ${to}`);
    return true;
  } catch (error) {
    console.error("[wa-chat] send error:", error instanceof Error ? error.message : error);
    return false;
  }
}

// Subscribe our app to the WhatsApp Business Account so real incoming messages are
// delivered to /public/whatsapp/webhook. Safe to call on every boot.
export async function ensureWhatsAppWabaSubscribed(): Promise<void> {
  const waToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  if (!waToken) return;
  const wabaId = (process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || DEFAULT_WABA_ID).trim();
  const apiVersion = (process.env.WHATSAPP_API_VERSION || "v20.0").trim();
  const headers = { authorization: `Bearer ${waToken}` };
  try {
    const res = await fetch(`https://graph.facebook.com/${apiVersion}/${wabaId}/subscribed_apps`, { headers });
    const body = await res.text();
    if (!res.ok) {
      console.log(`[wa-subscribe] could not read WABA ${wabaId} subscriptions (${res.status}): ${body.slice(0, 200)}`);
      return;
    }
    let apps: Array<{ id?: string; whatsapp_business_api_data?: { id?: string } }> = [];
    try {
      apps = (JSON.parse(body).data ?? []) as typeof apps;
    } catch {
      apps = [];
    }
    const already = apps.some((a) => a.id === META_APP_ID || a.whatsapp_business_api_data?.id === META_APP_ID);
    if (already) {
      console.log(`[wa-subscribe] app ${META_APP_ID} already subscribed to WABA ${wabaId}`);
      return;
    }
    console.log(`[wa-subscribe] app ${META_APP_ID} not subscribed to WABA ${wabaId}; subscribing now`);
    const sub = await fetch(`https://graph.facebook.com/${apiVersion}/${wabaId}/subscribed_apps`, { method: "POST", headers });
    const subBody = await sub.text();
    console.log(`[wa-subscribe] subscribe result: ${sub.status} ${subBody.slice(0, 200)}`);
  } catch (error) {
    console.log("[wa-subscribe] failed:", error instanceof Error ? error.message : error);
  }
}

export async function handleInboundWhatsAppMessage(
  database: DatabaseClient,
  msg: InboundMessage
): Promise<void> {
  // Ignore duplicate deliveries of the same WhatsApp message.
  if (msg.messageId) {
    const seen = await database.auditEvent.findFirst({
      where: { action: SEEN_ACTION, entityId: msg.messageId },
      select: { id: true }
    }).catch(() => null);
    if (seen) return;
    await database.auditEvent.create({
      data: {
        actorType: "SYSTEM", action: SEEN_ACTION, entityType: "whatsapp_message", entityId: msg.messageId,
        metadata: { from: msg.from }
      }
    }).catch(() => null);
  }

  let enquiry = await findEnquiryByPhone(database, msg.from);
  const isNew = !enquiry;
  if (!enquiry) {
    const created = await database.customerEnquiry.create({
      data: {
        name: (msg.name || `WhatsApp customer +${msg.from}`).slice(0, 120),
        companyName: msg.name ? msg.name.slice(0, 120) : null,
        contactPhone: `+${msg.from}`,
        projectType: "Website",
        requirements: `Customer contacted us on WhatsApp: "${msg.text.slice(0, 1500)}"`,
        requestedFeatures: [],
        status: "NEW",
        source: "WHATSAPP"
      },
      select: { id: true, name: true, contactPhone: true, companyName: true, projectType: true, requirements: true }
    });
    enquiry = created;
    console.log(`[wa-chat] new WhatsApp lead ${created.id} from +${msg.from} (${created.name})`);
  }

  await appendChatEvent(database, enquiry.id, "IN", msg.text);
  const history = await recentHistory(database, enquiry.id);

  const result = await generateText({
    systemPrompt: buildChatSystemPrompt(),
    userPrompt:
      `Customer name: ${enquiry.name}\n` +
      `Project type: ${enquiry.projectType}\n` +
      `Enquiry details: ${enquiry.requirements.slice(0, 1200)}\n\n` +
      `Conversation so far (oldest first):\n` +
      history.map((h) => `${h.direction}: ${h.text}`).join("\n"),
    temperature: 0.5,
    maxOutputTokens: 320,
    purpose: "ai-reply"
  });

  const reply = result?.text?.trim();
  if (!reply) {
    console.log(`[wa-chat] no AI reply for enquiry ${enquiry.id} (provider missing or limit reached)`);
    return;
  }

  const sent = await sendWhatsAppText(msg.from, reply);
  if (sent) await appendChatEvent(database, enquiry.id, "OUT", reply);
  if (isNew && sent) {
    console.log(`[wa-chat] first reply sent for new WhatsApp lead ${enquiry.id}`);
  }
}

export async function handleWhatsAppWebhook(database: DatabaseClient, payload: unknown): Promise<number> {
  const messages = extractInboundMessages(payload);
  console.log(`[wa-chat] webhook received: ${messages.length} message(s)`);
  for (const msg of messages) {
    try {
      await handleInboundWhatsAppMessage(database, msg);
    } catch (error) {
      console.error("[wa-chat] message handling failed:", error instanceof Error ? error.message : error);
    }
  }
  return messages.length;
}
