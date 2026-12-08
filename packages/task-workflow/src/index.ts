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
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(input.taskType) || input.taskType.includes("..")) {
    throw new Error("taskType must start with a letter or number and contain only letters, numbers, dots, underscores, or hyphens.");
  }

  try {
    return await database.$transaction(async (tx) => {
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
          } as never
        },
        select: { id: true }
      });

      await tx.taskStatusHistory.create({
        data: { taskId: task.id, fromStatus: null, toStatus: "READY", note: "Task accepted into the transactional outbox." }
      });

      return { taskId: task.id, outboxEventId: event.id, created: true };
    });
  } catch (error) {
    const prismaCode =
      typeof error === "object" && error !== null && "code" in error
        ? (error as { code?: unknown }).code
        : undefined;
    if (prismaCode !== "P2002") throw error;

    // Concurrent callers with the same idempotency key may race on the unique
    // constraint. Resolve the winner rather than surfacing a duplicate task.
    const existing = await database.task.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      select: { id: true }
    });
    if (!existing) throw error;
    const event = await database.outboxEvent.findUnique({
      where: { eventKey: `task.created:${input.idempotencyKey}` },
      select: { id: true }
    });
    if (!event) throw error;
    return { taskId: existing.id, outboxEventId: event.id, created: false };
  }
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
      }, { jobId: `task-${payload.taskId}-${event.id}` });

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
          availableAt: new Date(Date.now() + Math.min(60_000, 1_000 * (2 ** Math.min(event.attempts, 6)))),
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


export interface StudioTaskExecutionResult {
  taskId: string;
  status: "SUCCEEDED" | "WAITING_APPROVAL" | "BLOCKED" | "CANCELLED";
  output?: Record<string, unknown>;
}

export interface StudioTaskProcessorOptions {
  /** Injected provider-neutral source generation handler. No provider is enabled implicitly. */
  generateCode?: (payload: Record<string, unknown>) => Promise<Record<string, unknown>>;
  /** Runs generated source through the isolated Stage 3 sandbox before task success is recorded. */
  testGeneratedCode?: (payload: Record<string, unknown>, generated: Record<string, unknown>) => Promise<Record<string, unknown> & { status: "PASSED" | "BLOCKED" }>;
}

