import { createDatabaseClient } from "@aslam-studio/database";
import {
  createCodeRepairFixer,
  createLocalOllamaProvider,
  runCodeGenerationWorkflow,
  type CodeGenerationTask
} from "@aslam-studio/agents";
import {
  createStudioTaskQueue,
  createStudioTaskWorker
} from "@aslam-studio/queue";
import { createDockerSandboxRunner, runSandboxTestingFixingLoop } from "@aslam-studio/sandbox";
import {
  createStudioTaskProcessor,
  dispatchPendingStudioTaskEvents
} from "@aslam-studio/task-workflow";

function requiredEnvironment(name: "DATABASE_URL" | "REDIS_URL" | "SANDBOX_IMAGE"): string {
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

function parseTestCommand(payload: Record<string, unknown>): string[] {
  const value = payload.testCommand;
  if (!Array.isArray(value) || value.length < 1 || value.length > 16 ||
      value.some((part) => typeof part !== "string" || part.length === 0 || part.length > 500)) {
    throw new Error("code.generate payload testCommand must be an explicit array of 1-16 bounded arguments.");
  }
  const command = value as string[];
  const npmTest = command[0] === "npm" && ["test", "run"].includes(command[1] ?? "");
  const nodeCheck = command[0] === "node" && command[1] === "--input-type=module" && command[2] === "-e";
  if (!npmTest && !nodeCheck) {
    throw new Error("Sandbox testCommand must use npm test/run or a bounded Node module check.");
  }
  return command;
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
    maxSteps: finiteNumber(payload, "maxSteps", 4, 12),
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
  const sandboxImage = requiredEnvironment("SANDBOX_IMAGE");
  const sandboxRunner = createDockerSandboxRunner({ image: sandboxImage });
  await database.$connect();

  const worker = createStudioTaskWorker(redisUrl, createStudioTaskProcessor(database, {
    generateCode: async (payload) => {
      const baseUrl = process.env.OLLAMA_BASE_URL;
      const model = process.env.OLLAMA_MODEL;
      if (!baseUrl || !model) {
        throw new Error("code.generate requires OLLAMA_BASE_URL and OLLAMA_MODEL; no hosted provider is enabled.");
      }
      const provider = createLocalOllamaProvider({ baseUrl, model, timeoutMs: 180_000, numPredict: 4_096 });
      const task = parseCodeGenerationTask(payload.taskId as string, payload);
      return await runCodeGenerationWorkflow(task, provider) as unknown as Record<string, unknown>;
    },
    testGeneratedCode: async (payload, generated) => {
      const files = generated.files;
      if (!Array.isArray(files) || files.length === 0 ||
          files.some((file) => typeof file !== "object" || file === null ||
            typeof (file as { path?: unknown }).path !== "string" ||
            typeof (file as { content?: unknown }).content !== "string")) {
        throw new Error("Generated bundle contains invalid source files; sandbox execution was refused.");
      }
      const safeFiles = files as Array<{ path: string; content: string }>;
      const testCommand = parseTestCommand(payload);
      const baseUrl = process.env.OLLAMA_BASE_URL;
      const model = process.env.OLLAMA_MODEL;
      if (!baseUrl || !model) {
        throw new Error("Stage 3 AI repair requires the explicitly configured local Ollama provider.");
      }
      const provider = createLocalOllamaProvider({ baseUrl, model, timeoutMs: 180_000, numPredict: 4_096 });
      const task = parseCodeGenerationTask(payload.taskId as string, payload);
      const initialCost = typeof generated.costUsd === "number" ? generated.costUsd : Number.NaN;
      const fixer = createCodeRepairFixer(provider, task, initialCost);
      const result = await runSandboxTestingFixingLoop(sandboxRunner, {
        tenantId: "aslam-studio",
        workspaceId: String(payload.taskId),
        files: safeFiles,
        testCommand,
        allowedFixPaths: safeFiles.map((file) => file.path),
        maxFixAttempts: 2
      }, fixer);
      return {
        status: result.status,
        testRuns: result.testRuns,
        fixAttempts: result.fixAttempts,
        blocker: result.blocker,
        history: result.history.map((run) => ({
          exitCode: run.exitCode,
          stdout: run.stdout,
          stderr: run.stderr,
          timedOut: run.timedOut,
          cancelled: run.cancelled,
          durationMs: run.durationMs
        })),
        files: result.files
      };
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
