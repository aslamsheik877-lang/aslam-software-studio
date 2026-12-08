import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabaseClient } from "@aslam-studio/database";
import {
  createCodeRepairFixer,
  createLocalOllamaProvider,
  type CodeGenerationTask
} from "@aslam-studio/agents";
import { createDockerSandboxRunner, runSandboxTestingFixingLoop } from "@aslam-studio/sandbox";
import { createStudioTaskQueue, createStudioTaskQueueEvents, createStudioTaskWorker } from "@aslam-studio/queue";
import { createStudioTaskProcessor, createStudioTaskWithOutbox, dispatchPendingStudioTaskEvents } from "../src/index.js";

const enabled = process.env.OLLAMA_LIVE_TEST === "1";

test("real Ollama repairs a deliberately failing source through BullMQ, fresh Docker retest, and PostgreSQL persistence", {
  skip: !enabled,
  timeout: 420_000
}, async () => {
  const databaseUrl = process.env.DATABASE_URL;
  const redisUrl = process.env.REDIS_URL;
  const sandboxImage = process.env.SANDBOX_IMAGE;
  const baseUrl = process.env.OLLAMA_BASE_URL;
  const model = process.env.OLLAMA_MODEL;
  assert.ok(databaseUrl, "DATABASE_URL must be set");
  assert.ok(redisUrl, "REDIS_URL must be set");
  assert.ok(sandboxImage, "SANDBOX_IMAGE must be set");
  assert.ok(baseUrl, "OLLAMA_BASE_URL must be set; live test must never silently skip to a fixture");
  assert.ok(model, "OLLAMA_MODEL must be set; live test must never silently select another provider");

  const database = createDatabaseClient(databaseUrl);
  const queueName = `aslam-ollama-fixer-${randomUUID().replaceAll("-", "")}`;
  const queue = createStudioTaskQueue(redisUrl, { queueName, attempts: 1 });
  const events = createStudioTaskQueueEvents(redisUrl, queueName);
  const provider = createLocalOllamaProvider({ baseUrl, model, timeoutMs: 180_000, numPredict: 1_536 });
  const runner = createDockerSandboxRunner({ image: sandboxImage });
  const taskFor = (taskId: string): CodeGenerationTask => ({
    taskId,
    title: "Repair deliberately failing source",
    objective: "Change the existing source so its exported value is 2.",
    implementationRole: "BACKEND_DEVELOPER",
    sourcePaths: ["src/app.js"],
    testPaths: [],
    acceptanceCriteria: ["The source exports value 2."],
    outOfScope: ["Do not add files, dependencies, network access, or configuration changes."],
    maxSteps: 4,
    maxRuntimeMs: 180_000,
    maxBudgetUsd: 1,
    requiresHumanApproval: true,
    requirementText: "The existing src/app.js must contain exactly: const value = 2; export default value;. The sandbox test checks that the source contains 'const value = 2;'.",
    targetStack: "Node.js",
    maxGeneratedFiles: 1,
    maxGeneratedFileBytes: 4096,
    maxGeneratedTotalBytes: 4096
  });

  const worker = createStudioTaskWorker(redisUrl, createStudioTaskProcessor(database, {
    generateCode: async (payload) => ({
      status: "READY_FOR_TESTING",
      taskId: String(payload.taskId),
      provider: "deterministic-initial-source-fixture",
      model: "deliberately-broken-source",
      costUsd: 0,
      files: [{ path: "src/app.js", content: "const value = 1; export default value;" }]
    }),
    testGeneratedCode: async (payload, generated) => {
      const files = generated.files as Array<{ path: string; content: string }>;
      const fixer = createCodeRepairFixer(provider, taskFor(String(payload.taskId)), 0);
      const result = await runSandboxTestingFixingLoop(runner, {
        tenantId: "aslam-studio",
        workspaceId: String(payload.taskId),
        files,
        testCommand: [
          "node", "--input-type=module", "-e",
          "import fs from 'node:fs'; const source = fs.readFileSync('src/app.js', 'utf8'); if (!source.includes('const value = 2;')) { console.error('Expected value 2 in src/app.js'); process.exit(1); }"
        ],
        allowedFixPaths: ["src/app.js"],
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
  }), { queueName, concurrency: 1 });

  let taskId: string | undefined;
  let eventId: string | undefined;
  try {
    await database.$connect();
    await events.waitUntilReady();
    await worker.waitUntilReady();

    const created = await createStudioTaskWithOutbox(database, {
      idempotencyKey: `ollama-fixer-${randomUUID().replaceAll("-", "")}`,
      title: "Real Ollama AI fixer repair E2E",
      taskType: "code.generate",
      payload: {
        title: "Repair deliberately failing Node.js source",
        objective: "Use real local Ollama to repair src/app.js after sandbox failure.",
        implementationRole: "BACKEND_DEVELOPER",
        sourcePaths: ["src/app.js"],
        testPaths: [],
        acceptanceCriteria: ["Sandbox assertion passes after repair."],
        outOfScope: ["No extra files, dependencies, network access, or configuration changes."],
        maxSteps: 4,
        maxRuntimeMs: 180_000,
        maxBudgetUsd: 1,
        requiresHumanApproval: true,
        requirementText: "Repair src/app.js to define const value = 2; and export it as default.",
        targetStack: "Node.js"
      }
    });
    taskId = created.taskId;
    eventId = created.outboxEventId;

    const dispatched = await dispatchPendingStudioTaskEvents(database, queue, 5);
    assert.equal(dispatched.published, 1);
    assert.equal(dispatched.failed, 0);
    const job = await queue.getJob(`task-${taskId}-${eventId}`);
    assert.ok(job, "outbox dispatch must create the BullMQ worker job");

    const result = await job.waitUntilFinished(events, 360_000) as {
      status?: string;
      output?: {
        provider?: string;
        model?: string;
        files?: Array<{ path?: string; content?: string }>;
        testing?: {
          status?: string;
          testRuns?: number;
          fixAttempts?: number;
          history?: Array<{ exitCode?: number; stderr?: string }>;
          files?: Array<{ path?: string; content?: string }>;
        };
      };
    };

    assert.equal(result.status, "SUCCEEDED");
    assert.equal(result.output?.testing?.status, "PASSED");
    assert.equal(result.output?.testing?.testRuns, 2, "one failing run plus one fresh sandbox retest are required");
    assert.equal(result.output?.testing?.fixAttempts, 1, "the live model must supply one repair");
    assert.equal(result.output?.testing?.history?.length, 2);
    assert.equal(result.output?.testing?.history?.[0]?.exitCode, 1, "initial deliberately broken source must fail");
    assert.equal(result.output?.testing?.history?.[1]?.exitCode, 0, "repaired source must pass in the fresh sandbox");
    assert.equal(result.output?.provider, "deterministic-initial-source-fixture");
    assert.equal(result.output?.files?.[0]?.path, "src/app.js");
    assert.equal(result.output?.testing?.files?.[0]?.path, "src/app.js");
    assert.match(result.output?.testing?.files?.[0]?.content ?? "", /const value = 2;/);
    assert.doesNotMatch(result.output?.testing?.files?.[0]?.content ?? "", /const value = 1;/);

    const persisted = await database.task.findUniqueOrThrow({
      where: { id: taskId },
      include: { attempts: true, workflowRuns: true, statusHistory: true }
    });
    assert.equal(persisted.status, "SUCCEEDED");
    assert.equal(persisted.attempts.length, 1);
    assert.equal(persisted.attempts[0]?.status, "SUCCEEDED");
    assert.equal(persisted.workflowRuns.length, 1);
    assert.equal(persisted.workflowRuns[0]?.status, "SUCCEEDED");
    assert.ok(persisted.statusHistory.some((entry) => entry.toStatus === "SUCCEEDED"));

    const stored = persisted.workflowRuns[0]?.output as {
      testing?: {
        status?: string;
        testRuns?: number;
        fixAttempts?: number;
        history?: Array<{ exitCode?: number }>;
        files?: Array<{ path?: string; content?: string }>;
      };
    };
    assert.equal(stored.testing?.status, "PASSED");
    assert.equal(stored.testing?.testRuns, 2);
    assert.equal(stored.testing?.fixAttempts, 1);
    assert.equal(stored.testing?.history?.[0]?.exitCode, 1);
    assert.equal(stored.testing?.history?.[1]?.exitCode, 0);
    assert.equal(stored.testing?.files?.[0]?.path, "src/app.js");
    assert.match(stored.testing?.files?.[0]?.content ?? "", /const value = 2;/);
  } finally {
    await worker.close();
    await events.close();
    if (eventId) await database.outboxEvent.deleteMany({ where: { id: eventId } });
    if (taskId) await database.task.deleteMany({ where: { id: taskId } });
    await queue.obliterate({ force: true });
    await queue.close();
    await database.$disconnect();
  }
});
