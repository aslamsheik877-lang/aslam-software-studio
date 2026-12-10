import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CODING_AGENTS,
  authorizeAgentToolCall,
  canAgentReadPath,
  canAgentUseTool,
  canAgentWritePath,
  getCodingAgent,
  runDevelopmentWorkflow,
  validateAgentTaskContract,
  type AgentExecutor,
  type AgentTaskContract,
  type AgentWorkResult,
  type CodingAgentRole
} from "../src/index.js";

const task: AgentTaskContract = {
  taskId: "agent-task-0001",
  title: "Build a synthetic web form",
  objective: "Implement a small accessible form and verify its validation behavior.",
  implementationRole: "FRONTEND_DEVELOPER",
  sourcePaths: ["apps/web/src"],
  testPaths: ["tests/web-form.test.ts"],
  acceptanceCriteria: ["Form renders accessibly", "Validation errors are announced"],
  outOfScope: ["No API changes", "No deployment or external publishing"],
  maxSteps: 6,
  maxRuntimeMs: 10_000,
  maxBudgetUsd: 0,
  requiresHumanApproval: true
};

function workResult(role: CodingAgentRole, overrides: Partial<AgentWorkResult> = {}): AgentWorkResult {
  const agent = getCodingAgent(role);
  return {
    agentId: agent.agentId,
    role,
    status: "COMPLETED",
    summary: `${role} completed its synthetic step.`,
    changedPaths: [],
    findings: [],
    acceptancePassed: true,
    costUsd: 0,
    ...overrides
  };
}

function executor(
  role: CodingAgentRole,
  result: AgentWorkResult | ((input: Parameters<AgentExecutor>[0]) => Promise<AgentWorkResult>)
): AgentExecutor {
  return async (input) => typeof result === "function" ? result(input) : result;
}

test("registers exactly seven distinct coding-agent roles and no privileged release or secret access", () => {
  assert.equal(CODING_AGENTS.length, 7);
  assert.equal(new Set(CODING_AGENTS.map((agent) => agent.agentId)).size, 7);
  assert.deepEqual(
    new Set(CODING_AGENTS.map((agent) => agent.role)),
    new Set([
      "PROJECT_ARCHITECT",
      "FRONTEND_DEVELOPER",
      "BACKEND_DEVELOPER",
      "MOBILE_DEVELOPER",
      "QA_TESTER",
      "BUG_FIXER",
      "BUILD_RELEASE_ENGINEER"
    ])
  );
  for (const agent of CODING_AGENTS) {
    assert.equal(agent.permissions.includes("release:publish" as never), false);
    assert.equal(agent.permissions.includes("secrets:read" as never), false);
    assert.equal(agent.permissions.includes("approval:grant" as never), false);
  }
});

test("enforces role-specific repository scopes and blocks secret paths", () => {
  const frontend = getCodingAgent("FRONTEND_DEVELOPER");
  const qa = getCodingAgent("QA_TESTER");
  const bugFixer = getCodingAgent("BUG_FIXER");
  const release = getCodingAgent("BUILD_RELEASE_ENGINEER");

  assert.equal(canAgentWritePath(frontend, "apps/web/src/page.tsx", ["apps/web/src"]), true);
  assert.equal(canAgentWritePath(frontend, "apps/api/src/server.ts", ["apps/api/src"]), false);
  assert.equal(canAgentWritePath(frontend, "apps/web/src/../../api.ts", ["apps/web/src"]), false);
  assert.equal(canAgentReadPath(frontend, "apps/api/.env"), false);
  assert.equal(canAgentReadPath(frontend, "packages/api/secrets/provider.key"), false);
  assert.equal(canAgentReadPath(frontend, ".env.example"), true);
  assert.equal(canAgentWritePath(qa, "tests/web-form.test.ts", ["tests/web-form.test.ts"]), true);
  assert.equal(canAgentWritePath(qa, "apps/web/src/page.tsx", ["apps/web/src/page.tsx"]), false);
  assert.equal(canAgentWritePath(bugFixer, "apps/api/src/fix.ts", ["apps/api/src"]), true);
  assert.equal(canAgentWritePath(bugFixer, "apps/api/src/fix.ts", ["apps/web/src"]), false);
  assert.equal(canAgentUseTool(release, "build.run"), true);
  assert.equal(canAgentUseTool(release, "release.publish"), false);
});

