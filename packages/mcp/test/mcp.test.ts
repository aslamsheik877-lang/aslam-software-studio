import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { schemas, inputSchemaFor } from "../src/tools.js";
import { extractBearerToken, hashMcpToken, canUseReadTool } from "../src/auth.js";
import { McpLimiter } from "../src/server.js";
import type { McpPrincipal } from "../src/types.js";
import { advertisedSchemaFor } from "../src/tools.js";
import { agentGate } from "../src/server.js";
import { authorizeAgentToolCall, getCodingAgent } from "@aslam-studio/agents";

// The owner accepted H1-H12 as the proposed replacement suite (not the original Section H,
// which does not exist in COMPATIBILITY-AUDIT.md). H13-H20 add rate/concurrency/gate hardening.

function principal(over: Partial<McpPrincipal> = {}): McpPrincipal {
  return {
    clientId: "11111111-1111-1111-1111-111111111111", clientSlug: "test", employeeId: null, agentRole: null,
    userId: null, roles: [], permissions: ["mcp:read"],
    grants: [
      { toolName: "company-status", requiresApproval: false },
      { toolName: "list-company-tasks", requiresApproval: false },
      { toolName: "get-task-details", requiresApproval: false },
      { toolName: "get-employee-status", requiresApproval: false },
      { toolName: "get-demo-status", requiresApproval: false },
      { toolName: "create-task", requiresApproval: true },
      { toolName: "update-task-status", requiresApproval: true }
    ],
    ...over
  };
}

test("H1 unknown token shape is rejected (too short / no bearer)", () => {
  assert.equal(extractBearerToken(undefined), null);
  assert.equal(extractBearerToken("Bearer short"), null);
  assert.equal(extractBearerToken("Basic abcdefghijklmnopqrstuvwxyz0123456789"), null);
  assert.ok(extractBearerToken("Bearer " + "a".repeat(48)));
});
test("H2 token hash is stable and not the token itself", () => {
  const t = "x".repeat(48);
  assert.equal(hashMcpToken(t), createHash("sha256").update(t).digest("hex"));
  assert.notEqual(hashMcpToken(t), t);
});
test("H3 strict schema rejects extra arguments", () => {
  const r = schemas.listCompanyTasks.safeParse({ unexpected: 1 });
  assert.equal(r.success, false);
  const ok = schemas.listCompanyTasks.safeParse({ limit: 5 });
  assert.equal(ok.success, true);
});
test("H4 bad UUID rejected", () => {
  assert.equal(schemas.getTaskDetails.safeParse({ taskId: "not-a-uuid" }).success, false);
  assert.equal(schemas.getTaskDetails.safeParse({ taskId: "11111111-1111-1111-1111-111111111111" }).success, true);
});
test("H5 limit is bounded 1..100", () => {
  assert.equal(schemas.listCompanyTasks.safeParse({ limit: 0 }).success, false);
  assert.equal(schemas.listCompanyTasks.safeParse({ limit: 101 }).success, false);
  assert.equal(schemas.listCompanyTasks.safeParse({ limit: 100 }).success, true);
});
test("H6 status enum is closed", () => {
  assert.equal(schemas.listCompanyTasks.safeParse({ status: "HACKED" }).success, false);
});
test("H7 read tool needs a DB grant", () => {
  const p = principal({ grants: [{ toolName: "company-status", requiresApproval: false }] });
  assert.equal(canUseReadTool(p, "company-status", "mcp:read"), true);
  assert.equal(canUseReadTool(p, "list-company-tasks", "mcp:read"), false);
});
test("H8 approval-gated grant does not count as read grant", () => {
  const p = principal({ grants: [{ toolName: "create-task", requiresApproval: true }] });
  assert.equal(canUseReadTool(p, "create-task", "mcp:write:request"), false);
});
test("H9 linked user without mcp:read permission is denied (defence in depth)", () => {
  const p = principal({ userId: "22222222-2222-2222-2222-222222222222", permissions: [] });
  assert.equal(canUseReadTool(p, "company-status", "mcp:read"), false);
});
test("H10 rate limiter rejects burst over limit", () => {
  const lim = new McpLimiter(2, 5);
  assert.equal(lim.tryAcquire("c1"), true);
  assert.equal(lim.tryAcquire("c1"), true);
  assert.equal(lim.tryAcquire("c1"), false);
});
test("H11 write schema requires idempotency key", () => {
  assert.equal(schemas.createTask.safeParse({ title: "Hello world" }).success, false);
  assert.equal(schemas.createTask.safeParse({ title: "Hello world", idempotencyKey: "key-12345678" }).success, true);
});
test("H12 every tool has a strict schema (no shell/file tools exist)", () => {
  for (const n of ["company-status","list-company-tasks","get-task-details","get-employee-status","get-demo-status","create-task","update-task-status"]) {
    assert.ok(inputSchemaFor(n), n);
  }
  assert.throws(() => inputSchemaFor("run-shell"));
  assert.throws(() => inputSchemaFor("write-file"));
});