export function createStudioTaskProcessor(
  database: DatabaseClient,
  options: StudioTaskProcessorOptions = {}
) {
  return async (job: import("bullmq").Job<StudioTaskData>): Promise<StudioTaskExecutionResult> => {
    const startedAt = new Date();
    const start = await database.$transaction(async (tx) => {
      const current = await tx.task.findUnique({
        where: { id: job.data.taskId },
        select: { id: true, status: true, title: true }
      });
      if (!current) throw new Error(`Task ${job.data.taskId} does not exist in PostgreSQL.`);
      if (current.status === "SUCCEEDED" || current.status === "WAITING_APPROVAL" ||
          current.status === "BLOCKED" || current.status === "CANCELLED") {
        return { skipStatus: current.status } as const;
      }
      if (!["READY", "QUEUED", "FAILED", "IN_PROGRESS"].includes(current.status)) {
        throw new Error(`Task cannot be executed from status ${current.status}.`);
      }

      // Compare-and-set prevents an approval request and a worker claim from
      // overwriting each other's task state.
      const claimed = await tx.task.updateMany({
        where: { id: current.id, status: current.status },
        data: { status: "IN_PROGRESS" }
      });
      if (claimed.count !== 1) throw new Error("Task state changed while the worker was claiming it; retry safely.");

      await tx.taskAttempt.updateMany({
        where: { taskId: current.id, status: "RUNNING" },
        data: {
          status: "ABANDONED",
          finishedAt: startedAt,
          errorCode: "WORKER_RESTARTED",
          errorMessage: "Previous worker attempt did not finish before this retry."
        }
      });
      const attemptNumber = await tx.taskAttempt.count({ where: { taskId: current.id } }) + 1;
      const attempt = await tx.taskAttempt.create({
        data: { taskId: current.id, attemptNumber, status: "RUNNING", workerId: job.queueName }
      });
      const workflow = await tx.workflowRun.create({
        data: {
          taskId: current.id,
          workflowKey: job.data.taskType,
          status: "RUNNING",
          input: job.data.payload as never,
          startedAt
        }
      });
      if (current.status !== "IN_PROGRESS") {
        await tx.taskStatusHistory.create({
          data: { taskId: current.id, fromStatus: current.status, toStatus: "IN_PROGRESS", note: "Worker started task execution." }
        });
      }
      return {
        taskId: current.id,
        title: current.title,
        attemptId: attempt.id,
        workflowRunId: workflow.id
      };
    });

    if ("skipStatus" in start) {
      return { taskId: job.data.taskId, status: start.skipStatus };
    }

    try {
      let output: Record<string, unknown>;
      if (job.data.taskType === "foundation.echo") {
        output = {
          accepted: true,
          taskId: start.taskId,
          title: start.title,
          echo: job.data.payload,
          executedBy: "foundation-worker"
        };
      } else if (job.data.taskType === "code.generate") {
        if (!options.generateCode) {
          throw new Error("Code generation is not configured for this worker.");
        }
        output = await options.generateCode({ ...job.data.payload, taskId: start.taskId });
        if (output.status !== "READY_FOR_TESTING") {
          throw new Error("Code generation did not return a READY_FOR_TESTING bundle.");
        }
        if (!options.testGeneratedCode) {
          throw new Error("Stage 3 sandbox testing is not configured; generated code cannot be marked successful.");
        }
        const testing = await options.testGeneratedCode({ ...job.data.payload, taskId: start.taskId }, output);
        output = { ...output, testing };
        const serializedOutput = JSON.stringify(output);
        if (Buffer.byteLength(serializedOutput, "utf8") > 256_000) {
          throw new Error("Generated code bundle and test results exceed the 256000-byte persistence limit.");
        }
      } else {
        throw new Error(`Unsupported task type: ${job.data.taskType}`);
      }
      const completedAt = new Date();
      const testingStatus = job.data.taskType === "code.generate" &&
        typeof output.testing === "object" && output.testing !== null &&
        "status" in output.testing && output.testing.status === "BLOCKED"
          ? "BLOCKED" as const
          : "SUCCEEDED" as const;
      await database.$transaction(async (tx) => {
        await tx.taskAttempt.update({
          where: { id: start.attemptId },
          data: {
            status: testingStatus === "SUCCEEDED" ? "SUCCEEDED" : "FAILED",
            finishedAt: completedAt,
            ...(testingStatus === "BLOCKED" ? { errorCode: "SANDBOX_TESTS_BLOCKED", errorMessage: "Generated code did not pass isolated sandbox tests." } : {})
          }
        });
        await tx.workflowRun.update({
          where: { id: start.workflowRunId },
          data: { status: testingStatus === "SUCCEEDED" ? "SUCCEEDED" : "FAILED", output: output as never, completedAt }
        });
        await tx.task.update({ where: { id: start.taskId }, data: { status: testingStatus } });
        await tx.taskStatusHistory.create({
          data: {
            taskId: start.taskId,
            fromStatus: "IN_PROGRESS",
            toStatus: testingStatus,
            note: testingStatus === "SUCCEEDED"
              ? (job.data.taskType === "code.generate" ? "Generated source passed isolated Stage 3 sandbox tests; bundle persisted for review." : "Prototype worker completed the bounded echo task.")
              : "Generated source was blocked by isolated Stage 3 sandbox testing; no production files were changed."
          }
        });
      });
      return { taskId: start.taskId, status: testingStatus, output };
    } catch (error) {
      const completedAt = new Date();
      const message = error instanceof Error ? error.message.slice(0, 1000) : "Unknown task execution error.";
      await database.$transaction(async (tx) => {
        await tx.taskAttempt.update({
          where: { id: start.attemptId },
          data: { status: "FAILED", finishedAt: completedAt, errorCode: "TASK_EXECUTION_FAILED", errorMessage: message }
        });
        await tx.workflowRun.update({
          where: { id: start.workflowRunId },
          data: { status: "FAILED", output: { error: message } as never, completedAt }
        });
        await tx.task.update({ where: { id: start.taskId }, data: { status: "FAILED" } });
        await tx.taskStatusHistory.create({
          data: { taskId: start.taskId, fromStatus: "IN_PROGRESS", toStatus: "FAILED", note: message }
        });
      });
      throw error;
    }
  };
}


export interface RequestTaskApprovalInput {
  taskId: string;
  requestedByUserId: string;
  reason: string;
}

