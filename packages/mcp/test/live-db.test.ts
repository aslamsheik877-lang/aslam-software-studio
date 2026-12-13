import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createDatabaseClient, type DatabaseClient } from "@aslam-studio/database";
import { createMcpRuntime } from "../src/server.js";
import { connectMcpClient } from "../src/client.js";

// Live PostgreSQL integration test. Runs only when DATABASE_URL is set, which is
// true in CI (disposable postgres service). Proves the real Prisma models, grants,
// audit rows, and the approval-gated write path against a migrated database.

const connectionString = process.env.DATABASE_URL;
const skip = !connectionString;

test("live DB: read tools, audit rows and approval-gated write against PostgreSQL", { skip, timeout: 60_000 }, async () => {
  const db: DatabaseClient = createDatabaseClient(connectionString!);
  const slug = `test-mcp-${Date.now()}-${randomBytes(3).toString("hex")}`;
  const token = randomBytes(32).toString("base64url");
  const idempotencyKey = `mcp-live-${randomBytes(6).toString("hex")}`;
  let clientId = "";
  const startedAt = new Date();
  try {
    await db.$connect();
    const client = await db.mcpClient.create({ data: { slug, name: "Live test client", tokenHash: createHash("sha256").update(token).digest("hex") } });
    clientId = client.id;
    for (const toolName of ["company-status", "list-company-tasks", "create-task"]) {
      await db.mcpToolGrant.create({ data: { clientId, toolName, requiresApproval: toolName === "create-task", enabled: true } });
    }

    const runtime = createMcpRuntime({ database: db, rateLimitPerMinute: 100, maxConcurrent: 5, timeoutMs: 15_000 });
    const server = createServer((req, res) => { void runtime.handler(req, res); });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
    try {
      const mcp = await connectMcpClient(url, token);
      try {
        const tools = await mcp.listTools();
        assert.deepEqual(tools.map((t) => t.name).sort(), ["company-status", "create-task", "list-company-tasks"]);

        const status = await mcp.callTool("company-status", {}) as { isError?: boolean; content: Array<{ text: string }> };
        assert.equal(status.isError, undefined);
        const body = JSON.parse(status.content[0]!.text) as { aiEmployees: number; tasksOpen: number };
        assert.equal(typeof body.aiEmployees, "number");
        assert.equal(typeof body.tasksOpen, "number");

        const calls = await db.mcpToolCall.findMany({ where: { clientId }, orderBy: { createdAt: "asc" } });
        assert.equal(calls.length, 1);
        assert.equal(calls[0]!.status, "SUCCEEDED");
        assert.equal(calls[0]!.effect, "READ_ONLY");
        const audits = await db.auditEvent.findMany({ where: { entityType: "mcp_tool_call", entityId: "company-status", actorType: "SYSTEM" }, orderBy: { createdAt: "desc" }, take: 1 });
        assert.equal(audits.length, 1);

        const args = { title: "Live MCP task", idempotencyKey };
        const blocked = await mcp.callTool("create-task", args) as { isError?: boolean };
        assert.equal(blocked.isError, true);
        const pending = await db.mcpWriteApproval.findUnique({ where: { idempotencyKey } });
        assert.equal(pending?.status, "PENDING");
        assert.equal(await db.task.count({ where: { idempotencyKey } }), 0);

        await db.mcpWriteApproval.update({ where: { idempotencyKey }, data: { status: "APPROVED", decidedAt: new Date() } });
        const written = await mcp.callTool("create-task", args) as { isError?: boolean };
        assert.equal(written.isError, undefined);
        assert.equal(await db.task.count({ where: { idempotencyKey } }), 1);

        const again = await mcp.callTool("create-task", args) as { content: Array<{ text: string }> };
        assert.equal((JSON.parse(again.content[0]!.text) as { deduplicated: boolean }).deduplicated, true);
        assert.equal(await db.task.count({ where: { idempotencyKey } }), 1, "idempotency key must not create a second task");

        const writeCalls = await db.mcpToolCall.findMany({ where: { toolName: "create-task" } });
        assert.ok(writeCalls.some((c) => c.status === "REJECTED" && c.errorCode === "APPROVAL_REQUIRED"));
        assert.ok(writeCalls.some((c) => c.status === "SUCCEEDED"));
      } finally { await mcp.close(); }
    } finally { await new Promise<void>((r) => server.close(() => r())); }
  } finally {
    if (clientId) {
      await db.mcpWriteApproval.deleteMany({ where: { clientId } }).catch(() => undefined);
      await db.mcpToolCall.deleteMany({ where: { clientId } }).catch(() => undefined);
      await db.auditEvent.deleteMany({ where: { entityType: "mcp_tool_call", createdAt: { gte: startedAt } } }).catch(() => undefined);
      await db.mcpClient.delete({ where: { id: clientId } }).catch(() => undefined);
    }
    await db.task.deleteMany({ where: { idempotencyKey } }).catch(() => undefined);
    await db.$disconnect().catch(() => undefined);
  }
});
