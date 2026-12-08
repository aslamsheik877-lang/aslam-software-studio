import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createCodeRepairFixer,
  createLocalOllamaProvider,
  runCodeGenerationWorkflow,
  type CodeGenerationProvider,
  type CodeGenerationTask
} from "../src/index.js";

const plan = {
  summary: "A small accessible dashboard implementation.",
  implementationSteps: ["Create the dashboard component.", "Add accessible styling."],
  filePlan: [{ path: "apps/web/src/App.tsx", purpose: "Main dashboard UI." }],
  assumptions: [],
  risks: []
};

const implementation = {
  summary: "Generated the dashboard source file.",
  files: [{ path: "apps/web/src/App.tsx", content: "export default function App(){ return <main>Dashboard</main>; }" }],
  warnings: []
};

function createTask(overrides: Partial<CodeGenerationTask> = {}): CodeGenerationTask {
  return {
    taskId: "generation-task-001",
    title: "Customer dashboard",
    objective: "Generate a small customer dashboard.",
    implementationRole: "FRONTEND_DEVELOPER",
    sourcePaths: ["apps/web/src/App.tsx"],
    testPaths: ["tests/web/App.test.tsx"],
    acceptanceCriteria: ["Dashboard renders a heading."],
    outOfScope: ["No deployment or production integrations."],
    maxSteps: 4,
    maxRuntimeMs: 120_000,
    maxBudgetUsd: 0,
    requiresHumanApproval: true,
    requirementText: "Create a simple dashboard with a heading and a search input.",
    targetStack: "React and TypeScript",
    ...overrides
  };
}

function createProvider(
  contents: Record<string, unknown>[],
  overrides: Partial<Pick<CodeGenerationProvider, "provider" | "model" | "dataEgress">> = {},
  costUsd = 0
): CodeGenerationProvider {
  let index = 0;
  return {
    provider: overrides.provider ?? "test-local",
    model: overrides.model ?? "fixture-model",
    dataEgress: overrides.dataEgress ?? "LOCAL_ONLY",
    async generateStructured() {
      const content = contents[index++];
      if (!content) throw new Error("Unexpected model call.");
      return {
        provider: overrides.provider ?? "test-local",
        model: overrides.model ?? "fixture-model",
        content,
        costUsd
      };
    }
  };
}

test("generates a bounded plan and source files through an injected provider", async () => {
  const result = await runCodeGenerationWorkflow(createTask(), createProvider([plan, implementation]));
  assert.equal(result.status, "READY_FOR_TESTING");
  assert.equal(result.provider, "test-local");
  assert.equal(result.model, "fixture-model");
  assert.equal(result.attempts, 2);
  assert.equal(result.files.length, 1);
  assert.equal(result.files[0]?.path, "apps/web/src/App.tsx");
  assert.equal(result.files[0]?.content, implementation.files[0]?.content);
  assert.ok(result.files[0]!.bytes > 0);
  assert.equal(result.costUsd, 0);
});

test("retries one invalid structured response and then succeeds", async () => {
  const provider = createProvider([
    { summary: "invalid plan" },
    plan,
    implementation
  ]);
  const result = await runCodeGenerationWorkflow(createTask(), provider);
  assert.equal(result.attempts, 3);
});

test("retries a provider generation error within the configured attempt bound", async () => {
  let calls = 0;
  const provider: CodeGenerationProvider = {
    provider: "test-local",
    model: "fixture-model",
    dataEgress: "LOCAL_ONLY",
    async generateStructured() {
      calls++;
      if (calls === 1) throw new Error("Local Ollama did not return valid JSON.");
      return {
        provider: "test-local",
        model: "fixture-model",
        content: calls === 2 ? plan : implementation,
        costUsd: 0
      };
    }
  };

  const result = await runCodeGenerationWorkflow(createTask(), provider);
  assert.equal(result.status, "READY_FOR_TESTING");
  assert.equal(result.attempts, 3);
  assert.equal(calls, 3);
});

test("rejects unsafe or unapproved generated paths", async () => {
  const badImplementation = {
    summary: "Bad path",
    files: [{ path: "../escape.ts", content: "export {};" }]
  };
  await assert.rejects(
    runCodeGenerationWorkflow(
      createTask({ maxGenerationAttempts: 1 }),
      createProvider([plan, badImplementation])
    ),
    /path is unsafe or outside the architect-approved source paths/
  );
});

