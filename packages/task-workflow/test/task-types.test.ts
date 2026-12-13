import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabaseClient } from "@aslam-studio/database";
import { createStudioTaskQueue, createStudioTaskWorker } from "@aslam-studio/queue";
import {
  UnsupportedTaskTypeError,
  createStudioTaskProcessor,
  createStudioTaskWithOutbox,
  defaultTaskTypeRegistry,
  dispatchPendingStudioTaskEvents,
  foundationEchoHandler,
  getTaskHandler
} from "../src/index.js";

// Unit-level registry checks (no database, no Redis).
test("default registry has foundation.echo first and echo behaviour is unchanged", async () => {
  assert.deepEqual([...defaultTaskTypeRegistry.keys()], ["foundation.echo"]);
  const handler = getTaskHandler(defaultTaskTypeRegistry, "foundation.echo");
  assert.equal(handler, foundationEchoHandler);
  const output = await handler({
    taskId: "task-1",
    title: "Echo me",
    attemptId: "attempt-1",
    workflowRunId: "run-1",
    taskType: "foundation.echo",
    payload: { hello: "world" }
  });
  assert.deepEqual(output, {
    accepted: true,
    taskId: "task-1",
    title: "Echo me",
    echo: { hello: "world" },
    executedBy: "foundation-worker"
  });
});

test("unknown task type raises UnsupportedTaskTypeError with UNSUPPORTED_TASK_TYPE code", () => {
  assert.throws(
    () => getTaskHandler(defaultTaskTypeRegistry, "no.such.type"),
    (error: unknown) => {
      assert.ok(error instanceof UnsupportedTaskTypeError);
      assert.equal((error as UnsupportedTaskTypeError).code, "UNSUPPORTED_TASK_TYPE");
      return true;
    }
  );
});

// Integration check (needs DATABASE_URL + REDIS_URL like the other tests in this package):
// echo succeeds, unknown type ends FAILED + UNSUPPORTED_TASK_TYPE, processor returns normally.
test("processor fails unknown task type as FAILED without throwing, echo still succeeds", async () => {
  const databaseUrl = process.env.DATABASE_URL;
  const redisUrl = process.env.REDIS_URL;
  assert.ok(databaseUrl, "DATABASE_URL must be set by the test environment");
  assert.ok(redisUrl, "REDIS_URL must be set by the test environment");

  const database = createDatabaseClient(databaseUrl);
  const queueName = `aslam-tasktypes-test-${randomUUID().replaceAll("-", "")}`;
  const queue = createStudioTaskQueue(redisUrl, { queueName, attempts: 1 });
  const worker = createStudioTaskWorker(
    redisUrl,
    createStudioTaskProcessor(database, { taskTypeRegistry: defaultTaskTypeRegistry }),
    { queueName, concurrency: 1 }
  );
  const ids: string[] = [];

  try {
    await database.$connect();

    const echo = await createStudioTaskWithOutbox(database, {
      idempotencyKey: `echo-${randomUUID().replaceAll("-", "")}`,
      title: "Registry echo test",
      taskType: "foundation.echo",
      payload: { ping: true }
    });
    ids.push(echo.taskId);
    const unknownTask = await createStudioTaskWithOutbox(database, {
      idempotencyKey: `unknown-${randomUUID().replaceAll("-", "")}`,
      title: "Registry unknown-type test",
      taskType: "no.such.type",
      payload: { ping: true }
    });
    ids.push(unknownTask.taskId);

    await dispatchPendingStudioTaskEvents(database, queue);

    // BullMQ dispatch is asynchronous, so wait for the terminal state instead of
    // reading once immediately (that race made this test flaky under CI load).
    const echoDeadline = Date.now() + 15_000;
    let echoRow = await database.task.findUniqueOrThrow({
      where: { id: echo.taskId },
      include: { attempts: true, workflowRuns: true }
    });
    while (echoRow.status !== "SUCCEEDED" && echoRow.status !== "FAILED" && Date.now() < echoDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      echoRow = await database.task.findUniqueOrThrow({
        where: { id: echo.taskId },
        include: { attempts: true, workflowRuns: true }
      });
    }
    assert.equal(echoRow.status, "SUCCEEDED");
    assert.equal(echoRow.attempts[0]?.status, "SUCCEEDED");

    const unknownRow = await database.task.findUniqueOrThrow({
      where: { id: unknownTask.taskId },
      include: { attempts: true, workflowRuns: true }
    });
    // Give the worker a moment: dispatch is async through BullMQ.
    const deadline = Date.now() + 15_000;
    let current = unknownRow;
    while (current.status !== "FAILED" && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      current = await database.task.findUniqueOrThrow({
        where: { id: unknownTask.taskId },
        include: { attempts: true, workflowRuns: true }
      });
    }
    assert.equal(current.status, "FAILED");
    assert.equal(current.attempts[0]?.status, "FAILED");
    assert.equal(current.attempts[0]?.errorCode, "UNSUPPORTED_TASK_TYPE");
    assert.equal(current.workflowRuns[0]?.status, "FAILED");
  } finally {
    await worker.close();
    await queue.obliterate({ force: true });
    await queue.close();
    if (ids.length > 0) {
      await database.outboxEvent.deleteMany({ where: { aggregateId: { in: ids } } });
      await database.task.deleteMany({ where: { id: { in: ids } } });
    }
    await database.$disconnect();
  }
});
