import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  createStudioTaskQueue,
  createStudioTaskQueueEvents,
  createStudioTaskWorker,
  enqueueStudioTask
} from "../src/index.js";

test("enqueues a task and processes it through a live Valkey-backed worker", async () => {
  const connectionString = process.env.REDIS_URL;
  assert.ok(connectionString, "REDIS_URL must be set by the test environment");

  const queueName = `aslam-queue-test-${randomUUID().replaceAll("-", "")}`;
  const queue = createStudioTaskQueue(connectionString, { queueName });
  const events = createStudioTaskQueueEvents(connectionString, queueName);
  const processed: string[] = [];
  const worker = createStudioTaskWorker(
    connectionString,
    async (job) => {
      processed.push(job.data.taskId);
      return { accepted: true, taskId: job.data.taskId };
    },
    { queueName, concurrency: 1 }
  );

  try {
    // Ensure the worker is consuming and QueueEvents is subscribed before enqueueing.
    await Promise.all([worker.waitUntilReady(), events.waitUntilReady()]);

    const taskId = randomUUID().replaceAll("-", "");
    const job = await enqueueStudioTask(queue, {
      taskId,
      taskType: "foundation-smoke-test",
      payload: { source: "automated-test" },
      requestedAt: new Date().toISOString()
    });
    const result = await job.waitUntilFinished(events, 15_000);
    assert.deepEqual(result, { accepted: true, taskId });
    assert.deepEqual(processed, [taskId]);
    assert.equal(job.id, `task-${taskId}`);
  } finally {
    await worker.close();
    await events.close();
    await queue.obliterate({ force: true });
    await queue.close();
  }
});

test("rejects unsafe task identifiers before enqueueing", async () => {
  const connectionString = process.env.REDIS_URL;
  assert.ok(connectionString, "REDIS_URL must be set by the test environment");

  const queueName = `aslam-queue-validation-${randomUUID().replaceAll("-", "")}`;
  const queue = createStudioTaskQueue(connectionString, { queueName });
  try {
    await assert.rejects(
      enqueueStudioTask(queue, {
        taskId: "unsafe:task:id",
        taskType: "validation",
        payload: {},
        requestedAt: new Date().toISOString()
      }),
      /taskId must contain only/
    );
  } finally {
    await queue.obliterate({ force: true });
    await queue.close();
  }
});
