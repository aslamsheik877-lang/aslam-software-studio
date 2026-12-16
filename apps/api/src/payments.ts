// apps/api/src/payments.ts
// Razorpay payment links + webhook verification. No SDK; uses fetch.
// Env-gated: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET.
// When keys are missing, the routes return a clear error and nothing breaks.

import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { DatabaseClient } from "@aslam-studio/database";
import { runFinalDelivery } from "./delivery.js";

export function isRazorpayConfigured(): boolean {
  return Boolean(process.env.RAZORPAY_KEY_ID?.trim() && process.env.RAZORPAY_KEY_SECRET?.trim());
}

export interface RazorpayLinkInput {
  amountPaise: number;
  currency?: string;
  description: string;
  customer: { name: string; email?: string | null; contact?: string | null };
  notes?: Record<string, string>;
  callbackUrl?: string;
  referenceId?: string;
}

export type RazorpayLinkResult = { id: string; shortUrl: string } | { error: string };

export async function createRazorpayPaymentLink(input: RazorpayLinkInput): Promise<RazorpayLinkResult> {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim();
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) return { error: "Razorpay keys are not configured." };

  const customer: Record<string, string> = { name: input.customer.name };
  if (input.customer.email) customer.email = input.customer.email;
  if (input.customer.contact) customer.contact = input.customer.contact;

  const payload: Record<string, unknown> = {
    amount: Math.round(input.amountPaise),
    currency: input.currency || "INR",
    accept_partial: false,
    description: input.description.slice(0, 200),
    customer,
    notify: {
      email: Boolean(input.customer.email),
      sms: Boolean(input.customer.contact),
      whatsapp: Boolean(input.customer.contact)
    },
    reminder_enable: true,
    notes: input.notes || {}
  };
  if (input.callbackUrl) {
    payload.callback_url = input.callbackUrl;
    payload.callback_method = "get";
  }
  if (input.referenceId) {
    payload.reference_id = input.referenceId.slice(0, 40);
  }

  try {
    const res = await fetch("https://api.razorpay.com/v1/payment_links", {
      method: "POST",
      headers: {
        authorization: "Basic " + Buffer.from(`${keyId}:${keySecret}`).toString("base64"),
        "content-type": "application/json"
      },
      body: JSON.stringify(payload)
    });
    const raw = await res.text();
    let data: Record<string, unknown> = {};
    try { data = JSON.parse(raw) as Record<string, unknown>; } catch { /* non-JSON */ }
    if (!res.ok) {
      const desc = (data.error as Record<string, unknown> | undefined)?.description;
      const errMsg = typeof desc === "string" ? desc : raw.slice(0, 200);
      console.error(`[payment] razorpay create link failed ${res.status}: ${errMsg}`);
      return { error: errMsg || `Razorpay request failed (${res.status})` };
    }
    const id = typeof data.id === "string" ? data.id : "";
    const shortUrl = typeof data.short_url === "string" ? data.short_url : "";
    if (!id || !shortUrl) return { error: "Razorpay did not return a payment link." };
    return { id, shortUrl };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Network error";
    console.error("[payment] razorpay request error:", message);
    return { error: message };
  }
}

export function verifyRazorpayWebhook(rawBody: string, signature: string | undefined): boolean {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim();
  if (!secret || !signature) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  if (a.length !== b.length) return false;
  try { return timingSafeEqual(a, b); } catch { return false; }
}

export interface PaymentWebhookResult {
  handled: boolean;
  paymentId?: string;
  enquiryId?: string;
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonRecord) : null;
}

export async function handleRazorpayWebhook(
  database: DatabaseClient,
  payload: JsonRecord
): Promise<PaymentWebhookResult> {
  const event = typeof payload.event === "string" ? payload.event : "";
  const data = asRecord(payload.payload) || {};
  const paymentLink = asRecord(asRecord(data.payment_link)?.entity);
  const paymentEntity = asRecord(asRecord(data.payment)?.entity);
  const notes = asRecord(paymentLink?.notes) || asRecord(paymentEntity?.notes) || {};

  const linkId = typeof paymentLink?.id === "string"
    ? paymentLink.id
    : (typeof paymentEntity?.payment_link_id === "string" ? paymentEntity.payment_link_id : null);
  const notesPaymentId = typeof notes.paymentId === "string" ? notes.paymentId : null;
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  let payment = linkId
    ? await database.payment.findFirst({ where: { providerPaymentLinkId: linkId } })
    : null;
  if (!payment && notesPaymentId && uuidRe.test(notesPaymentId)) {
    payment = await database.payment.findUnique({ where: { id: notesPaymentId } });
  }
  if (!payment) return { handled: false };

  const providerPaymentId = typeof paymentEntity?.id === "string" ? paymentEntity.id : null;

  if (["payment_link.paid", "payment.captured", "order.paid"].includes(event)) {
    if (payment.status === "PAID") return { handled: true, paymentId: payment.id, enquiryId: payment.enquiryId };
    const paidAt = new Date();
    await database.$transaction(async (tx) => {
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: "PAID",
          paidAt,
          ...(providerPaymentId ? { providerPaymentId } : {})
        }
      });
      await tx.auditEvent.create({
        data: {
          actorType: "SYSTEM",
          action: "payment.paid",
          entityType: "payment",
          entityId: payment.id,
          metadata: { enquiryId: payment.enquiryId, amount: Number(payment.amount), providerPaymentId }
        }
      });
      await tx.outboxEvent.create({
        data: {
          eventKey: randomUUID(),
          eventType: "payment.received",
          aggregateType: "customer_enquiry",
          aggregateId: payment.enquiryId,
          payload: { enquiryId: payment.enquiryId, paymentId: payment.id, amount: Number(payment.amount) }
        }
      });
    });
    console.log(`[payment] paid payment=${payment.id} enquiry=${payment.enquiryId} amount=${Number(payment.amount)}`);
    // Payment received -> deliver the final product automatically (idempotent).
    void (async () => {
      try {
        await runFinalDelivery(database, payment.enquiryId);
      } catch (error) {
        console.error("[payment] auto delivery after payment failed:", error instanceof Error ? error.message : error);
      }
    })();
    return { handled: true, paymentId: payment.id, enquiryId: payment.enquiryId };
  }

  if (event === "payment_link.cancelled" || event === "payment_link.expired") {
    if (payment.status !== "PENDING") return { handled: true, paymentId: payment.id, enquiryId: payment.enquiryId };
    await database.payment.update({ where: { id: payment.id }, data: { status: "CANCELLED" } });
    await database.auditEvent.create({
      data: {
        actorType: "SYSTEM",
        action: "payment.cancelled",
        entityType: "payment",
        entityId: payment.id,
        metadata: { enquiryId: payment.enquiryId }
      }
    });
    return { handled: true, paymentId: payment.id, enquiryId: payment.enquiryId };
  }

  return { handled: false };
}