test("H13 rate window refills after one minute", () => {
  const lim = new McpLimiter(1, 5);
  const t0 = 1_000_000;
  assert.equal(lim.tryAcquire("c1", t0), true);
  assert.equal(lim.tryAcquire("c1", t0 + 30_000), false);
  assert.equal(lim.tryAcquire("c1", t0 + 60_001), true);
});
test("H14 concurrency counter blocks over the cap and releases", () => {
  const lim = new McpLimiter(10, 2);
  assert.equal(lim.tryEnter(), true);
  assert.equal(lim.tryEnter(), true);
  assert.equal(lim.tryEnter(), false);
  assert.equal(lim.currentInFlight, 2);
  lim.leave();
  assert.equal(lim.tryEnter(), true);
  lim.leave(); lim.leave();
  assert.equal(lim.currentInFlight, 0);
});
test("H15 advertised schema accepts extras so the handler can audit the rejection", () => {
  const advertised = advertisedSchemaFor("get-task-details");
  assert.equal(advertised.safeParse({ taskId: "11111111-1111-1111-1111-111111111111", extra: 1 }).success, true);
  assert.equal(schemas.getTaskDetails.safeParse({ taskId: "11111111-1111-1111-1111-111111111111", extra: 1 }).success, false);
});
test("H16 agent gate allows MCP reads for every profile and blocks MCP writes", () => {
  for (const role of ["PROJECT_ARCHITECT","FRONTEND_DEVELOPER","BACKEND_DEVELOPER","MOBILE_DEVELOPER","QA_TESTER","BUG_FIXER","BUILD_RELEASE_ENGINEER"] as const) {
    assert.equal(authorizeAgentToolCall(getCodingAgent(role), "mcp.read"), true, role);
    assert.equal(authorizeAgentToolCall(getCodingAgent(role), "mcp.write"), false, role);
  }
});
test("H17 agent gate fails closed for unknown role and for path arguments", () => {
  assert.equal(agentGate(principal({ agentRole: "UNKNOWN_ROLE" }), "company-status"), false);
  assert.equal(agentGate(principal({ agentRole: "PROJECT_ARCHITECT" }), "company-status"), true);
  assert.equal(agentGate(principal({ agentRole: "PROJECT_ARCHITECT" }), "create-task"), false);
  assert.equal(authorizeAgentToolCall(getCodingAgent("PROJECT_ARCHITECT"), "mcp.read", "packages/mcp/src/tools.ts"), false);
});
test("H18 over-long bearer token is rejected", () => {
  assert.equal(extractBearerToken("Bearer " + "a".repeat(257)), null);
  assert.ok(extractBearerToken("Bearer " + "a".repeat(64)));
});
test("H19 client without a grant cannot use a tool at all", () => {
  const p = principal({ grants: [] });
  assert.equal(canUseReadTool(p, "company-status", "mcp:read"), false);
  assert.equal(agentGate(p, "company-status"), true, "gate is separate from the grant check");
});
test("H20 write grant marked requiresApproval is not usable as a read grant", () => {
  const p = principal({ grants: [{ toolName: "update-task-status", requiresApproval: true }] });
  assert.equal(canUseReadTool(p, "update-task-status", "mcp:write:request"), false);
  assert.equal(schemas.updateTaskStatus.safeParse({ taskId: "11111111-1111-1111-1111-111111111111", status: "SUCCEEDED", idempotencyKey: "key-12345678" }).success, true);
});
