/**
 * Scheduled work for Render Free.
 *
 * Render has no free background worker, so a free scheduler (GitHub Actions
 * cron) calls POST /internal/scheduler/run. That one request drains both
 * outboxes on the API instance:
 *
 *   1. email and WhatsApp notifications (Resend / WhatsApp Cloud API),
 *   2. queued studio tasks, run inline without Redis or BullMQ.
 *
 * A PostgreSQL advisory lock makes sure only one run is active at a time. A
 * lock is released by the database even if this process dies, so a crash does
 * not block later runs.
 *
 * The paid worker in apps/worker still exists for production later. It uses
 * BullMQ and Redis; this path needs neither.
 */
import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "@aslam-studio/database";
import { createStudioTaskProcessor, defaultTaskTypeRegistry } from "@aslam-studio/task-workflow";
import {
  createNotificationSenders,
  createPrismaNotificationStore,
  processPendingNotificationEvents
} from "@aslam-studio/notifications";

/** Fixed advisory lock id. Any 32-bit integer works; keep it stable. */
export const SCHEDULER_LOCK_KEY = 8_412_007;
const TASK_EVENT = "studio.task.requested";
const MAX_TASK_ATTEMPTS = 5;
const DEFAULT_TASK_BATCH = 5;
const DEFAULT_NOTIFICATION_BATCH = 25;

export interface SchedulerResult {
  notifications: { sent: number; failed: number };
  tasks: { processed: number; failed: number; remaining: number };
}

export async function acquireSchedulerLock(database: DatabaseClient): Promise<boolean> {
  const rows = await database.$queryRaw<Array<{ locked: boolean }>>`
    SELECT pg_try_advisory_lock(${SCHEDULER_LOCK_KEY}::bigint) AS locked
  `;
  return rows[0]?.locked === true;
}

export async function releaseSchedulerLock(database: DatabaseClient): Promise<void> {
  await database.$queryRaw`SELECT pg_advisory_unlock(${SCHEDULER_LOCK_KEY}::bigint)`;
}

interface TaskPayload {
  taskId: string;
  taskType: string;
  payload: Record<string, unknown>;
  requestedAt: string;
}

function readTaskPayload(value: unknown): TaskPayload | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.taskId !== "string" || typeof record.taskType !== "string" ||
      typeof record.requestedAt !== "string" || !record.payload ||
      typeof record.payload !== "object" || Array.isArray(record.payload)) {
    return null;
  }
  return {
    taskId: record.taskId,
    taskType: record.taskType,
    payload: record.payload as Record<string, unknown>,
    requestedAt: record.requestedAt
  };
}

async function runPendingTasks(
  database: DatabaseClient,
  batchSize: number
): Promise<SchedulerResult["tasks"]> {
  const processor = createStudioTaskProcessor(database, { taskTypeRegistry: defaultTaskTypeRegistry });

  const events = await database.outboxEvent.findMany({
    where: { status: "PENDING", availableAt: { lte: new Date() }, eventType: TASK_EVENT },
    orderBy: { createdAt: "asc" },
    take: batchSize
  });

  let processed = 0;
  let failed = 0;

  for (const event of events) {
    const payload = readTaskPayload(event.payload);
    if (!payload) {
      await database.outboxEvent.update({
        where: { id: event.id },
        data: { attempts: { increment: 1 }, status: "FAILED", lastError: "Invalid task event payload." }
      });
      failed += 1;
      continue;
    }

    const job = {
      id: `inline-${randomUUID()}`,
      name: payload.taskType,
      queueName: "inline-scheduler",
      data: {
        taskId: payload.taskId,
        taskType: payload.taskType,
        payload: payload.payload,
        requestedAt: payload.requestedAt
      }
    } as unknown as Parameters<typeof processor>[0];

    try {
      await processor(job);
      await database.outboxEvent.update({
        where: { id: event.id },
        data: { status: "PUBLISHED", publishedAt: new Date(), attempts: { increment: 1 }, lastError: null }
      });
      processed += 1;
    } catch (error) {
      const attempt = event.attempts + 1;
      const message = error instanceof Error ? error.message.slice(0, 1000) : "Unknown task execution error.";
      await database.outboxEvent.update({
        where: { id: event.id },
        data: {
          attempts: { increment: 1 },
          lastError: message,
          ...(attempt >= MAX_TASK_ATTEMPTS
            ? { status: "FAILED" }
            : { availableAt: new Date(Date.now() + Math.min(60_000, 1_000 * 2 ** Math.min(attempt, 6))) })
        }
      });
      failed += 1;
    }
  }

  const remaining = await database.outboxEvent.count({
    where: { status: "PENDING", eventType: TASK_EVENT }
  });
  return { processed, failed, remaining };
}

/**
 * One bounded pass over both outboxes.
 * Returns null when another run holds the lock.
 */
export async function runScheduledWork(
  database: DatabaseClient,
  env: NodeJS.ProcessEnv = process.env,
  options: { taskBatchSize?: number; notificationBatchSize?: number } = {}
): Promise<SchedulerResult | null> {
  const taskBatchSize = options.taskBatchSize ?? DEFAULT_TASK_BATCH;
  const notificationBatchSize = options.notificationBatchSize ?? DEFAULT_NOTIFICATION_BATCH;
  if (!Number.isInteger(taskBatchSize) || taskBatchSize < 1 || taskBatchSize > 50) {
    throw new Error("taskBatchSize must be an integer between 1 and 50.");
  }

  if (!(await acquireSchedulerLock(database))) return null;

  try {
    const notifications = await processPendingNotificationEvents(
      createPrismaNotificationStore(database),
      createNotificationSenders(env),
      { batchSize: notificationBatchSize }
    );
    const tasks = await runPendingTasks(database, taskBatchSize);
    return { notifications, tasks };
  } finally {
    await releaseSchedulerLock(database);
  }
}
