import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabaseClient } from "@aslam-studio/database";
import { createStudioTaskQueue } from "@aslam-studio/queue";
import { createStudioTaskWithOutbox, dispatchPendingStudioTaskEvents } from "../src/index.js";

test("creates a task and outbox event atomically, then safely dispatches it", async () => {
  const databaseUrl = process.env.DATABASE_URL;
  const redisUrl = process.env.REDIS_URL;
  assert.ok(databaseUrl, "DATABASE_URL must be set by the test environment");
  assert.ok(redisUrl, "REDIS_URL must be set by the test environment");

  const database = createDatabaseClient(databaseUrl);
  const queueName = `aslam-workflow-test-${randomUUID().replaceAll("-", "")}`;
  const queue = createStudioTaskQueue(redisUrl, { queueName });
  const idempotencyKey = `workflow-${randomUUID().replaceAll("-", "")}`;
  let taskId: string | undefined;
  let eventId: string | undefined;

  try {
    await database.$connect();
    const input = {
      idempotencyKey,
      title: "Synthetic workflow acceptance test",
      taskType: "foundation.echo",
      payload: { source: "automated-test", safe: true }
    };

    const [created, duplicate] = await Promise.all([
      createStudioTaskWithOutbox(database, input),
      createStudioTaskWithOutbox(database, input)
    ]);
    taskId = created.taskId;
    eventId = created.outboxEventId;
    assert.equal(duplicate.taskId, created.taskId);
    assert.equal(duplicate.outboxEventId, created.outboxEventId);
    assert.equal(Number(created.created) + Number(duplicate.created), 1);

    const beforeDispatch = await database.outboxEvent.findUniqueOrThrow({ where: { id: eventId } });
    assert.equal(beforeDispatch.status, "PENDING");

    const firstDispatch = await dispatchPendingStudioTaskEvents(database, queue);
    assert.deepEqual(firstDispatch, { published: 1, failed: 0, remaining: 0 });

    const queuedJob = await queue.getJob(`task-${taskId}-${eventId}`);
    assert.ok(queuedJob, "the outbox event must create a BullMQ job");
    assert.equal(queuedJob.data.taskId, taskId);
    assert.equal(queuedJob.data.taskType, "foundation.echo");

    const afterDispatch = await database.outboxEvent.findUniqueOrThrow({ where: { id: eventId } });
    assert.equal(afterDispatch.status, "PUBLISHED");

    const secondDispatch = await dispatchPendingStudioTaskEvents(database, queue);
    assert.deepEqual(secondDispatch, { published: 0, failed: 0, remaining: 0 });
  } finally {
    if (eventId) await database.outboxEvent.deleteMany({ where: { id: eventId } });
    if (taskId) await database.task.deleteMany({ where: { id: taskId } });
    await queue.obliterate({ force: true });
    await queue.close();
    await database.$disconnect();
  }
});