test("authorizes tool calls before execution using role and task scope", () => {
  const architect = getCodingAgent("PROJECT_ARCHITECT");
  const frontend = getCodingAgent("FRONTEND_DEVELOPER");
  const qa = getCodingAgent("QA_TESTER");
  const release = getCodingAgent("BUILD_RELEASE_ENGINEER");

  assert.equal(authorizeAgentToolCall(architect, "task.plan"), true);
  assert.equal(authorizeAgentToolCall(architect, "repository.write.scoped", "docs/architecture/plan.md", ["docs/architecture"]), false);
  assert.equal(authorizeAgentToolCall(frontend, "repository.read", "apps/web/src/page.tsx", ["apps/web/src"]), true);
  assert.equal(authorizeAgentToolCall(frontend, "repository.read", "apps/api/src/server.ts", ["apps/web/src"]), false);
  assert.equal(authorizeAgentToolCall(frontend, "repository.write.scoped", "apps/web/src/page.tsx", ["apps/web/src"]), true);
  assert.equal(authorizeAgentToolCall(frontend, "repository.write.scoped", "apps/api/src/server.ts", ["apps/api/src"]), false);
  assert.equal(authorizeAgentToolCall(frontend, "repository.read", "apps/web/.env", ["apps/web"]), false);
  assert.equal(authorizeAgentToolCall(qa, "test.run", "tests/web.test.ts", ["tests/web.test.ts"]), true);
  assert.equal(authorizeAgentToolCall(qa, "test.run", "tests/other.test.ts", ["tests/web.test.ts"]), false);
  assert.equal(authorizeAgentToolCall(qa, "test.write.scoped", "tests/web.test.ts", ["tests/web.test.ts"]), true);
  assert.equal(authorizeAgentToolCall(qa, "test.write.scoped", "apps/web/src/page.tsx", ["apps/web/src/page.tsx"]), false);
  assert.equal(authorizeAgentToolCall(release, "build.run"), true);
  assert.equal(authorizeAgentToolCall(release, "release.prepare"), true);
  assert.equal(authorizeAgentToolCall(release, "release.publish"), false);
});

test("runs architecture, implementation, independent QA and build preparation in order", async () => {
  const order: CodingAgentRole[] = [];
  const executors = {
    PROJECT_ARCHITECT: executor("PROJECT_ARCHITECT", async () => {
      order.push("PROJECT_ARCHITECT");
      return workResult("PROJECT_ARCHITECT");
    }),
    FRONTEND_DEVELOPER: executor("FRONTEND_DEVELOPER", async () => {
      order.push("FRONTEND_DEVELOPER");
      return workResult("FRONTEND_DEVELOPER", { changedPaths: ["apps/web/src/page.tsx"] });
    }),
    QA_TESTER: executor("QA_TESTER", async () => {
      order.push("QA_TESTER");
      return workResult("QA_TESTER", { changedPaths: ["tests/web-form.test.ts"] });
    }),
    BUILD_RELEASE_ENGINEER: executor("BUILD_RELEASE_ENGINEER", async () => {
      order.push("BUILD_RELEASE_ENGINEER");
      return workResult("BUILD_RELEASE_ENGINEER", { summary: "Build passed; release prepared for human review." });
    })
  };

  const result = await runDevelopmentWorkflow(task, executors);
  assert.equal(result.status, "READY_FOR_HUMAN_APPROVAL");
  assert.equal(result.stepsExecuted, 4);
  assert.equal(result.handoffs, 3);
  assert.deepEqual(order, [
    "PROJECT_ARCHITECT",
    "FRONTEND_DEVELOPER",
    "QA_TESTER",
    "BUILD_RELEASE_ENGINEER"
  ]);
});

