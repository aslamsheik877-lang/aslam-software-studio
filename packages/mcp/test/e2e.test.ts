import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { AddressInfo } from "node:net";
import { createMcpRuntime } from "../src/server.js";
import { connectMcpClient } from "../src/client.js";
import { authorizeAgentToolCall, getCodingAgent } from "@aslam-studio/agents";
import { hashMcpToken } from "../src/auth.js";
import type { McpPrincipal } from "../src/types.js";

// Full MCP end-to-end over a real loopback HTTP server + the real MCP client.
// The database is an in-memory fake, so no PostgreSQL is needed. This proves the
// protocol path (auth -> tools/list -> tools/call -> audit), rate limiting,
// concurrency, strict validation, the AI employee gate and idempotent writes.

const TOKEN = "e2e-token-" + "a".repeat(40);
const OTHER_TOKEN = "e2e-other-" + "b".repeat(40);

type Row = Record<string, unknown>;
type FakeState = {
  tasks: Row[]; employees: Row[]; demos: Row[]; pendingApprovals: number;
  auditEvents: Row[]; mcpToolCalls: Row[]; approvals: Row[];
  delayMs?: number;
};

function matches(row: Row, where: Record<string, unknown> | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, value]) => {
    if (value && typeof value === "object" && "in" in (value as Row)) {
      return ((value as { in: unknown[] }).in).includes(row[key]);
    }
    return row[key] === value;
  });
}

function fakeDb(state: FakeState, principalOverride: Partial<McpPrincipal> | null) {
  const db: Record<string, unknown> = {
    _state: state,
    task: {
      count: async ({ where }: { where?: Row }) => state.tasks.filter((t) => matches(t, where)).length,
      findMany: async ({ where, take }: { where?: Row; take?: number }) => {
        if (state.delayMs) await new Promise((r) => setTimeout(r, state.delayMs));
        const found = state.tasks.filter((t) => matches(t, where)).slice(0, take ?? 100);
        return found;
      },
      findUnique: async ({ where }: { where: Row; include?: unknown }) => {
        const t = state.tasks.find((row) => row.id === where.id || (where.idempotencyKey && row.idempotencyKey === where.idempotencyKey));
        if (!t) return null;
        return { ...t, description: t.description ?? null, project: null, assignedTo: null, statusHistory: [], attempts: [], approvals: [] };
      },
      create: async ({ data }: { data: Row }) => {
        const row = { ...data, id: `task-${state.tasks.length + 1}`, createdAt: new Date(), updatedAt: new Date(), projectId: null, assignedToEmployeeId: data.assignedToEmployeeId ?? null };
        state.tasks.push(row);
        return row;
      },
      update: async ({ where, data }: { where: Row; data: Row }) => {
        const row = state.tasks.find((t) => t.id === where.id)!;
        Object.assign(row, data);
        return row;
      }
    },
    employeeProfile: {
      count: async ({ where }: { where?: Row }) => state.employees.filter((e) => matches(e, where)).length,
      findUnique: async ({ where }: { where: Row }) => state.employees.find((e) => e.id === where.id) ?? null
    },
    demoWorkspace: {
      count: async ({ where }: { where?: Row }) => state.demos.filter((d) => matches(d, where)).length,
      findMany: async ({ where }: { where?: Row }) => state.demos.filter((d) => matches(d, where))
    },
    approval: { count: async () => state.pendingApprovals },
    taskStatusHistory: { create: async () => ({}) },
    mcpClient: {
      findUnique: async ({ where }: { where: Row }) => {
        if (where.tokenHash !== hashOf(TOKEN)) return null;
        return {
          id: "client-1", slug: "e2e", name: "E2E client", tokenHash: where.tokenHash, employeeId: null,
          status: "ACTIVE",
          grants: ["company-status","list-company-tasks","get-task-details","get-employee-status","get-demo-status","create-task","update-task-status"]
            .map((toolName) => ({ toolName, requiresApproval: toolName === "create-task" || toolName === "update-task-status", enabled: true })),
          employee: principalOverride ? { agentRole: principalOverride.agentRole ?? null, user: principalOverride.userId ? { id: principalOverride.userId, roles: [{ role: { key: "AGENT", permissions: (principalOverride.permissions ?? []).map((key) => ({ permission: { key } })) } }] } : null } : null
        };
      }
    },
    mcpToolCall: {
      create: async ({ data }: { data: Row }) => { state.mcpToolCalls.push({ ...data }); return data; },
      findFirst: async ({ where }: { where: Row }) => state.mcpToolCalls.find((c) => c.idempotencyKey === where.idempotencyKey && c.status === where.status) ?? null
    },
    mcpWriteApproval: {
      findUnique: async ({ where }: { where: Row }) => state.approvals.find((a) => a.idempotencyKey === where.idempotencyKey) ?? null,
      create: async ({ data }: { data: Row }) => { state.approvals.push({ ...data }); return data; }
    },
    auditEvent: { create: async ({ data }: { data: Row }) => { state.auditEvents.push({ ...data }); return data; } },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db)
  };
  return db;
}

