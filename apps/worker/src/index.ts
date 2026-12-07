import { createDatabaseClient } from "@aslam-studio/database";
import {
  createLocalOllamaProvider,
  runCodeGenerationWorkflow,
  type CodeGenerationTask
} from "@aslam-studio/agents";
import {
  createStudioTaskQueue,
  createStudioTaskWorker
} from "@aslam-studio/queue";
import {
  createStudioTaskProcessor,
  dispatchPendingStudioTaskEvents
} from "@aslam-studio/task-workflow";

function requiredEnvironment(name: "DATABASE_URL" | "REDIS_URL"): string {
  const value = process.env[name];
  if (!value || value.trim().length === 0) throw new Error(`${name} is required.`);
  return value;
}

function requiredString(payload: Record<string, unknown>, key: string, maxLength: number): string {
  const value = payload[key];
  if (typeof value !== "string" || value.trim().length === 0 || value.length > maxLength) {
    throw new Error(`code.generate payload field ${key} must be a non-empty string of at most ${maxLength} characters.`);
  }
  return value;
}

function stringArray(payload: Record<string, unknown>, key: string, maxItems: number): string[] {
  const value = payload[key];
  if (!Array.isArray(value) || value.length > maxItems ||
      value.some((item) => typeof item !== "string" || item.length > 500)) {
    throw new Error(`code.generate payload field ${key} must be an array of at most ${maxItems} short strings.`);
  }
  return value as string[];
}

function finiteNumber(payload: Record<string, unknown>, key: string, minimum: number, maximum: number): number {
  const value = payload[key];
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum) {
    throw new Error(`code.generate payload field ${key} is outside its permitted numeric range.`);
  }
  return value;
}

function parseCodeGenerationTask(taskId: string, payload: Record<string, unknown>): CodeGenerationTask {
  const role = payload.implementationRole;
  if (role !== "FRONTEND_DEVELOPER" && role !== "BACKEND_DEVELOPER" && role !== "MOBILE_DEVELOPER") {
    throw new Error("code.generate payload implementationRole is not an allowed implementation role.");
  }
  if (typeof payload.requiresHumanApproval !== "boolean") {
    throw new Error("code.generate payload requiresHumanApproval must be a boolean.");
  }
  return {
    taskId,
    title: requiredString(payload, "title", 200),
    objective: requiredString(payload, "objective", 2_000),
    implementationRole: role,
    sourcePaths: stringArray(payload, "sourcePaths", 100),
    testPaths: stringArray(payload, "testPaths", 100),
    acceptanceCriteria: stringArray(payload, "acceptanceCriteria", 20),
    outOfScope: stringArray(payload, "outOfScope", 20),
    maxSteps: finiteNumber(payload, "maxSteps", 1, 100),
    maxRuntimeMs: finiteNumber(payload, "maxRuntimeMs", 1_000, 180_000),
    maxBudgetUsd: finiteNumber(payload, "maxBudgetUsd", 0, 100),
    requiresHumanApproval: payload.requiresHumanApproval,
    requirementText: requiredString(payload, "requirementText", 20_000),
    targetStack: requiredString(payload, "targetStack", 500),
    ...(typeof payload.externalProviderDataApproved === "boolean"
      ? { externalProviderDataApproved: payload.externalProviderDataApproved }
      : {}),
    ...(typeof payload.maxGeneratedFiles === "number" ? { maxGeneratedFiles: payload.maxGeneratedFiles } : {}),
    ...(typeof payload.maxGeneratedFileBytes === "number" ? { maxGeneratedFileBytes: payload.maxGeneratedFileBytes } : {}),
    ...(typeof payload.maxGeneratedTotalBytes === "number" ? { maxGeneratedTotalBytes: payload.maxGeneratedTotalBytes } : {}),
    ...(typeof payload.maxGenerationAttempts === "number" ? { maxGenerationAttempts: payload.maxGenerationAttempts } : {})
  };
}

async function main(): Promise<void> {
  const database = createDatabaseClient(requiredEnvironment("DATABASE_URL"));
  const redisUrl = requiredEnvironment("REDIS_URL");
  const queue = createStudioTaskQueue(redisUrl);
  await database.$connect();

  const worker = createStudioTaskWorker(redisUrl, createStudioTaskProcessor(database, {
    generateCode: async (payload) => {
      const baseUrl = process.env.OLLAMA_BASE_URL;
      const model = process.env.OLLAMA_MODEL;
      if (!baseUrl || !model) {
        throw new Error("code.generate requires OLLAMA_BASE_URL and OLLAMA_MODEL; no hosted provider is enabled.");
      }
      const provider = createLocalOllamaProvider({ baseUrl, model, timeoutMs: 180_000 });
      const task = parseCodeGenerationTask(payload.taskId as string, payload);
      return await runCodeGenerationWorkflow(task, provider) as unknown as Record<string, unknown>;
    }
  }), {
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
  process.stdout.write("ASLAM SOFTWARE STUDIO task worker started.\n");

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
