import assert from "node:assert/strict";
import { test } from "node:test";
import {
  runSandboxTestingFixingLoop,
  type SandboxCommandRunner
} from "../src/testing-fixing-loop.js";
import type { SandboxRunResult } from "../src/index.js";

const source = [{ path: "src/app.js", content: "const value = 1;" }];
const baseResult: SandboxRunResult = {
  tenantId: "tenant-test",
  workspaceId: "workspace-test",
  containerName: "aslam-sbx-test",
  exitCode: 0,
  stdout: "tests passed",
  stderr: "",
  timedOut: false,
  cancelled: false,
  durationMs: 25
};

function runnerFor(results: SandboxRunResult[]): SandboxCommandRunner {
  let index = 0;
  return {
    async run(input) {
      assert.equal(input.tenantId, "tenant-test");
      assert.equal(input.workspaceId, "workspace-test");
      assert.deepEqual(input.command, ["npm", "test", "--", "--run"]);
      return { ...results[Math.min(index++, results.length - 1)]! };
    }
  };
}

const input = {
  tenantId: "tenant-test",
  workspaceId: "workspace-test",
  files: source,
  testCommand: ["npm", "test", "--", "--run"],
  allowedFixPaths: ["src/app.js"],
  maxFixAttempts: 1
};

test("returns PASSED when the first isolated test run succeeds", async () => {
  const result = await runSandboxTestingFixingLoop(runnerFor([baseResult]), input);
  assert.equal(result.status, "PASSED");
  assert.equal(result.testRuns, 1);
  assert.equal(result.fixAttempts, 0);
  assert.equal(result.history[0]?.exitCode, 0);
});

test("runs a bounded fix and retests in a fresh sandbox execution", async () => {
  const failed = { ...baseResult, exitCode: 1, stdout: "", stderr: "Expected 2, received 1" };
  const result = await runSandboxTestingFixingLoop(
    runnerFor([failed, baseResult]),
    input,
    async ({ files, testResult, attempt }) => {
      assert.equal(testResult.exitCode, 1);
      assert.equal(attempt, 1);
      return [{ ...files[0]!, content: "const value = 2;" }];
    }
  );
  assert.equal(result.status, "PASSED");
  assert.equal(result.testRuns, 2);
  assert.equal(result.fixAttempts, 1);
  assert.equal(result.files[0]?.content, "const value = 2;");
});

test("blocks after the configured repair limit instead of looping indefinitely", async () => {
  const failed = { ...baseResult, exitCode: 1, stdout: "", stderr: "still failing" };
  const result = await runSandboxTestingFixingLoop(
    runnerFor([failed, failed]),
    input,
    async ({ files }) => files
  );
  assert.equal(result.status, "BLOCKED");
  assert.equal(result.testRuns, 2);
  assert.equal(result.fixAttempts, 1);
  assert.match(result.blocker ?? "", /no approved repair cycle remains/);
});

test("blocks on sandbox timeout without asking the fixer to bypass the timeout", async () => {
  const timedOut = { ...baseResult, exitCode: 124, timedOut: true, stderr: "timeout" };
  let fixerCalled = false;
  const result = await runSandboxTestingFixingLoop(
    runnerFor([timedOut]),
    input,
    async ({ files }) => { fixerCalled = true; return files; }
  );
  assert.equal(result.status, "BLOCKED");
  assert.equal(fixerCalled, false);
  assert.match(result.blocker ?? "", /timed out/);
});

test("rejects a fixer that attempts to change a path outside the explicit allowlist", async () => {
  const failed = { ...baseResult, exitCode: 1 };
  await assert.rejects(
    runSandboxTestingFixingLoop(
      runnerFor([failed]),
      input,
      async () => [{ path: ".env", content: "LEAK=1" }]
    ),
    /outside the approved fix allowlist/
  );
});

test("rejects repair limits above the hard maximum before running Docker", async () => {
  let calls = 0;
  const runner: SandboxCommandRunner = {
    async run() { calls++; return baseResult; }
  };
  await assert.rejects(
    runSandboxTestingFixingLoop(runner, { ...input, maxFixAttempts: 3 }),
    /between 0 and 2/
  );
  assert.equal(calls, 0);
});