function hashOf(token: string): string {
  return hashMcpToken(token);
}


async function start(state: FakeState, opts: { rateLimitPerMinute?: number; maxConcurrent?: number; principal?: Partial<McpPrincipal> | null } = {}) {
  const db = fakeDb(state, opts.principal ?? null);
  const runtime = createMcpRuntime({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    database: db as any,
    rateLimitPerMinute: opts.rateLimitPerMinute ?? 100,
    maxConcurrent: opts.maxConcurrent ?? 5,
    timeoutMs: 3000
  });
  const server: Server = createServer((req, res) => { void runtime.handler(req, res); });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return { runtime, server, url: `http://127.0.0.1:${port}/mcp`, close: () => new Promise<void>((r) => server.close(() => r())) };
}

function freshState(): FakeState {
  return {
    tasks: [
      { id: "11111111-1111-1111-1111-111111111111", title: "Ship MCP", status: "IN_PROGRESS", priority: "HIGH", assignedToEmployeeId: null, projectId: null, createdAt: new Date(), updatedAt: new Date() },
      { id: "22222222-2222-2222-2222-222222222222", title: "Write docs", status: "BACKLOG", priority: "NORMAL", assignedToEmployeeId: null, projectId: null, createdAt: new Date(), updatedAt: new Date() }
    ],
    employees: [{ id: "33333333-3333-3333-3333-333333333333", employeeCode: "AI-001", displayName: "Vikram Patel", jobTitle: "Lead Software Engineer", kind: "AI", status: "ACTIVE", agentRole: "PROJECT_ARCHITECT", department: null }],
    demos: [], pendingApprovals: 1, auditEvents: [], mcpToolCalls: [], approvals: []
  };
}

test("E2E: real HTTP + real MCP client serves tools and audits each call", async () => {
  const state = freshState();
  const app = await start(state);
  try {
    const mcp = await connectMcpClient(app.url, TOKEN);
    try {
      const tools = await mcp.listTools();
      const names = tools.map((t) => t.name).sort();
      assert.deepEqual(names, ["company-status","create-task","get-demo-status","get-employee-status","get-task-details","list-company-tasks","update-task-status"]);
      assert.ok(!names.includes("run-shell"));

      const res = await mcp.callTool("company-status", {}) as { content?: Array<{ text: string }>; isError?: boolean };
      assert.equal(res.isError, undefined);
      const body = JSON.parse(res.content![0]!.text) as Row;
      assert.equal(body.tasksInProgress, 1);
      assert.equal(body.pendingApprovals, 1);
      assert.equal(body.aiEmployees, 1);
      assert.equal(state.auditEvents.length, 1);
      assert.equal(state.mcpToolCalls.length, 1);
      assert.equal(state.mcpToolCalls[0]!.status, "SUCCEEDED");
      assert.equal(state.mcpToolCalls[0]!.toolName, "company-status");
      assert.equal(state.auditEvents[0]!.entityType, "mcp_tool_call");

      const list = await mcp.callTool("list-company-tasks", { limit: 10 }) as { content: Array<{ text: string }> };
      const listBody = JSON.parse(list.content[0]!.text) as { count: number };
      assert.equal(listBody.count, 2);
      assert.equal(state.mcpToolCalls.length, 2);
    } finally { await mcp.close(); }
  } finally { await app.close(); }
});

test("E2E: unknown argument and bad token are rejected", async () => {
  const state = freshState();
  const app = await start(state);
  try {
    const bad = await fetch(app.url, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + "z".repeat(48) }, body: "{}" });
    assert.equal(bad.status, 401);

    const mcp = await connectMcpClient(app.url, TOKEN);
    try {
      const res = await mcp.callTool("get-task-details", { taskId: "11111111-1111-1111-1111-111111111111", extra: "nope" }) as { isError?: boolean };
      assert.equal(res.isError, true);
      const rejected = state.mcpToolCalls.filter((c) => c.errorCode === "INVALID_ARGUMENTS");
      assert.equal(rejected.length, 1);
      const audit = state.auditEvents.filter((e) => (e.metadata as Row).status === "REJECTED");
      assert.equal(audit.length, 1);
    } finally { await mcp.close(); }
  } finally { await app.close(); }
});