test("rejects duplicate files and file-directory conflicts", async () => {
  const duplicate = {
    summary: "Duplicate",
    files: [
      { path: "apps/web/src/App.tsx", content: "one" },
      { path: "apps/web/src/App.tsx", content: "two" }
    ]
  };
  await assert.rejects(
    runCodeGenerationWorkflow(createTask({ maxGenerationAttempts: 1 }), createProvider([plan, duplicate])),
    /duplicate path/
  );

  const conflictTask = createTask({
    sourcePaths: ["apps/web/src/component", "apps/web/src/component/App.tsx"],
    maxGenerationAttempts: 1
  });
  const conflictPlan = {
    ...plan,
    filePlan: [
      { path: "apps/web/src/component", purpose: "Conflicting file path." },
      { path: "apps/web/src/component/App.tsx", purpose: "Nested path." }
    ]
  };
  await assert.rejects(
    runCodeGenerationWorkflow(conflictTask, createProvider([conflictPlan, implementation])),
    /file\/directory conflict/
  );
});

test("rejects secret paths and private key material", async () => {
  const secretPathPlan = {
    ...plan,
    filePlan: [{ path: "apps/web/.env", purpose: "secret file" }]
  };
  await assert.rejects(
    runCodeGenerationWorkflow(createTask({ sourcePaths: ["apps/web/.env"], maxGenerationAttempts: 1 }), createProvider([secretPathPlan, implementation])),
    /Approved source paths must be unique safe paths/
  );

  const privateKey = {
    summary: "Contains key",
    files: [{ path: "apps/web/src/App.tsx", content: "-----BEGIN PRIVATE KEY-----" }]
  };
  await assert.rejects(
    runCodeGenerationWorkflow(createTask({ maxGenerationAttempts: 1 }), createProvider([plan, privateKey])),
    /secret material/
  );
});

test("enforces per-file and total generated byte limits", async () => {
  const tooLargeFile = {
    summary: "Large",
    files: [{ path: "apps/web/src/App.tsx", content: "x".repeat(1_025) }]
  };
  await assert.rejects(
    runCodeGenerationWorkflow(
      createTask({ maxGeneratedFileBytes: 1_024, maxGenerationAttempts: 1 }),
      createProvider([plan, tooLargeFile])
    ),
    /per-file byte limit/
  );

  const multiFileTask = createTask({
    sourcePaths: ["apps/web/src/App.tsx", "apps/web/src/Other.tsx"],
    maxGeneratedTotalBytes: 1_024,
    maxGenerationAttempts: 1
  });
  const multiFilePlan = {
    ...plan,
    filePlan: [
      { path: "apps/web/src/App.tsx", purpose: "Main app." },
      { path: "apps/web/src/Other.tsx", purpose: "Supporting component." }
    ]
  };
  const tooMuchTotal = {
    summary: "Too much",
    files: [
      { path: "apps/web/src/App.tsx", content: "a".repeat(600) },
      { path: "apps/web/src/Other.tsx", content: "b".repeat(600) }
    ]
  };
  await assert.rejects(
    runCodeGenerationWorkflow(multiFileTask, createProvider([multiFilePlan, tooMuchTotal])),
    /total byte limit/
  );
});

test("blocks external providers unless customer-data transfer is explicitly approved", async () => {
  let calls = 0;
  const external: CodeGenerationProvider = {
    provider: "hosted-test",
    model: "hosted-model",
    dataEgress: "EXTERNAL",
    async generateStructured() {
      calls++;
      return { provider: "hosted-test", model: "hosted-model", content: plan, costUsd: 0.01 };
    }
  };
  await assert.rejects(
    runCodeGenerationWorkflow(createTask(), external),
    /requires explicit approval/
  );
  assert.equal(calls, 0);
});

test("requires external provider cost reporting and enforces the task budget", async () => {
  const noCost: CodeGenerationProvider = {
    provider: "hosted-test",
    model: "hosted-model",
    dataEgress: "EXTERNAL",
    async generateStructured() {
      return { provider: "hosted-test", model: "hosted-model", content: plan };
    }
  };
  await assert.rejects(
    runCodeGenerationWorkflow(createTask({ externalProviderDataApproved: true }), noCost),
    /must report a finite non-negative cost/
  );

  const paid = createProvider([plan, implementation], {
    provider: "hosted-test",
    model: "hosted-model",
    dataEgress: "EXTERNAL"
  }, 0.02);
  await assert.rejects(
    runCodeGenerationWorkflow(
      createTask({ externalProviderDataApproved: true, maxBudgetUsd: 0.01 }),
      paid
    ),
    /exceeded the approved task budget/
  );
});

