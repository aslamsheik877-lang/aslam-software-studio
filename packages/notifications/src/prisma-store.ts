/**
 * Prisma-backed notification outbox store.
 *
 * Kept structural: this package does not depend on Prisma or the database
 * package. The caller passes its Prisma client (see apps/worker and apps/api).
 */
import type { NotificationOutboxStore, PendingNotificationEvent } from "./outbox.js";

interface NotificationDatabase {
  outboxEvent: {
    findMany(args: unknown): Promise<Array<{ id: string; eventType: string; payload: unknown; attempts: number }>>;
    update(args: unknown): Promise<unknown>;
  };
  auditEvent: {
    create(args: unknown): Promise<unknown>;
  };
}

export function createPrismaNotificationStore(database: unknown): NotificationOutboxStore {
  const db = database as NotificationDatabase;
  return {
    async findPending(now, eventTypes, take) {
      const rows = await db.outboxEvent.findMany({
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
      await db.outboxEvent.update({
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
      await db.outboxEvent.update({
        where: { id: eventId },
        data: {
          attempts: { increment: 1 },
          lastError: error,
          ...(retryAt ? { availableAt: retryAt } : { status: "FAILED" })
        }
      });
    },
    async recordAudit(entry) {
      await db.auditEvent.create({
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
