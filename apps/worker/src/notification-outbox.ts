/**
 * Worker-side adapters for the notification outbox.
 *
 * This file is the only place where provider configuration (env) meets the
 * provider-neutral contracts in @aslam-studio/notifications.
 */
import type { DatabaseClient } from "@aslam-studio/database";
import {
  createResendEmailSender,
  createWhatsAppSender,
  type NotificationOutboxStore,
  type NotificationSenders,
  type PendingNotificationEvent
} from "@aslam-studio/notifications";

export function createPrismaNotificationStore(database: DatabaseClient): NotificationOutboxStore {
  return {
    async findPending(now, eventTypes, take) {
      const rows = await database.outboxEvent.findMany({
        where: {
          status: "PENDING",
          availableAt: { lte: now },
          eventType: { in: [...eventTypes] }
        },
        orderBy: { createdAt: "asc" },
        take
      });
      return rows.map((row): PendingNotificationEvent => ({
        id: row.id,
        eventType: row.eventType,
        payload: row.payload,
        attempts: row.attempts
      }));
    },
    async markPublished(eventId, publishedAt) {
      await database.outboxEvent.update({
        where: { id: eventId },
        data: {
          status: "PUBLISHED",
          publishedAt,
          attempts: { increment: 1 },
          lastError: null
        }
      });
    },
    async markFailed(eventId, error, retryAt) {
      await database.outboxEvent.update({
        where: { id: eventId },
        data: {
          attempts: { increment: 1 },
          lastError: error,
          ...(retryAt ? { availableAt: retryAt } : { status: "FAILED" })
        }
      });
    },
    async recordAudit(entry) {
      await database.auditEvent.create({
        data: {
          actorType: "SYSTEM",
          action: entry.action,
          entityType: "outbox_event",
          entityId: entry.entityId,
          metadata: entry.metadata as never
        }
      });
    }
  };
}

/**
 * Builds the senders that the current environment can support.
 * A missing key means that channel stays off; it never throws at startup.
 */
export function createNotificationSenders(
  env: NodeJS.ProcessEnv = process.env
): NotificationSenders {
  const senders: NotificationSenders = {};
  if (env.RESEND_API_KEY && env.RESEND_FROM_EMAIL) {
    try {
      const maxPerMinute = env.RESEND_MAX_PER_MINUTE ? Number(env.RESEND_MAX_PER_MINUTE) : undefined;
      senders.email = createResendEmailSender({
        apiKey: env.RESEND_API_KEY,
        fromEmail: env.RESEND_FROM_EMAIL,
        maxPerMinute
      });
    } catch (error) {
      process.stderr.write(
        `Email sender disabled: ${error instanceof Error ? error.message : "invalid configuration"}\n`
      );
    }
  }
  if (env.WHATSAPP_ACCESS_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID) {
    try {
      senders.whatsapp = createWhatsAppSender({
        accessToken: env.WHATSAPP_ACCESS_TOKEN,
        phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID
      });
    } catch (error) {
      process.stderr.write(
        `WhatsApp sender disabled: ${error instanceof Error ? error.message : "invalid configuration"}\n`
      );
    }
  }
  return senders;
}
