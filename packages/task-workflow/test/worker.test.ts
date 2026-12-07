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
  dispatchPendingStudioTaskEvents
} from "../src/index.js";

test("dispatches a persisted synthetic task and stores worker output and history", async () => {
  const databaseUrl = process.env.DATABASE_URL;
  const redisUrl = process.env.REDIS_URL;
  assert.ok(databaseUrl, "DATABASE_URL must be set by the test environment");
  assert.ok(redisUrl, "REDIS_URL must be set by the test environment");

  const database = createDatabaseClient(databaseUrl);
  const queueName = `aslam-worker-test-${randomUUID().replaceAll("-", "")}`;
  const queue = createStudioTaskQueue(redisUrl, { queueName });
  const events = createStudioTaskQueueEvents(redisUrl, queueName);
  const worker = createStudioTaskWorker(redisUrl, createStudioTaskProcessor(database), { queueName, concurrency: 1 });
  let taskId: string | undefined;
  let eventId: string | undefined;

  try {
    await database.$connect();
    const created = await createStudioTaskWithOutbox(database, {
      idempotencyKey: `worker-${randomUUID().replaceAll("-", "")}`,
      title: "Synthetic worker execution",
      taskType: "foundation.echo",
      payload: { message: "hello studio", synthetic: true }
    });
    taskId = created.taskId;
    eventId = created.outboxEventId;

    const dispatch = await dispatchPendingStudioTaskEvents(database, queue);
    assert.equal(dispatch.published, 1);
    const job = await queue.getJob(`task-${taskId}-${eventId}`);
    assert.ok(job);
    const result = await job.waitUntilFinished(events, 20_000);
    assert.equal(result.status, "SUCCEEDED");
    assert.equal(result.taskId, taskId);

    const persisted = await database.task.findUniqueOrThrow({
      where: { id: taskId },
      include: { attempts: true, statusHistory: true, workflowRuns: true }
    });
    assert.equal(persisted.status, "SUCCEEDED");
    assert.equal(persisted.attempts.length, 1);
    assert.equal(persisted.attempts[0]?.status, "SUCCEEDED");
    assert.equal(persisted.workflowRuns.length, 1);
    assert.equal(persisted.workflowRuns[0]?.status, "SUCCEEDED");
    assert.ok(persisted.workflowRuns[0]?.output);
    assert.ok(persisted.statusHistory.some((entry) => entry.toStatus === "IN_PROGRESS"));
    assert.ok(persisted.statusHistory.some((entry) => entry.toStatus === "SUCCEEDED"));
  } finally {
    await worker.close();
    await events.close();
    await queue.obliterate({ force: true });
    await queue.close();
    if (eventId) await database.outboxEvent.deleteMany({ where: { id: eventId } });
    if (taskId) await database.task.deleteMany({ where: { id: taskId } });
    await database.$disconnect();
  }
});
