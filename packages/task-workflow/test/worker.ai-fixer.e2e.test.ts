import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabaseClient } from "@aslam-studio/database";
import { createCodeRepairFixer, type CodeGenerationTask, type CodeGenerationProvider } from "@aslam-studio/agents";
import { createDockerSandboxRunner, runSandboxTestingFixingLoop } from "@aslam-studio/sandbox";
import { createStudioTaskQueue, createStudioTaskQueueEvents, createStudioTaskWorker } from "@aslam-studio/queue";
import { createStudioTaskProcessor, createStudioTaskWithOutbox, dispatchPendingStudioTaskEvents } from "../src/index.js";

const enabled = process.env.WORKER_AI_FIXER_E2E === "1";

function taskFor(taskId: string): CodeGenerationTask {
  return {
    taskId,
    title: "Worker AI fixer E2E",
    objective: "Repair the generated source using only the approved file.",
    implementationRole: "BACKEND_DEVELOPER",
    sourcePaths: ["src/app.js"],
    testPaths: [],
    acceptanceCriteria: ["The source matches the expected value."],
    outOfScope: ["No new files, dependencies, network access, or configuration changes."],
    maxSteps: 4,
    maxRuntimeMs: 30_000,
    maxBudgetUsd: 1,
    requiresHumanApproval: true,
    requirementText: "Make the source satisfy the sandbox assertion.",
    targetStack: "Node.js",
    maxGeneratedFiles: 1,
    maxGeneratedFileBytes: 4096,
    maxGeneratedTotalBytes: 4096
  };
}

function repairProvider(replacements: readonly string[]): CodeGenerationProvider {
  let calls = 0;
  return {
    provider: "deterministic-local-test",
    model: "repair-fixture",
    dataEgress: "LOCAL_ONLY",
    async generateStructured({ prompt }) {
      assert.match(prompt, /Expected value/);
      assert.match(prompt, /approvedExistingFiles/);
      const replacement = replacements[calls++];
      assert.ok(replacement, "worker must not request more repair attempts than configured");
      return {
        provider: "deterministic-local-test",
        model: "repair-fixture",
        costUsd: 0,
        content: { files: [{ path: "src/app.js", content: replacement }] }
      };
    }
  };
}

