import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabaseClient } from "@aslam-studio/database";
import {
  createLocalOllamaProvider,
  runCodeGenerationWorkflow,
  type CodeGenerationTask
} from "@aslam-studio/agents";
import { createDockerSandboxRunner, runSandboxTestingFixingLoop } from "@aslam-studio/sandbox";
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

const enabled = process.env.OLLAMA_LIVE_TEST === "1";

test("real Ollama generates source through BullMQ worker and persists it in PostgreSQL", { skip: !enabled, timeout: 420_000 }, async () => {
  const databaseUrl = process.env.DATABASE_URL;
  const redisUrl = process.env.REDIS_URL;
  const baseUrl = process.env.OLLAMA_BASE_URL ?? "http://localhost:11434";
  const model = process.env.OLLAMA_MODEL ?? "qwen2.5:1.5b";
  assert.ok(databaseUrl, "DATABASE_URL must be set");
  assert.ok(redisUrl, "REDIS_URL must be set");

  const database = createDatabaseClient(databaseUrl);
  const queueName = `aslam-live-codegen-${randomUUID().replaceAll("-", "")}`;
  const queue = createStudioTaskQueue(redisUrl, { queueName, attempts: 1 });
  const queueEvents = createStudioTaskQueueEvents(redisUrl, queueName);
  const provider = createLocalOllamaProvider({ baseUrl, model, timeoutMs: 180_000, numPredict: 768 });
  const sandboxRunner = createDockerSandboxRunner({ image: process.env.SANDBOX_IMAGE ?? "" });
  const worker = createStudioTaskWorker(redisUrl, createStudioTaskProcessor(database, {
    generateCode: async (payload) => {
      const task: CodeGenerationTask = {
        taskId: String(payload.taskId),
        title: String(payload.title),
        objective: String(payload.objective),
        implementationRole: payload.implementationRole as CodeGenerationTask["implementationRole"],
        sourcePaths: payload.sourcePaths as string[],
        testPaths: payload.testPaths as string[],
        acceptanceCriteria: payload.acceptanceCriteria as string[],
        outOfScope: payload.outOfScope as string[],
        maxSteps: Number(payload.maxSteps),
        maxRuntimeMs: Number(payload.maxRuntimeMs),
        maxBudgetUsd: Number(payload.maxBudgetUsd),
        requiresHumanApproval: payload.requiresHumanApproval === true,
        requirementText: String(payload.requirementText),
        targetStack: String(payload.targetStack),
        maxGeneratedFiles: 1,
        maxGeneratedFileBytes: 4096,
        maxGeneratedTotalBytes: 4096,
        maxGenerationAttempts: 2
      };
      return await runCodeGenerationWorkflow(task, provider) as unknown as Record<string, unknown>;
    },
    testGeneratedCode: async (payload, generated) => {
      const files = generated.files as Array<{ path: string; content: string }>;
      const tested = await runSandboxTestingFixingLoop(sandboxRunner, {
        tenantId: "aslam-studio",
        workspaceId: String(payload.taskId),
        files,
        testCommand: [
          "node", "--input-type=module", "-e",
          "import fs from 'node:fs'; const source = fs.readFileSync('apps/web/src/App.tsx', 'utf8'); if (!source.includes('Hello')) process.exit(1);"
        ],
        allowedFixPaths: files.map((file) => file.path),
        maxFixAttempts: 0
      });
      return {
        status: tested.status,
        testRuns: tested.testRuns,
        fixAttempts: tested.fixAttempts,
        blocker: tested.blocker,
        history: tested.history.map((run) => ({
          exitCode: run.exitCode, stdout: run.stdout, stderr: run.stderr,
          timedOut: run.timedOut, cancelled: run.cancelled, durationMs: run.durationMs
        }))
      };
    }
  }), { queueName, concurrency: 1 });

  const idempotencyKey = `ollama-e2e-${randomUUID().replaceAll("-", "")}`;
  let taskId: string | undefined;
  let eventId: string | undefined;
  try {
    await database.$connect();
    await queueEvents.waitUntilReady();
    await worker.waitUntilReady();

    const created = await createStudioTaskWithOutbox(database, {
      idempotencyKey,
      title: "Live Ollama worker code generation",
      taskType: "code.generate",
      payload: {
        title: "Minimal React heading",
        objective: "Generate one tiny React component.",
        implementationRole: "FRONTEND_DEVELOPER",
        sourcePaths: ["apps/web/src/App.tsx"],
        testPaths: ["apps/web/src/App.test.tsx"],
        acceptanceCriteria: ["The component renders a heading containing Hello."],
        outOfScope: ["No network calls, dependencies, deployment, or production integrations."],
        maxSteps: 4,
        maxRuntimeMs: 180_000,
        maxBudgetUsd: 0,
        requiresHumanApproval: true,
        requirementText: "Create a minimal React TypeScript component that renders a main element with an h1 whose text is Hello.",
        targetStack: "React with TypeScript",
        testCommand: [
          "node", "--input-type=module", "-e",
          "import fs from 'node:fs'; const source = fs.readFileSync('apps/web/src/App.tsx', 'utf8'); if (!source.includes('Hello')) process.exit(1);"
        ]
      }
    });
    taskId = created.taskId;
    eventId = created.outboxEventId;

    const dispatched = await dispatchPendingStudioTaskEvents(database, queue, 5);
    assert.equal(dispatched.published, 1);
    assert.equal(dispatched.failed, 0);

    const job = await queue.getJob(`task-${taskId}-${eventId}`);
    assert.ok(job, "outbox dispatch must create the BullMQ job");
    const result = await job.waitUntilFinished(queueEvents, 360_000) as {
      status?: string;
      output?: { status?: string; provider?: string; model?: string; files?: Array<{ path?: string; content?: string }>; testing?: { status?: string; testRuns?: number; fixAttempts?: number } };
    };

    assert.equal(result.status, "SUCCEEDED");
    assert.equal(result.output?.status, "READY_FOR_TESTING");
    assert.equal(result.output?.testing?.status, "PASSED");
    assert.equal(result.output?.testing?.testRuns, 1);
    assert.equal(result.output?.testing?.fixAttempts, 0);
    assert.equal(result.output?.provider, "ollama-local");
    assert.equal(result.output?.model, model);
    assert.ok(result.output?.files?.length === 1);
    assert.equal(result.output.files[0]?.path, "apps/web/src/App.tsx");
    assert.ok(result.output.files[0]?.content?.length);

    const taskRecord = await database.task.findUniqueOrThrow({ where: { id: taskId } });
    const workflow = await database.workflowRun.findFirstOrThrow({ where: { taskId } });
    assert.equal(taskRecord.status, "SUCCEEDED");
    assert.equal(workflow.status, "SUCCEEDED");
    const persisted = workflow.output as { status?: string; provider?: string; files?: Array<{ path?: string; content?: string }>; testing?: { status?: string } };
    assert.equal(persisted.status, "READY_FOR_TESTING");
    assert.equal(persisted.provider, "ollama-local");
    assert.equal(persisted.testing?.status, "PASSED");
    assert.equal(persisted.files?.[0]?.path, "apps/web/src/App.tsx");
    assert.ok(persisted.files?.[0]?.content);
  } finally {
    await worker.close();
    await queueEvents.close();
    if (eventId) await database.outboxEvent.deleteMany({ where: { id: eventId } });
    if (taskId) await database.task.deleteMany({ where: { id: taskId } });
    await queue.obliterate({ force: true });
    await queue.close();
    await database.$disconnect();
  }
});