export async function requestStudioTaskApproval(
  database: DatabaseClient,
  input: RequestTaskApprovalInput
): Promise<{ approvalId: string }> {
  if (input.reason.trim().length === 0) throw new Error("Approval reason is required.");
  return database.$transaction(async (tx) => {
    const task = await tx.task.findUnique({
      where: { id: input.taskId },
      select: { id: true, status: true }
    });
    if (!task) throw new Error("Task was not found.");
    if (!["READY", "QUEUED"].includes(task.status)) {
      throw new Error(`Task cannot enter approval from status ${task.status}.`);
    }
    const approval = await tx.approval.create({
      data: { taskId: task.id, requestedByUserId: input.requestedByUserId, reason: input.reason.trim() }
    });
    const moved = await tx.task.updateMany({
      where: { id: task.id, status: task.status },
      data: { status: "WAITING_APPROVAL" }
    });
    if (moved.count !== 1) throw new Error("Task state changed before approval could be requested.");
    await tx.taskStatusHistory.create({
      data: { taskId: task.id, fromStatus: task.status, toStatus: "WAITING_APPROVAL", note: input.reason.trim() }
    });
    await tx.auditEvent.create({
      data: {
        actorType: "USER",
        actorUserId: input.requestedByUserId,
        action: "task.approval.requested",
        entityType: "Approval",
        entityId: approval.id,
        metadata: { taskId: task.id, reason: input.reason.trim() }
      }
    });
    return { approvalId: approval.id };
  });
}

export interface DecideTaskApprovalInput {
  approvalId: string;
  decidedByUserId: string;
  decision: "APPROVED" | "REJECTED";
  decisionNote?: string;
}

export async function decideStudioTaskApproval(
  database: DatabaseClient,
  input: DecideTaskApprovalInput
): Promise<{ taskId: string; status: "READY" | "BLOCKED"; outboxEventId?: string }> {
  return database.$transaction(async (tx) => {
    const approval = await tx.approval.findUnique({
      where: { id: input.approvalId },
      include: { task: { select: { id: true, status: true } } }
    });
    if (!approval) throw new Error("Approval request was not found.");
    if (approval.status !== "PENDING") throw new Error("Approval request has already been decided.");
    if (approval.task.status !== "WAITING_APPROVAL") throw new Error("Task is not waiting for approval.");

    const nextStatus = input.decision === "APPROVED" ? "READY" : "BLOCKED";
    const decidedAt = new Date();
    const approvalUpdated = await tx.approval.updateMany({
      where: { id: approval.id, status: "PENDING" },
      data: {
        status: input.decision,
        decidedByUserId: input.decidedByUserId,
        decisionNote: input.decisionNote?.trim() || null,
        decidedAt
      }
    });
    if (approvalUpdated.count !== 1) throw new Error("Approval was decided by another request.");
    const taskUpdated = await tx.task.updateMany({
      where: { id: approval.task.id, status: "WAITING_APPROVAL" },
      data: { status: nextStatus }
    });
    if (taskUpdated.count !== 1) throw new Error("Task state changed before the approval decision was applied.");
    await tx.taskStatusHistory.create({
      data: {
        taskId: approval.task.id,
        fromStatus: "WAITING_APPROVAL",
        toStatus: nextStatus,
        note: input.decisionNote?.trim() || `Approval ${input.decision.toLowerCase()}.`
      }
    });
    await tx.auditEvent.create({
      data: {
        actorType: "USER",
        actorUserId: input.decidedByUserId,
        action: `task.approval.${input.decision.toLowerCase()}`,
        entityType: "Approval",
        entityId: approval.id,
        metadata: { taskId: approval.task.id, decisionNote: input.decisionNote?.trim() || null }
      }
    });

    if (input.decision === "REJECTED") return { taskId: approval.task.id, status: "BLOCKED" as const };

    const originalEvent = await tx.outboxEvent.findFirst({
      where: { aggregateType: "Task", aggregateId: approval.task.id, eventType: "studio.task.requested" },
      orderBy: { createdAt: "asc" },
      select: { payload: true }
    });
    if (!originalEvent) throw new Error("Original task outbox event is missing; task cannot be resumed safely.");
    const resumeEvent = await tx.outboxEvent.create({
      data: {
        eventKey: `task.resume:${approval.id}`,
        eventType: "studio.task.requested",
        aggregateType: "Task",
        aggregateId: approval.task.id,
        payload: originalEvent.payload as never
      },
      select: { id: true }
    });
    return { taskId: approval.task.id, status: "READY" as const, outboxEventId: resumeEvent.id };
  });
}
