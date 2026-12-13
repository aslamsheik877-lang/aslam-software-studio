import { createDatabaseClient } from "@aslam-studio/database";
import { listCompanyTasksViaMcp } from "@aslam-studio/mcp";
import { authorizeAgentToolCall, getCodingAgent } from "@aslam-studio/agents";
import {
  createStudioTaskQueue,
  createStudioTaskWorker
} from "@aslam-studio/queue";
import {
  createStudioTaskProcessor,
  defaultTaskTypeRegistry,
  dispatchPendingStudioTaskEvents
} from "@aslam-studio/task-workflow";
import { processPendingNotificationEvents } from "@aslam-studio/notifications";
import { createNotificationSenders, createPrismaNotificationStore } from "./notification-outbox.js";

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

  // Notification outbox: email and WhatsApp only. Providers are chosen from env;
  // routes never call them directly. With no keys this loop is a no-op.
  const notificationSenders = createNotificationSenders(process.env);
  const notificationStore = createPrismaNotificationStore(database);
  let notificationRunning = false;
  const notificationTimer = setInterval(async () => {
    if (notificationRunning) return;
    notificationRunning = true;
    try {
      const result = await processPendingNotificationEvents(notificationStore, notificationSenders);
      if (result.sent > 0 || result.failed > 0) {
        process.stdout.write(`Notifications: sent=${result.sent} failed=${result.failed}\n`);
      }
    } catch (error) {
      process.stderr.write(`Notification outbox failed: ${error instanceof Error ? error.message : "unknown error"}\n`);
    } finally {
      notificationRunning = false;
    }
  }, 2_000);

  // Step 6 E2E (opt-in): if MCP_URL + MCP_TOKEN are set, list tasks through MCP once at startup.
  // authorizeAgentToolCall is checked first; failure is logged, never fatal to the worker.
  const mcpUrl = process.env.MCP_URL; const mcpToken = process.env.MCP_TOKEN;
  if (mcpUrl && mcpToken) {
    const allowed = authorizeAgentToolCall(getCodingAgent("PROJECT_ARCHITECT"), "repository.read", "packages/mcp/src/tools.ts", ["packages/mcp/src/tools.ts"]);
    if (allowed) {
      void listCompanyTasksViaMcp(mcpUrl, mcpToken, { limit: 5 })
        .then(() => process.stdout.write("MCP E2E list-company-tasks: ok\n"))
        .catch((e: unknown) => process.stderr.write(`MCP E2E failed: ${e instanceof Error ? e.message : "unknown"}\n`));
    } else process.stderr.write("MCP E2E blocked by authorizeAgentToolCall.\n");
  }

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
    clearInterval(notificationTimer);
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
