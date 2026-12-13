import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { schemas, inputSchemaFor } from "../src/tools.js";
import { extractBearerToken, hashMcpToken, canUseReadTool } from "../src/auth.js";
import { McpLimiter } from "../src/server.js";
import type { McpPrincipal } from "../src/types.js";

// Section H equivalent: COMPATIBILITY-AUDIT.md has no Section H (verified). These 12 checks mirror the
// Step 5 work order requirements. Owner approval for exact Section H text is still pending — see docs.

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