test("rejects provider identity mismatches", async () => {
  const mismatched: CodeGenerationProvider = {
    provider: "expected",
    model: "fixture-model",
    dataEgress: "LOCAL_ONLY",
    async generateStructured() {
      return { provider: "different", model: "fixture-model", content: plan, costUsd: 0 };
    }
  };
  await assert.rejects(runCodeGenerationWorkflow(createTask(), mismatched), /identity does not match/);
});

test("implementation cannot generate a file omitted from the architect-approved plan", async () => {
  const task = createTask({
    sourcePaths: ["apps/web/src/App.tsx", "apps/web/src/Other.tsx"],
    maxGenerationAttempts: 1
  });
  const restrictedPlan = {
    ...plan,
    filePlan: [{ path: "apps/web/src/App.tsx", purpose: "Only approved output file." }]
  };
  const outOfPlan = {
    summary: "Unexpected file",
    files: [{ path: "apps/web/src/Other.tsx", content: "export {};" }]
  };
  await assert.rejects(
    runCodeGenerationWorkflow(task, createProvider([restrictedPlan, outOfPlan])),
    /architect-approved source paths/
  );
});

test("rejects repository metadata and package-manager credential paths", async () => {
  for (const blockedPath of ["apps/web/.git/config", "apps/web/.npmrc", "apps/web/node_modules/pkg/index.js"]) {
    const blockedPlan = {
      ...plan,
      filePlan: [{ path: blockedPath, purpose: "must be blocked" }]
    };
    const task = createTask({ sourcePaths: [blockedPath], maxGenerationAttempts: 1 });
    await assert.rejects(
      runCodeGenerationWorkflow(task, createProvider([blockedPlan, implementation])),
      /Approved source paths must be unique safe paths/
    );
  }
});

test("cancellation stops waiting even if a provider ignores its AbortSignal", async () => {
  const controller = new AbortController();
  const ignoringProvider: CodeGenerationProvider = {
    provider: "test-local",
    model: "fixture-model",
    dataEgress: "LOCAL_ONLY",
    async generateStructured() {
      return new Promise<never>(() => undefined);
    }
  };
  const pending = runCodeGenerationWorkflow(createTask(), ignoringProvider, { signal: controller.signal });
  setTimeout(() => controller.abort(), 10);
  await assert.rejects(
    pending,
    (error: unknown) => error instanceof DOMException && error.name === "AbortError"
  );
});


test("rejects unknown provider data-egress classifications before sending requirements", async () => {
  let calls = 0;
  const invalid = {
    provider: "unknown",
    model: "unknown",
    dataEgress: "UNCLASSIFIED",
    async generateStructured() {
      calls++;
      return { provider: "unknown", model: "unknown", content: plan, costUsd: 0 };
    }
  } as unknown as CodeGenerationProvider;
  await assert.rejects(
    runCodeGenerationWorkflow(createTask(), invalid),
    /valid model provider identity, data-egress classification/
  );
  assert.equal(calls, 0);
});

test("rejects repository metadata in the approved task paths before model calls", async () => {
  let calls = 0;
  const provider: CodeGenerationProvider = {
    provider: "test-local",
    model: "fixture-model",
    dataEgress: "LOCAL_ONLY",
    async generateStructured() {
      calls++;
      return { provider: "test-local", model: "fixture-model", content: plan, costUsd: 0 };
    }
  };
  await assert.rejects(
    runCodeGenerationWorkflow(createTask({ sourcePaths: ["apps/web/.git/config"] }), provider),
    /Approved source paths must be unique safe paths/
  );
  assert.equal(calls, 0);
});


test("local Ollama adapter implements the provider-neutral generation contract", () => {
  const provider: CodeGenerationProvider = createLocalOllamaProvider({
    baseUrl: "http://localhost:11434",
    model: "qwen2.5:0.5b"
  }, async () => new Response(JSON.stringify({ message: { content: "{}" } }), { status: 200 }));
  assert.equal(provider.provider, "ollama-local");
  assert.equal(provider.dataEgress, "LOCAL_ONLY");
});


