import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { DatabaseClient } from "@aslam-studio/database";
import { createApiServer } from "../src/server.js";

// Auth is covered by existing DB-backed tests; here we stub authenticate indirectly
// by checking route behaviour with a fake DB whose session lookup returns a CEO.
// createApiServer calls database.authSession.findUnique — stub it.
const TASK_ID = "00000000-0000-4000-8000-000000000777";
async function withApi(handler: (url: string, cookie: string) => Promise<void>, perms: string[] = ["task:create", "task:read", "task:update", "task:approve"]) {
  const calls: string[] = [];
  const task = { id: TASK_ID, title: "Test task", status: "READY", priority: "NORMAL", createdAt: new Date(), description: null };
  const tx: Record<string, unknown> = {
        task: { create: async () => { calls.push("task.create"); return { id: TASK_ID }; }, findUnique: async (a?: { where?: { idempotencyKey?: string } }) => (a?.where?.idempotencyKey ? null : task), update: async () => ({ ...task, status: "QUEUED" }), findMany: async () => [task] },
    outboxEvent: { create: async () => { calls.push("outbox"); return { id: "e1" }; }, findUnique: async () => ({ id: "e1" }) },
    taskStatusHistory: { create: async () => { calls.push("history"); return {}; } },
    auditEvent: { create: async () => ({}) },
    approval: { create: async () => ({ id: "a1" }), findUnique: async () => null },
  };
  const db = {
    $transaction: async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx),
    $queryRaw: async () => [{ "?column?": 1 }],
    authSession: { findUnique: async () => ({ revokedAt: null, expiresAt: new Date(Date.now() + 1e6), user: { id: "u1", email: "ceo@test.local", displayName: "CEO", status: "ACTIVE", roles: [{ role: { key: "CEO", permissions: perms.map((key) => ({ permission: { key } })) } }], employeeProfile: null } }) },
    task: tx.task,
    auditEvent: tx.auditEvent,
  } as unknown as DatabaseClient;
  const server = createApiServer(db);
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  try { await handler(`http://127.0.0.1:${port}`, "aslam_session=tok"); } finally { await new Promise<void>((r) => server.close(() => r())); }
  return calls;
}
test("POST /tasks creates task + outbox in transaction", async () => {
  const calls = await withApi(async (url, cookie) => {
    const res = await fetch(`${url}/tasks`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ title: "Hello task", idempotencyKey: "key-12345678", taskType: "foundation.echo", payload: { x: 1 } }) });
    assert.equal(res.status, 201);
  });
  // createStudioTaskWithOutbox uses tx.task.create + outbox + history
  assert.ok(calls.includes("outbox"));
});
test("POST /tasks rejects without task:create permission", async () => {
  await withApi(async (url, cookie) => {
    const res = await fetch(`${url}/tasks`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ title: "Hello task", idempotencyKey: "key-12345678", payload: {} }) });
    assert.equal(res.status, 403);
  }, ["task:read"]);
});
test("GET /health works without auth", async () => {
  await withApi(async (url) => { const res = await fetch(`${url}/health`); assert.equal(res.status, 200); });
});
test("POST /tasks validates body", async () => {
  await withApi(async (url, cookie) => {
    const res = await fetch(`${url}/tasks`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ title: "x" }) });
    assert.equal(res.status, 400);
  });
});
