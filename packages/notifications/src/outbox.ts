/**
 * Outbox consumer for email and WhatsApp events.
 *
 * Routes and handlers never call a provider directly. They write an
 * OutboxEvent row in the same transaction as the business change. The worker
 * calls processPendingNotificationEvents(), which:
 *   1. reads pending events of the configured types,
 *   2. renders the template and sends through a provider-neutral sender,
 *   3. marks the event PUBLISHED or retries with exponential backoff (max 3),
 *   4. writes an AuditEvent row for every attempt.
 *
 * The store is an interface so tests can run without a database.
 */
import { renderEmail } from "./templates.js";
import type { EmailSender, WhatsAppSender } from "./types.js";

export const EMAIL_SEND_REQUESTED = "EMAIL_SEND_REQUESTED";
export const WHATSAPP_SEND_REQUESTED = "WHATSAPP_SEND_REQUESTED";
export const MAX_NOTIFICATION_ATTEMPTS = 3;

export interface PendingNotificationEvent {
  id: string;
  eventType: string;
  payload: unknown;
  attempts: number;
}

export interface NotificationOutboxStore {
  findPending(now: Date, eventTypes: readonly string[], take: number): Promise<readonly PendingNotificationEvent[]>;
  markPublished(eventId: string, publishedAt: Date): Promise<void>;
  markFailed(eventId: string, error: string, retryAt: Date | null): Promise<void>;
  recordAudit(entry: {
    action: string;
    entityId: string;
    metadata: Record<string, unknown>;
  }): Promise<void>;
}

export interface NotificationSenders {
  email?: EmailSender | undefined;
  whatsapp?: WhatsAppSender | undefined;
}

export interface ProcessResult {
  sent: number;
  failed: number;
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Notification event payload must be a JSON object.");
  }
  return value as Record<string, unknown>;
}

function requiredString(value: unknown, field: string, max = 500): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    throw new Error(`Notification payload field "${field}" is invalid.`);
  }
  return value.trim();
}

function templateData(value: unknown): Record<string, string | number | null | undefined> {
  const data = record(value);
  const result: Record<string, string | number | null | undefined> = {};
  for (const [key, entry] of Object.entries(data)) {
    if (entry === null || typeof entry === "string" || typeof entry === "number") {
      result[key] = entry;
    }
  }
  return result;
}

async function sendOne(
  event: PendingNotificationEvent,
  senders: NotificationSenders
): Promise<{ action: string; metadata: Record<string, unknown> }> {
  const payload = record(event.payload);
  if (event.eventType === EMAIL_SEND_REQUESTED) {
    if (!senders.email) throw new Error("Email sender is not configured.");
    const message = renderEmail(
      requiredString(payload.to, "to", 254),
      requiredString(payload.template, "template", 100),
      templateData(payload.data)
    );
    const result = await senders.email.send(message);
    return {
      action: "notification.email.sent",
      metadata: { provider: "resend", template: payload.template, messageId: result.id }
    };
  }
  if (event.eventType === WHATSAPP_SEND_REQUESTED) {
    if (!senders.whatsapp) throw new Error("WhatsApp sender is not configured.");
    const params = payload.params;
    if (params !== undefined && (!Array.isArray(params) || params.some((item) => typeof item !== "string"))) {
      throw new Error("Notification payload field \"params\" must be a list of strings.");
    }
    const result = await senders.whatsapp.send({
      to: requiredString(payload.to, "to", 40),
      template: requiredString(payload.template, "template", 512),
      languageCode: payload.languageCode === undefined ? undefined : requiredString(payload.languageCode, "languageCode", 10),
      params: (params as string[] | undefined) ?? []
    });
    return {
      action: "notification.whatsapp.sent",
      metadata: { provider: "whatsapp_cloud", template: payload.template, messageId: result.messageId }
    };
  }
  throw new Error(`Unsupported notification event type "${event.eventType}".`);
}

export async function processPendingNotificationEvents(
  store: NotificationOutboxStore,
  senders: NotificationSenders,
  options: { now?: Date; batchSize?: number } = {}
): Promise<ProcessResult> {
  const now = options.now ?? new Date();
  const batchSize = options.batchSize ?? 25;
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) {
    throw new Error("batchSize must be an integer between 1 and 100.");
  }
  const eventTypes: string[] = [];
  if (senders.email) eventTypes.push(EMAIL_SEND_REQUESTED);
  if (senders.whatsapp) eventTypes.push(WHATSAPP_SEND_REQUESTED);
  if (eventTypes.length === 0) return { sent: 0, failed: 0 };

  const events = await store.findPending(now, eventTypes, batchSize);
  let sent = 0;
  let failed = 0;

  for (const event of events) {
    const attempt = event.attempts + 1;
    try {
      const outcome = await sendOne(event, senders);
      await store.markPublished(event.id, new Date());
      await store.recordAudit({
        action: outcome.action,
        entityId: event.id,
        metadata: { ...outcome.metadata, attempt }
      });
      sent += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 500) : "Unknown notification error.";
      const retryAt = attempt >= MAX_NOTIFICATION_ATTEMPTS
        ? null
        : new Date(now.getTime() + Math.min(60_000, 1_000 * 2 ** (attempt - 1)));
      await store.markFailed(event.id, message, retryAt);
      await store.recordAudit({
        action: `${event.eventType === EMAIL_SEND_REQUESTED ? "notification.email" : "notification.whatsapp"}.failed`,
        entityId: event.id,
        metadata: { attempt, willRetry: retryAt !== null, error: message }
      });
      failed += 1;
    }
  }

  return { sent, failed };
}