test("rejects invalid generation limits before calling the provider", async () => {
  const provider = createProvider([plan, implementation]);
  await assert.rejects(
    runCodeGenerationWorkflow(createTask({ maxGenerationAttempts: 3 }), provider),
    /maxGenerationAttempts must be 1 or 2/
  );
});


test("implementation prompt requires a complete non-empty summary and retries an omitted summary", async () => {
  const prompts: string[] = [];
  const responses = [
    plan,
    { files: implementation.files, warnings: [] },
    implementation
  ];
  const provider: CodeGenerationProvider = {
    provider: "test-local",
    model: "fixture-model",
    dataEgress: "LOCAL_ONLY",
    async generateStructured(request) {
      prompts.push(request.prompt);
      const content = responses.shift();
      assert.ok(content, "unexpected extra model call");
      return { provider: "test-local", model: "fixture-model", content, costUsd: 0 };
    }
  };

  const result = await runCodeGenerationWorkflow(createTask(), provider);
  assert.equal(result.status, "READY_FOR_TESTING");
  assert.equal(result.attempts, 3);
  assert.match(prompts[1] ?? "", /summary is mandatory/i);
  assert.match(prompts[1] ?? "", /1-2000 characters/i);
  assert.match(prompts[2] ?? "", /Implementation summary must contain 1-2000 characters/i);
  assert.ok(result.summary.length > 0);
});


test("AI repair fixer uses task context and returns only an approved changed source file", async () => {
  let captured = "";
  const provider: CodeGenerationProvider = {
    provider: "test-local",
    model: "fixture-model",
    dataEgress: "LOCAL_ONLY",
    async generateStructured(request) {
      captured = request.prompt;
      return {
        provider: "test-local",
        model: "fixture-model",
        content: { files: [{ path: "apps/web/src/App.tsx", content: "export default function App(){ return <main>Fixed</main>; }" }] },
        costUsd: 0
      };
    }
  };
  const fixer = createCodeRepairFixer(provider, createTask(), 0);
  const files = await fixer({
    files: implementation.files,
    testResult: { exitCode: 1, stdout: "assertion failed", stderr: "Expected Fixed", timedOut: false, cancelled: false },
    attempt: 1
  });
  assert.equal(files.length, 1);
  assert.equal(files[0]?.path, "apps/web/src/App.tsx");
  assert.match(captured, /Customer dashboard/);
  assert.match(captured, /Expected Fixed/);
});

test("AI repair fixer rejects paths outside the existing source bundle", async () => {
  const provider: CodeGenerationProvider = {
    provider: "test-local",
    model: "fixture-model",
    dataEgress: "LOCAL_ONLY",
    async generateStructured() {
      return {
        provider: "test-local",
        model: "fixture-model",
        content: { files: [{ path: ".env", content: "APP_SECRET=leak" }] },
        costUsd: 0
      };
    }
  };
  const fixer = createCodeRepairFixer(provider, createTask(), 0);
  const files = await fixer({
    files: implementation.files,
    testResult: { exitCode: 1, stdout: "", stderr: "failure", timedOut: false, cancelled: false },
    attempt: 1
  });
  assert.deepEqual(files, []);
});

test("AI repair fixer enforces external-data approval and remaining task budget", async () => {
  const external: CodeGenerationProvider = {
    provider: "test-external",
    model: "fixture-model",
    dataEgress: "EXTERNAL",
    async generateStructured() {
      throw new Error("must not be called");
    }
  };
  assert.throws(
    () => createCodeRepairFixer(external, createTask(), 0),
    /explicit customer-data transfer approval/
  );
  const local: CodeGenerationProvider = {
    provider: "test-local",
    model: "fixture-model",
    dataEgress: "LOCAL_ONLY",
    async generateStructured() {
      throw new Error("must not be called when budget is exhausted");
    }
  };
  const fixer = createCodeRepairFixer(local, createTask({ maxBudgetUsd: 0 }), 0.01);
  const files = await fixer({
    files: implementation.files,
    testResult: { exitCode: 1, stdout: "", stderr: "failure", timedOut: false, cancelled: false },
    attempt: 1
  });
  assert.deepEqual(files, []);
});