test("BullMQ worker invokes AI fixer after sandbox failure, retests in fresh Docker sandboxes, and persists repair history", {
  skip: !enabled,
  timeout: 240_000
}, async () => {
  const databaseUrl = process.env.DATABASE_URL;
  const redisUrl = process.env.REDIS_URL;
  const sandboxImage = process.env.SANDBOX_IMAGE;
  assert.ok(databaseUrl, "DATABASE_URL must be set");
  assert.ok(redisUrl, "REDIS_URL must be set");
  assert.ok(sandboxImage, "SANDBOX_IMAGE must be set");

  const database = createDatabaseClient(databaseUrl);
  const queueName = `aslam-ai-fixer-e2e-${randomUUID().replaceAll("-", "")}`;
  const queue = createStudioTaskQueue(redisUrl, { queueName, attempts: 1 });
  const events = createStudioTaskQueueEvents(redisUrl, queueName);
  const runner = createDockerSandboxRunner({ image: sandboxImage });
  const worker = createStudioTaskWorker(redisUrl, createStudioTaskProcessor(database, {
    generateCode: async (payload) => ({
      status: "READY_FOR_TESTING",
      taskId: String(payload.taskId),
      provider: "deterministic-generation-fixture",
      model: "fixture",
      costUsd: 0,
      files: [{ path: "src/app.js", content: "const value = 1;" }]
    }),
    testGeneratedCode: async (payload, generated) => {
      const files = generated.files as Array<{ path: string; content: string }>;
      const task = taskFor(String(payload.taskId));
      const replacements = payload.scenario === "blocked"
        ? ["const value = 2;", "const value = 3;"]
        : ["const value = 2;"];
      const fixer = createCodeRepairFixer(repairProvider(replacements), task, 0);
      const expected = payload.scenario === "blocked" ? 4 : 2;
      const result = await runSandboxTestingFixingLoop(runner, {
        tenantId: "aslam-studio",
        workspaceId: String(payload.taskId),
        files,
        testCommand: [
          "node", "--input-type=module", "-e",
          "import fs from 'node:fs'; const source = fs.readFileSync('src/app.js', 'utf8'); if (source.trim() !== 'const value = " + expected + ";') { console.error('Expected value " + expected + "'); process.exit(1); }"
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

  const createdIds: Array<{ taskId: string; eventId: string }> = [];
  try {
    await database.$connect();
    await events.waitUntilReady();
    await worker.waitUntilReady();

    for (const scenario of ["repaired", "blocked"] as const) {
      const created = await createStudioTaskWithOutbox(database, {
        idempotencyKey: `ai-fixer-${scenario}-${randomUUID().replaceAll("-", "")}`,
        title: `Worker AI fixer ${scenario}`,
        taskType: "code.generate",
        payload: {
          scenario,
          title: "Repair generated source",
          objective: "Use sandbox failure output to repair one approved source file.",
          implementationRole: "BACKEND_DEVELOPER",
          sourcePaths: ["src/app.js"],
          testPaths: [],
          acceptanceCriteria: ["Sandbox assertion passes."],
          outOfScope: ["No extra files or dependencies."],
          maxSteps: 4,
          maxRuntimeMs: 30_000,
          maxBudgetUsd: 1,
          requiresHumanApproval: true,
          requirementText: "Repair the generated source to satisfy the test.",
          targetStack: "Node.js"
        }
      });
      createdIds.push({ taskId: created.taskId, eventId: created.outboxEventId });

      const dispatched = await dispatchPendingStudioTaskEvents(database, queue, 5);
      assert.equal(dispatched.published, 1);
      const job = await queue.getJob(`task-${created.taskId}-${created.outboxEventId}`);
      assert.ok(job, "outbox dispatch must enqueue the worker job");
      const result = await job.waitUntilFinished(events, 120_000) as {
        status: string;
        output?: { testing?: { status?: string; testRuns?: number; fixAttempts?: number; history?: Array<{ exitCode: number }>; files?: Array<{ path: string; content: string }> } };
      };

      const expectedStatus = scenario === "repaired" ? "SUCCEEDED" : "BLOCKED";
      const expectedRuns = scenario === "repaired" ? 2 : 3;
      const expectedFixes = scenario === "repaired" ? 1 : 2;
      assert.equal(result.status, expectedStatus);
      assert.equal(result.output?.testing?.status, scenario === "repaired" ? "PASSED" : "BLOCKED");
      assert.equal(result.output?.testing?.testRuns, expectedRuns);
      assert.equal(result.output?.testing?.fixAttempts, expectedFixes);
      assert.equal(result.output?.testing?.history?.length, expectedRuns);
      assert.equal(result.output?.testing?.history?.[0]?.exitCode, 1);
      assert.equal(result.output?.testing?.files?.[0]?.path, "src/app.js");

      const persisted = await database.task.findUniqueOrThrow({
        where: { id: created.taskId },
        include: { attempts: true, workflowRuns: true, statusHistory: true }
      });
      const workflowOutput = persisted.workflowRuns[0]?.output as {
        testing?: { status?: string; testRuns?: number; fixAttempts?: number; history?: Array<{ exitCode: number }>; files?: Array<{ path: string; content: string }> };
      };
      assert.equal(persisted.status, expectedStatus);
      assert.equal(persisted.workflowRuns[0]?.status, scenario === "repaired" ? "SUCCEEDED" : "FAILED");
      assert.equal(workflowOutput.testing?.status, scenario === "repaired" ? "PASSED" : "BLOCKED");
      assert.equal(workflowOutput.testing?.fixAttempts, expectedFixes);
      assert.equal(workflowOutput.testing?.history?.length, expectedRuns);
      assert.equal(workflowOutput.testing?.history?.[0]?.exitCode, 1);
      assert.equal(persisted.attempts.length, 1);
      assert.equal(persisted.attempts[0]?.status, scenario === "repaired" ? "SUCCEEDED" : "FAILED");
      assert.ok(persisted.statusHistory.some((entry) => entry.toStatus === expectedStatus));
      if (scenario === "repaired") {
        assert.equal(workflowOutput.testing?.files?.[0]?.content, "const value = 2;");
        assert.equal(workflowOutput.testing?.history?.[1]?.exitCode, 0);
      } else {
        assert.equal(workflowOutput.testing?.history?.[1]?.exitCode, 1);
        assert.equal(workflowOutput.testing?.history?.[2]?.exitCode, 1);
      }
    }
  } finally {
    await worker.close();
    await events.close();
    for (const item of createdIds) {
      await database.outboxEvent.deleteMany({ where: { id: item.eventId } });
      await database.task.deleteMany({ where: { id: item.taskId } });
    }
    await queue.obliterate({ force: true });
    await queue.close();
    await database.$disconnect();
  }
});