test("E2E: rate limit returns 429 and concurrency limit rejects the second call", async () => {
  const state = freshState();
  const app = await start(state, { rateLimitPerMinute: 2, maxConcurrent: 5 });
  try {
    const statuses: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const r = await fetch(app.url, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` }, body: "{}" });
      statuses.push(r.status);
    }
    assert.deepEqual(statuses.slice(0, 2).some((s) => s === 429), false);
    assert.deepEqual(statuses.slice(2), [429, 429]);
    assert.equal(app.runtime.limiter.limits.perMinute, 2);
  } finally { await app.close(); }

  const slow = freshState(); slow.delayMs = 80;
  const app2 = await start(slow, { rateLimitPerMinute: 100, maxConcurrent: 1 });
  try {
    const mcp = await connectMcpClient(app2.url, TOKEN);
    try {
      const [a, b] = await Promise.all([
        mcp.callTool("list-company-tasks", { limit: 1 }) as Promise<{ isError?: boolean }>,
        mcp.callTool("list-company-tasks", { limit: 1 }) as Promise<{ isError?: boolean }>
      ]);
      const errors = [a, b].filter((r) => r.isError === true);
      assert.equal(errors.length, 1, "exactly one concurrent call must be rejected");
      const codes = slow.mcpToolCalls.map((c) => c.errorCode).filter(Boolean);
      assert.deepEqual(codes, ["CONCURRENCY_LIMIT"]);
      assert.equal(app2.runtime.limiter.currentInFlight, 0);
    } finally { await mcp.close(); }
  } finally { await app2.close(); }
});

test("E2E: write tool stays off without approval, then runs once per idempotency key", async () => {
  const state = freshState();
  const app = await start(state);
  const args = { title: "New MCP task", idempotencyKey: "idem-e2e-0001" };
  try {
    const mcp = await connectMcpClient(app.url, TOKEN);
    try {
      const first = await mcp.callTool("create-task", args) as { isError?: boolean };
      assert.equal(first.isError, true);
      assert.equal(state.approvals.length, 1);
      assert.equal(state.approvals[0]!.status, "PENDING");
      assert.equal(state.tasks.length, 2, "no task written before approval");

      state.approvals[0]!.status = "APPROVED";
      const second = await mcp.callTool("create-task", args) as { isError?: boolean; content: Array<{ text: string }> };
      assert.equal(second.isError, undefined);
      assert.equal(state.tasks.length, 3);

      const third = await mcp.callTool("create-task", args) as { content: Array<{ text: string }> };
      const body = JSON.parse(third.content[0]!.text) as { deduplicated: boolean };
      assert.equal(body.deduplicated, true);
      assert.equal(state.tasks.length, 3, "same idempotency key must not write twice");
    } finally { await mcp.close(); }
  } finally { await app.close(); }
});

test("E2E: AI employee gate blocks unknown roles and never allows MCP writes", async () => {
  assert.equal(authorizeAgentToolCall(getCodingAgent("PROJECT_ARCHITECT"), "mcp.read"), true);
  assert.equal(authorizeAgentToolCall(getCodingAgent("QA_TESTER"), "mcp.read"), true);
  assert.equal(authorizeAgentToolCall(getCodingAgent("PROJECT_ARCHITECT"), "mcp.read", "packages/mcp/src/tools.ts"), false);
  assert.equal(authorizeAgentToolCall(getCodingAgent("PROJECT_ARCHITECT"), "mcp.write"), false);
  assert.equal(authorizeAgentToolCall(getCodingAgent("BACKEND_DEVELOPER"), "mcp.write"), false);
  assert.equal(authorizeAgentToolCall(getCodingAgent("BUILD_RELEASE_ENGINEER"), "mcp.write"), false);

  // Unknown role must fail closed at the server, so no tool is usable.
  const state = freshState();
  const app = await start(state, { principal: { agentRole: "NOT_A_REAL_ROLE", userId: "44444444-4444-4444-4444-444444444444", permissions: ["task:read", "mcp:read"] } });
  try {
    const mcp = await connectMcpClient(app.url, TOKEN);
    try {
      const res = await mcp.callTool("company-status", {}) as { isError?: boolean; content: Array<{ text: string }> };
      assert.equal(res.isError, true);
      assert.match(res.content[0]!.text, /not authorized/i);
      assert.equal(state.mcpToolCalls[0]!.errorCode, "AGENT_NOT_AUTHORIZED");
    } finally { await mcp.close(); }
  } finally { await app.close(); }
});
