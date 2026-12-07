import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabaseClient } from "@aslam-studio/database";
import {
  createStudioTaskQueue,
  createStudioTaskQueueEvents,
  createStudioTaskWorker
} from "@aslam-studio/queue";
import {
  createStudioTaskProcessor,
  createStudioTaskWithOutbox,
  decideStudioTaskApproval,
  dispatchPendingStudioTaskEvents,
  requestStudioTaskApproval
} from "../src/index.js";

test("pauses a task for human approval and resumes it exactly once after approval", async () => {
  const databaseUrl = process.env.DATABASE_URL;
  const redisUrl = process.env.REDIS_URL;
  assert.ok(databaseUrl, "DATABASE_URL must be set by the test environment");
  assert.ok(redisUrl, "REDIS_URL must be set by the test environment");

  const database = createDatabaseClient(databaseUrl);
  const queueName = `aslam-approval-test-${randomUUID().replaceAll("-", "")}`;
  const queue = createStudioTaskQueue(redisUrl, { queueName });
  const events = createStudioTaskQueueEvents(redisUrl, queueName);
  const worker = createStudioTaskWorker(redisUrl, createStudioTaskProcessor(database), { queueName, concurrency: 1 });
  let taskId: string | undefined;
  let eventId: string | undefined;
  let userId: string | undefined;

  try {
    await database.$connect();
    const user = await database.user.create({
      data: { displayName: "Synthetic Approval Tester", email: `approval-${randomUUID()}@example.invalid` },
      select: { id: true }
    });
    userId = user.id;

    const created = await createStudioTaskWithOutbox(database, {
      idempotencyKey: `approval-${randomUUID().replaceAll("-", "")}`,
      title: "Task requiring human approval",
      taskType: "foundation.echo",
      payload: { message: "resume after approval", synthetic: true }
    });
    taskId = created.taskId;
    eventId = created.outboxEventId;

    const requested = await requestStudioTaskApproval(database, {
      taskId,
      requestedByUserId: userId,
      reason: "Synthetic acceptance gate."
    });

    const firstDispatch = await dispatchPendingStudioTaskEvents(database, queue);
    assert.equal(firstDispatch.published, 1);
    const firstJob = await queue.getJob(`task-${taskId}-${eventId}`);
    assert.ok(firstJob);
    const paused = await firstJob.waitUntilFinished(events, 20_000);
    assert.equal(paused.status, "WAITING_APPROVAL");

    const pausedTask = await database.task.findUniqueOrThrow({ where: { id: taskId } });
    assert.equal(pausedTask.status, "WAITING_APPROVAL");

    const decision = await decideStudioTaskApproval(database, {
      approvalId: requested.approvalId,
      decidedByUserId: userId,
      decision: "APPROVED",
      decisionNote: "Synthetic approval granted."
    });
    assert.equal(decision.status, "READY");
    assert.ok(decision.outboxEventId);

    const resumedDispatch = await dispatchPendingStudioTaskEvents(database, queue);
    assert.equal(resumedDispatch.published, 1);
    const resumedJob = await queue.getJob(`task-${taskId}-${decision.outboxEventId}`);
    assert.ok(resumedJob);
    const resumed = await resumedJob.waitUntilFinished(events, 20_000);
    assert.equal(resumed.status, "SUCCEEDED");

    const finalTask = await database.task.findUniqueOrThrow({
      where: { id: taskId },
      include: { approvals: true, attempts: true, statusHistory: true }
    });
    assert.equal(finalTask.status, "SUCCEEDED");
    assert.equal(finalTask.approvals[0]?.status, "APPROVED");
    assert.equal(finalTask.attempts.length, 1);
    assert.ok(finalTask.statusHistory.some((entry) => entry.toStatus === "WAITING_APPROVAL"));
    assert.ok(finalTask.statusHistory.some((entry) => entry.toStatus === "READY"));
    assert.ok(finalTask.statusHistory.some((entry) => entry.toStatus === "SUCCEEDED"));
    const approvalAudit = await database.auditEvent.findMany({
      where: { entityType: "Approval", entityId: requested.approvalId },
      select: { action: true }
    });
    assert.deepEqual(
      new Set(approvalAudit.map((entry) => entry.action)),
      new Set(["task.approval.requested", "task.approval.approved"])
    );
  } finally {
    await worker.close();
    await events.close();
    await queue.obliterate({ force: true });
    await queue.close();
    if (taskId) {
      await database.outboxEvent.deleteMany({ where: { aggregateId: taskId } });
      await database.task.deleteMany({ where: { id: taskId } });
    }
    if (userId) await database.user.deleteMany({ where: { id: userId } });
    await database.$disconnect();
  }
});


test("a rejected approval keeps a previously queued task blocked", async () => {
  const databaseUrl = process.env.DATABASE_URL;
  const redisUrl = process.env.REDIS_URL;
  assert.ok(databaseUrl, "DATABASE_URL must be set by the test environment");
  assert.ok(redisUrl, "REDIS_URL must be set by the test environment");

  const database = createDatabaseClient(databaseUrl);
  const queueName = `aslam-rejection-test-${randomUUID().replaceAll("-", "")}`;
  const queue = createStudioTaskQueue(redisUrl, { queueName });
  const events = createStudioTaskQueueEvents(redisUrl, queueName);
  const worker = createStudioTaskWorker(redisUrl, createStudioTaskProcessor(database), { queueName, concurrency: 1 });
  let taskId: string | undefined;
  let userId: string | undefined;

  try {
    await database.$connect();
    const user = await database.user.create({
      data: { displayName: "Synthetic Rejection Tester", email: `rejection-${randomUUID()}@example.invalid` },
      select: { id: true }
    });
    userId = user.id;

    const created = await createStudioTaskWithOutbox(database, {
      idempotencyKey: `rejection-${randomUUID().replaceAll("-", "")}`,
      title: "Task rejected by synthetic approval gate",
      taskType: "foundation.echo",
      payload: { shouldNotExecute: true }
    });
    taskId = created.taskId;

    const requested = await requestStudioTaskApproval(database, {
      taskId,
      requestedByUserId: userId,
      reason: "Synthetic rejection-path test."
    });
    const decision = await decideStudioTaskApproval(database, {
      approvalId: requested.approvalId,
      decidedByUserId: userId,
      decision: "REJECTED",
      decisionNote: "Rejected by automated test."
    });
    assert.equal(decision.status, "BLOCKED");

    const dispatch = await dispatchPendingStudioTaskEvents(database, queue);
    assert.equal(dispatch.published, 1);
    const job = await queue.getJob(`task-${taskId}-${created.outboxEventId}`);
    assert.ok(job);
    const result = await job.waitUntilFinished(events, 20_000);
    assert.equal(result.status, "BLOCKED");

    const persisted = await database.task.findUniqueOrThrow({
      where: { id: taskId },
      include: { attempts: true, approvals: true }
    });
    assert.equal(persisted.status, "BLOCKED");
    assert.equal(persisted.approvals[0]?.status, "REJECTED");
    assert.equal(persisted.attempts.length, 0);
  } finally {
    await worker.close();
    await events.close();
    await queue.obliterate({ force: true });
    await queue.close();
    if (taskId) {
      await database.outboxEvent.deleteMany({ where: { aggregateId: taskId } });
      await database.task.deleteMany({ where: { id: taskId } });
    }
    if (userId) await database.user.deleteMany({ where: { id: userId } });
    await database.$disconnect();
  }
});