test("routes failed QA findings through a separate bug fixer and independent QA retest", async () => {
  const order: CodingAgentRole[] = [];
  let qaRuns = 0;
  const executors = {
    PROJECT_ARCHITECT: executor("PROJECT_ARCHITECT", workResult("PROJECT_ARCHITECT")),
    FRONTEND_DEVELOPER: executor("FRONTEND_DEVELOPER", workResult("FRONTEND_DEVELOPER", {
      changedPaths: ["apps/web/src/page.tsx"]
    })),
    QA_TESTER: executor("QA_TESTER", async () => {
      order.push("QA_TESTER");
      qaRuns++;
      return qaRuns === 1
        ? workResult("QA_TESTER", { status: "BLOCKED", acceptancePassed: false, findings: ["Missing invalid-input test."] })
        : workResult("QA_TESTER", { findings: ["Retest passed."] });
    }),
    BUG_FIXER: executor("BUG_FIXER", async () => {
      order.push("BUG_FIXER");
      return workResult("BUG_FIXER", { changedPaths: ["apps/web/src/page.tsx"] });
    }),
    BUILD_RELEASE_ENGINEER: executor("BUILD_RELEASE_ENGINEER", workResult("BUILD_RELEASE_ENGINEER"))
  };

  const result = await runDevelopmentWorkflow(task, executors);
  assert.equal(result.status, "READY_FOR_HUMAN_APPROVAL");
  assert.equal(result.stepsExecuted, 6);
  assert.deepEqual(order, ["QA_TESTER", "BUG_FIXER", "QA_TESTER"]);
});

test("blocks release preparation when independent QA still fails after one fix cycle", async () => {
  let releaseCalled = false;
  const executors = {
    PROJECT_ARCHITECT: executor("PROJECT_ARCHITECT", workResult("PROJECT_ARCHITECT")),
    FRONTEND_DEVELOPER: executor("FRONTEND_DEVELOPER", workResult("FRONTEND_DEVELOPER", {
      changedPaths: ["apps/web/src/page.tsx"]
    })),
    QA_TESTER: executor("QA_TESTER", workResult("QA_TESTER", {
      status: "BLOCKED", acceptancePassed: false, findings: ["Acceptance criteria not met."]
    })),
    BUG_FIXER: executor("BUG_FIXER", workResult("BUG_FIXER", {
      changedPaths: ["apps/web/src/page.tsx"]
    })),
    BUILD_RELEASE_ENGINEER: executor("BUILD_RELEASE_ENGINEER", async () => {
      releaseCalled = true;
      return workResult("BUILD_RELEASE_ENGINEER");
    })
  };

  const result = await runDevelopmentWorkflow(task, executors);
  assert.equal(result.status, "BLOCKED");
  assert.equal(result.blocker, "Independent QA did not approve the corrected implementation.");
  assert.equal(releaseCalled, false);
});

test("rejects out-of-scope changes and non-zero work beyond the approved budget", async () => {
  const outOfScope = {
    PROJECT_ARCHITECT: executor("PROJECT_ARCHITECT", workResult("PROJECT_ARCHITECT")),
    FRONTEND_DEVELOPER: executor("FRONTEND_DEVELOPER", workResult("FRONTEND_DEVELOPER", {
      changedPaths: ["apps/api/src/unauthorized.ts"]
    }))
  };
  await assert.rejects(runDevelopmentWorkflow(task, outOfScope), /out-of-scope write/);

  const overBudget = {
    ...outOfScope,
    FRONTEND_DEVELOPER: executor("FRONTEND_DEVELOPER", workResult("FRONTEND_DEVELOPER", {
      changedPaths: ["apps/web/src/page.tsx"],
      costUsd: 0.01
    }))
  };
  await assert.rejects(runDevelopmentWorkflow(task, overBudget), /exceeded its approved budget/);
});

test("requires human approval and explicit safe task boundaries", () => {
  assert.throws(() => validateAgentTaskContract({ ...task, requiresHumanApproval: false }), /Human approval is mandatory/);
  assert.throws(() => validateAgentTaskContract({ ...task, sourcePaths: ["apps/web/../../.env"] }), /cannot write source path/);
});

test("aborts an executor when the total workflow runtime expires", async () => {
  const shortTask = { ...task, maxRuntimeMs: 1_000 };
  const executors = {
    PROJECT_ARCHITECT: executor("PROJECT_ARCHITECT", async ({ signal }) => new Promise<AgentWorkResult>((resolve) => {
      signal.addEventListener("abort", () => resolve(workResult("PROJECT_ARCHITECT")), { once: true });
    }))
  };
  await assert.rejects(runDevelopmentWorkflow(shortTask, executors), /exceeded the remaining workflow runtime/);
});
