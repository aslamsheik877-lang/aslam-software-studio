import { createDatabaseClient } from "@aslam-studio/database";
import {
  createStudioTaskQueue,
  createStudioTaskWorker
} from "@aslam-studio/queue";
import {
  createStudioTaskProcessor,
  defaultTaskTypeRegistry,
  dispatchPendingStudioTaskEvents
} from "@aslam-studio/task-workflow";

function requiredEnvironment(name: "DATABASE_URL" | "REDIS_URL"): string {
  const value = process.env[name];
  if (!value || value.trim().length === 0) throw new Error(`${name} is required.`);
  return value;
}

async function main(): Promise<void> {
  const database = createDatabaseClient(requiredEnvironment("DATABASE_URL"));
  const redisUrl = requiredEnvironment("REDIS_URL");
  const queue = createStudioTaskQueue(redisUrl);
  await database.$connect();

  const worker = createStudioTaskWorker(redisUrl, createStudioTaskProcessor(database, { taskTypeRegistry: defaultTaskTypeRegistry }), {
    concurrency: 2
  });

  let dispatchRunning = false;
  const dispatchTimer = setInterval(async () => {
    if (dispatchRunning) return;
    dispatchRunning = true;
    try {
      await dispatchPendingStudioTaskEvents(database, queue, 25);
    } catch (error) {
      process.stderr.write(`Outbox dispatch failed: ${error instanceof Error ? error.message : "unknown error"}\n`);
    } finally {
      dispatchRunning = false;
    }
  }, 2_000);

  worker.on("error", (error) => {
    process.stderr.write(`Task worker error: ${error.message}\n`);
  });
  process.stdout.write(`ASLAM SOFTWARE STUDIO task worker started. Task types: ${[...defaultTaskTypeRegistry.keys()].join(", ")}\n`);

  let stopping = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    process.stdout.write(`Received ${signal}; shutting down task worker.\n`);
    clearInterval(dispatchTimer);
    await worker.close();
    await queue.close();
    await database.$disconnect();
  };
  process.once("SIGINT", () => void shutdown("SIGINT").then(() => { process.exitCode = 0; }));
  process.once("SIGTERM", () => void shutdown("SIGTERM").then(() => { process.exitCode = 0; }));
}

main().catch((error: unknown) => {
  process.stderr.write(`Unable to start task worker: ${error instanceof Error ? error.stack ?? error.message : "unknown error"}\n`);
  process.exitCode = 1;
});
