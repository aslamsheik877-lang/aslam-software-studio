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
  createTaskTypeRegistry,
  dispatchPendingStudioTaskEvents,
  foundationEchoHandler
} from "../src/index.js";

// First execution uses a registered handler that fails transiently, so the
// retry path is exercised without relying on an unregistered task type.
const retryRegistry = createTaskTypeRegistry([
  { taskType: "foundation.echo", handler: foundationEchoHandler },
  {
    taskType: "foundation.transient_failure",
    handler: async () => {
      throw new Error("Synthetic transient failure.");
    }
  }
]);

test("retries a transient worker failure and persists each attempt", async () => {
  const databaseUrl = process.env.DATABASE_URL;
  const redisUrl = process.env.REDIS_URL;
  assert.ok(databaseUrl, "DATABASE_URL must be set by the test environment");
  assert.ok(redisUrl, "REDIS_URL must be set by the test environment");

  const database = createDatabaseClient(databaseUrl);
  const queueName = `aslam-retry-test-${randomUUID().replaceAll("-", "")}`;
  const queue = createStudioTaskQueue(redisUrl, { queueName, attempts: 3, backoffDelayMs: 100 });
  const events = createStudioTaskQueueEvents(redisUrl, queueName);
  const processor = createStudioTaskProcessor(database, { taskTypeRegistry: retryRegistry });
  let executionCount = 0;
  const worker = createStudioTaskWorker(redisUrl, async (job) => {
    if (executionCount++ === 0) {
      const originalTaskType = job.data.taskType;
      job.data.taskType = "foundation.transient_failure";
      try {
        return await processor(job);
      } catch (error) {
        job.data.taskType = originalTaskType;
        throw error;
      }
    }
    return processor(job);
  }, { queueName, concurrency: 1 });
  let taskId: string | undefined;

  try {
    await database.$connect();
    const created = await createStudioTaskWithOutbox(database, {
      idempotencyKey: `retry-${randomUUID().replaceAll("-", "")}`,
      title: "Synthetic retry and recovery test",
      taskType: "foundation.echo",
      payload: { retry: true, synthetic: true }
    });
    taskId = created.taskId;

    const dispatch = await dispatchPendingStudioTaskEvents(database, queue);
    assert.equal(dispatch.published, 1);
    const job = await queue.getJob(`task-${taskId}-${created.outboxEventId}`);
    assert.ok(job);
    const result = await job.waitUntilFinished(events, 20_000);
    assert.equal(result.status, "SUCCEEDED");

    const persisted = await database.task.findUniqueOrThrow({
      where: { id: taskId },
      include: { attempts: { orderBy: { attemptNumber: "asc" } }, workflowRuns: { orderBy: { createdAt: "asc" } } }
    });
    assert.equal(persisted.status, "SUCCEEDED");
    assert.equal(persisted.attempts.length, 2);
    assert.deepEqual(persisted.attempts.map((attempt) => attempt.status), ["FAILED", "SUCCEEDED"]);
    assert.equal(persisted.workflowRuns.length, 2);
    assert.deepEqual(persisted.workflowRuns.map((run) => run.status), ["FAILED", "SUCCEEDED"]);
  } finally {
    await worker.close();
    await events.close();
    await queue.obliterate({ force: true });
    await queue.close();
    if (taskId) {
      await database.outboxEvent.deleteMany({ where: { aggregateId: taskId } });
      await database.task.deleteMany({ where: { id: taskId } });
    }
    await database.$disconnect();
  }
});
