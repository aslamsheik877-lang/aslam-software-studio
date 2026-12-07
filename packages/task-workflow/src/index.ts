import type { DatabaseClient } from "@aslam-studio/database";
import type { Queue } from "bullmq";
import type { StudioTaskData } from "@aslam-studio/queue";

export interface CreateStudioTaskInput {
  idempotencyKey: string;
  title: string;
  description?: string;
  priority?: "LOW" | "NORMAL" | "HIGH" | "URGENT";
  taskType: string;
  payload: Record<string, unknown>;
}

export interface CreateStudioTaskResult {
  taskId: string;
  outboxEventId: string;
  created: boolean;
}

export interface OutboxDispatchResult {
  published: number;
  failed: number;
  remaining: number;
}

/**
 * Persists the business task and its queue event in one PostgreSQL transaction.
 * The idempotency key prevents callers from creating duplicate business tasks.
 */
export async function createStudioTaskWithOutbox(
  database: DatabaseClient,
  input: CreateStudioTaskInput
): Promise<CreateStudioTaskResult> {
  if (!/^[a-zA-Z0-9_-]{8,128}$/.test(input.idempotencyKey)) {
    throw new Error("idempotencyKey must contain 8-128 safe characters.");
  }
  if (input.title.trim().length === 0) throw new Error("Task title is required.");
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(input.taskType)) {
    throw new Error("taskType must contain only letters, numbers, underscores, or hyphens.");
  }

  return database.$transaction(async (tx) => {
    const existing = await tx.task.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      select: { id: true }
    });
    if (existing) {
      const event = await tx.outboxEvent.findUnique({
        where: { eventKey: `task.created:${input.idempotencyKey}` },
        select: { id: true }
      });
      if (!event) throw new Error("Task exists without its required outbox event.");
      return { taskId: existing.id, outboxEventId: event.id, created: false };
    }

    const task = await tx.task.create({
      data: {
        title: input.title.trim(),
        ...(input.description ? { description: input.description } : {}),
        priority: input.priority ?? "NORMAL",
        status: "READY",
        idempotencyKey: input.idempotencyKey
      },
      select: { id: true }
    });

    const event = await tx.outboxEvent.create({
      data: {
        eventKey: `task.created:${input.idempotencyKey}`,
        eventType: "studio.task.requested",
        aggregateType: "Task",
        aggregateId: task.id,
        payload: {
          taskId: task.id,
          taskType: input.taskType,
          payload: input.payload,
          requestedAt: new Date().toISOString()
        }
      },
      select: { id: true }
    });

    await tx.taskStatusHistory.create({
      data: { taskId: task.id, fromStatus: null, toStatus: "READY", note: "Task accepted into the transactional outbox." }
    });

    return { taskId: task.id, outboxEventId: event.id, created: true };
  });
}

/**
 * Publishes pending outbox events. BullMQ job IDs are deterministic, so a
 * crash after queue.add but before marking the event published is safe to replay.
 */
export async function dispatchPendingStudioTaskEvents(
  database: DatabaseClient,
  queue: Pick<Queue<StudioTaskData>, "add">,
  batchSize = 25
): Promise<OutboxDispatchResult> {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 250) {
    throw new Error("batchSize must be an integer between 1 and 250.");
  }

  const events = await database.outboxEvent.findMany({
    where: { status: "PENDING", availableAt: { lte: new Date() }, eventType: "studio.task.requested" },
    orderBy: { createdAt: "asc" },
    take: batchSize
  });

  let published = 0;
  let failed = 0;

  for (const event of events) {
    const payload = event.payload as {
      taskId?: unknown;
      taskType?: unknown;
      payload?: unknown;
      requestedAt?: unknown;
    };
    if (
      typeof payload.taskId !== "string" ||
      typeof payload.taskType !== "string" ||
      typeof payload.requestedAt !== "string" ||
      typeof payload.payload !== "object" ||
      payload.payload === null ||
      Array.isArray(payload.payload)
    ) {
      await database.outboxEvent.update({
        where: { id: event.id },
        data: { status: "FAILED", attempts: { increment: 1 }, lastError: "Invalid task event payload." }
      });
      failed++;
      continue;
    }

    try {
      await queue.add(payload.taskType, {
        taskId: payload.taskId,
        taskType: payload.taskType,
        payload: payload.payload as Record<string, unknown>,
        requestedAt: payload.requestedAt
      }, { jobId: `task-${payload.taskId}` });

      await database.outboxEvent.update({
        where: { id: event.id },
        data: { status: "PUBLISHED", publishedAt: new Date(), attempts: { increment: 1 }, lastError: null }
      });
      published++;
    } catch (error) {
      await database.outboxEvent.update({
        where: { id: event.id },
        data: {
          attempts: { increment: 1 },
          lastError: error instanceof Error ? error.message.slice(0, 1000) : "Unknown queue publishing error."
        }
      });
      failed++;
    }
  }

  const remaining = await database.outboxEvent.count({
    where: { status: "PENDING", eventType: "studio.task.requested" }
  });
  return { published, failed, remaining };
}
