import { createHmac, timingSafeEqual } from "node:crypto";
import type { HandlerContext } from "./routes/index.js";
import { send } from "./http.js";

/**
 * WhatsApp Cloud API webhook.
 *
 * GET  /public/whatsapp/webhook verifies the Meta subscription token.
 * POST /public/whatsapp/webhook verifies the X-Hub-Signature-256 HMAC, then
 * creates a customer enquiry plus audit and outbox rows in one transaction.
 * The request is idempotent on the WhatsApp message id: a duplicate delivery
 * rolls the whole transaction back and returns 200.
 *
 * Business logic never calls Meta directly; outgoing messages go through the
 * outbox and packages/notifications.
 */

const MAX_WEBHOOK_BYTES = 512 * 1024;

export interface WhatsAppMessage {
  messageId: string;
  from: string;
  text: string;
}

export function verifyWhatsAppSignature(
  rawBody: Buffer,
  header: string | undefined,
  appSecret: string
): boolean {
  if (!appSecret || !header || !header.startsWith("sha256=")) return false;
  const received = header.slice("sha256=".length);
  if (!/^[0-9a-f]{64}$/i.test(received)) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody).digest();
  const actual = Buffer.from(received, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Extracts the first text or button reply from a Meta webhook payload. */
export function extractWhatsAppMessage(body: unknown): WhatsAppMessage | null {
  if (!body || typeof body !== "object") return null;
  const entries = (body as { entry?: unknown }).entry;
  if (!Array.isArray(entries)) return null;
  for (const entry of entries) {
    const changes = (entry as { changes?: unknown }).changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      const value = (change as { value?: unknown }).value;
      if (!value || typeof value !== "object") continue;
      const messages = (value as { messages?: unknown }).messages;
      if (!Array.isArray(messages)) continue;
      for (const message of messages) {
        const item = message as Record<string, unknown>;
        const messageId = item.id;
        const from = item.from;
        if (typeof messageId !== "string" || typeof from !== "string") continue;
        if (!/^[A-Za-z0-9._-]{1,200}$/.test(messageId)) continue;
        if (!/^\d{7,20}$/.test(from)) continue;
        let text: string | null = null;
        if (item.type === "text" && item.text && typeof item.text === "object") {
          const value = (item.text as { body?: unknown }).body;
          if (typeof value === "string") text = value;
        } else if (item.type === "button" && item.button && typeof item.button === "object") {
          const value = (item.button as { text?: unknown }).text;
          if (typeof value === "string") text = value;
        }
        if (text === null) return null;
        return { messageId, from, text: text.slice(0, 5_000) };
      }
    }
  }
  return null;
}

async function readRawBody(context: HandlerContext): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of context.request) {
    const buffer = Buffer.from(chunk);
    total += buffer.byteLength;
    if (total > MAX_WEBHOOK_BYTES) throw new Error("Request body too large.");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

function textResponse(context: HandlerContext, status: number, value: string): void {
  context.response.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-store"
  });
  context.response.end(value);
}

export async function handleWhatsAppWebhook(ctx: HandlerContext): Promise<boolean> {
  const { request, response, url } = ctx;
  if (url.pathname !== "/public/whatsapp/webhook") return false;

  const verifyToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
  if (!verifyToken) {
    send(response, 503, { error: "WhatsApp webhook is not configured." });
    return true;
  }

  if (request.method === "GET") {
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge") ?? "";
    if (mode !== "subscribe" || token !== verifyToken) {
      send(response, 403, { error: "Verification failed." });
      return true;
    }
    textResponse(ctx, 200, challenge);
    return true;
  }

  if (request.method !== "POST") {
    send(response, 405, { error: "Method not allowed." });
    return true;
  }

  const appSecret = process.env.WHATSAPP_APP_SECRET;
  if (!appSecret) {
    send(response, 503, { error: "WhatsApp webhook is not configured." });
    return true;
  }

  const raw = await readRawBody(ctx);
  const signature = request.headers["x-hub-signature-256"];
  if (!verifyWhatsAppSignature(raw, Array.isArray(signature) ? signature[0] : signature, appSecret)) {
    send(response, 401, { error: "Invalid signature." });
    return true;
  }

  let body: unknown;
  try {
    body = JSON.parse(raw.toString("utf8"));
  } catch {
    send(response, 400, { error: "Invalid JSON." });
    return true;
  }

  const message = extractWhatsAppMessage(body);
  if (!message) {
    // Status updates and unsupported message types are acknowledged, not stored.
    send(response, 200, { status: "ignored" });
    return true;
  }

  const requirements = message.text.trim() || "(empty WhatsApp message)";
  const name = `WhatsApp ${message.from.slice(-4)}`;
  const contactPhone = `+${message.from}`;

  try {
    await ctx.database.$transaction(async (tx) => {
      const enquiry = await tx.customerEnquiry.create({
        data: {
          name,
          contactPhone,
          projectType: "WhatsApp enquiry",
          requirements,
          requestedFeatures: [],
          source: "WHATSAPP"
        },
        select: { id: true }
      });
      await tx.auditEvent.create({
        data: {
          actorType: "SYSTEM",
          action: "customer_enquiry.created",
          entityType: "customer_enquiry",
          entityId: enquiry.id,
          requestId: ctx.requestId,
          metadata: { channel: "WHATSAPP", whatsappMessageId: message.messageId }
        }
      });
      await tx.outboxEvent.create({
        data: {
          eventKey: `whatsapp:${message.messageId}`,
          eventType: "customer.enquiry.received",
          aggregateType: "customer_enquiry",
          aggregateId: enquiry.id,
          payload: { enquiryId: enquiry.id, channel: "WHATSAPP" }
        }
      });
    });
  } catch (error) {
    // Duplicate Meta delivery: the unique eventKey aborts the transaction.
    if ((error as { code?: string }).code === "P2002") {
      send(response, 200, { status: "duplicate" });
      return true;
    }
    throw error;
  }

  send(response, 200, { status: "received" });
  return true;
}
