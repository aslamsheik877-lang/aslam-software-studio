import { createHash, randomUUID } from "node:crypto";
import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import type { DatabaseClient } from "@aslam-studio/database";
import { canUseReadTool, hasGrant } from "./auth.js";
import { createReadTools, createWriteTools, inputSchemaFor } from "./tools.js";
import type { McpDeps, McpPrincipal, McpToolDefinition } from "./types.js";
import { authorizeAgentToolCall, getCodingAgent, type CodingAgentRole } from "@aslam-studio/agents";

const TASK_STATUSES = new Set(["BACKLOG","READY","QUEUED","IN_PROGRESS","BLOCKED","WAITING_APPROVAL","SUCCEEDED","FAILED","CANCELLED"]);

function argsSummary(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (typeof v === "string") out[k] = v.length > 120 ? `${v.slice(0, 120)}…` : v;
    else if (typeof v === "number" || typeof v === "boolean" || v === null) out[k] = v;
    else out[k] = `[${Array.isArray(v) ? "array" : typeof v}]`;
  }
  return out;
}
function resultSummary(result: unknown): Record<string, unknown> {
  if (result && typeof result === "object") {
    const r = result as Record<string, unknown>;
    const summary: Record<string, unknown> = {};
    for (const k of ["count","tasksOpen","tasksInProgress","tasksFailed","aiEmployees","humanEmployees","demosReady","pendingApprovals"]) {
      if (typeof r[k] === "number") summary[k] = r[k];
    }
    if (Array.isArray(r.tasks)) summary.tasks = (r.tasks as unknown[]).length;
    if (r.task && typeof r.task === "object") summary.taskId = (r.task as Record<string, unknown>).id;
    if (typeof r.error === "string") summary.error = r.error;
    if (typeof r.deduplicated === "boolean") summary.deduplicated = r.deduplicated;
    return summary;
  }
  return { type: typeof result };
}
function deny(text: string): { content: Array<{ type: "text"; text: string }>; isError: true } {
  return { content: [{ type: "text", text }], isError: true };
}
function ok(payload: unknown): { content: Array<{ type: "text"; text: string }>; structuredContent: Record<string, unknown> } {
  const structured = (payload && typeof payload === "object" && !Array.isArray(payload)) ? payload as Record<string, unknown> : { value: payload };
  return { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: structured };
}

/** In-process rate + concurrency guard (per client). Fail-closed when over limit. */
export class McpLimiter {
  private windows = new Map<string, number[]>();
  private inFlight = new Set<string>();
  constructor(private readonly perMinute: number, private readonly maxConcurrent: number) {}
  tryAcquire(clientId: string): boolean {
    const now = Date.now();
    const arr = (this.windows.get(clientId) ?? []).filter((t) => now - t < 60_000);
    arr.push(now); this.windows.set(clientId, arr);
    if (arr.length > this.perMinute) return false;
    if (this.inFlight.size >= this.maxConcurrent) return false;
    return true;
  }
  enter(clientId: string): string { const id = `${clientId}:${randomUUID()}`; this.inFlight.add(id); return id; }
  leave(id: string): void { this.inFlight.delete(id); }
}

async function auditCall(
  db: DatabaseClient, principal: McpPrincipal | null, tool: McpToolDefinition,
  status: "SUCCEEDED" | "FAILED" | "REJECTED", args: Record<string, unknown> | null,
  res: unknown, errorCode: string | null, durationMs: number, requestId: string, idempotencyKey: string | null
): Promise<void> {
  try {
    await db.$transaction(async (tx) => {
      await tx.auditEvent.create({
        data: {
          actorType: principal?.employeeId ? "EMPLOYEE" : principal ? "SYSTEM" : "SYSTEM",
          actorEmployeeId: principal?.employeeId ?? null,
          action: `mcp.tool.${status === "SUCCEEDED" ? "called" : "rejected"}`,
          entityType: "mcp_tool_call", entityId: tool.name, requestId,
          metadata: { tool: tool.name, status, errorCode, effect: tool.effect, idempotencyKey } as never
        }
      });
      await tx.mcpToolCall.create({
        data: {
          clientId: principal?.clientId ?? null,
          toolName: tool.name, effect: tool.effect, status,
          requiresApproval: tool.effect === "WRITE",
          idempotencyKey: idempotencyKey ?? null,
          requestId, argsSummary: (args ? argsSummary(args) : {}) as never,
          resultSummary: resultSummary(res) as never, errorCode, durationMs
        }
      });
    });
  } catch { /* audit failure must not leak; tool result already decided. Caller logs server-side. */ }
}

function agentGate(principal: McpPrincipal, toolName: string): boolean {
  // Map MCP read tools to existing agent tool ids; gate via authorizeAgentToolCall when a coding profile matches.
  if (!principal.agentRole) return true;
  const role = principal.agentRole as CodingAgentRole;
  try {
    const profile = getCodingAgent(role);
    if (toolName === "list-company-tasks" || toolName === "get-task-details" || toolName === "company-status" || toolName === "get-employee-status" || toolName === "get-demo-status") {
      return authorizeAgentToolCall(profile, "repository.read", "packages/mcp/src/tools.ts", ["packages/mcp/src/tools.ts"]);
    }
    return true;
  } catch { return false; }
}

export function createMcpServer(deps: McpDeps, principal: McpPrincipal) {
  const db = deps.database;
  const server = new McpServer({ name: "aslam-studio-mcp", version: "0.1.0" });
  const tools = [...createReadTools(db), ...createWriteTools(db)];

  for (const tool of tools) {
    const isWrite = tool.effect === "WRITE";
    // Only register tools this principal may see. Write tools registered but gated at call time (approval).
    const grant = hasGrant(principal, tool.name);
    if (!grant) continue;
    if (!isWrite && !canUseReadTool(principal, tool.name, tool.permission)) continue;

    (server as unknown as { registerTool: (n: string, c: unknown, cb: unknown) => unknown }).registerTool(
      tool.name,
      { title: tool.title, description: tool.description, inputSchema: inputSchemaFor(tool.name) },
      async (rawArgs: unknown, ctx: { mcpReq?: { signal?: AbortSignal; id?: string } }) => {
        const args = (rawArgs && typeof rawArgs === "object" ? rawArgs : {}) as Record<string, unknown>;
        const started = Date.now();
        const requestId = (ctx.mcpReq as unknown as { id?: string })?.id ? String((ctx.mcpReq as unknown as { id: string }).id) : randomUUID();
        const signal = (ctx.mcpReq as unknown as { signal?: AbortSignal })?.signal;
        const idempotencyKey = typeof args.idempotencyKey === "string" ? args.idempotencyKey : null;

        const fail = async (code: string, message: string) => {
          await auditCall(db, principal, tool, "REJECTED", args, { error: code }, code, Date.now() - started, requestId, idempotencyKey);
          return deny(message);
        };

        if (!agentGate(principal, tool.name)) return fail("AGENT_NOT_AUTHORIZED", "Agent profile is not authorized for this tool.");
        if (signal?.aborted) return fail("CANCELLED", "Request was cancelled.");

        if (isWrite) {
          if (!grant.requiresApproval) return fail("APPROVAL_REQUIRED", "Write tools require approval. Grant requiresApproval is off.");
          if (!idempotencyKey) return fail("IDEMPOTENCY_KEY_REQUIRED", "Idempotency key is required for write tools.");
          // Dedupe: same key returns existing result without re-executing.
          if (idempotencyKey) {
            const existing = await db.mcpToolCall.findFirst({ where: { idempotencyKey, status: "SUCCEEDED" } }).catch(() => null);
            if (existing) {
              await auditCall(db, principal, tool, "SUCCEEDED", args, { deduplicated: true }, null, Date.now() - started, requestId, null);
              return ok({ deduplicated: true, note: "Same idempotency key already executed. No second write performed." });
            }
          }
          const argsHash = createHash("sha256").update(JSON.stringify(args)).digest("hex");
          const approval = await db.mcpWriteApproval.findUnique({ where: { idempotencyKey: idempotencyKey! } }).catch(() => null);
          if (!approval || approval.status !== "APPROVED" || approval.argsHash !== argsHash) {
            // Record a pending approval request (once) so a human can approve in the dashboard/API.
            if (!approval) {
              await db.mcpWriteApproval.create({ data: { clientId: principal.clientId, toolName: tool.name, argsHash, idempotencyKey: idempotencyKey!, status: "PENDING" } }).catch(() => undefined);
            }
            return fail("APPROVAL_REQUIRED", "This write needs a human approval first. Approval request recorded.");
          }
        }

        const timeoutMs = deps.timeoutMs ?? 10_000;
        const controller = new AbortController();
        const onAbort = () => controller.abort();
        signal?.addEventListener("abort", onAbort, { once: true });
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const result = await Promise.race([
            tool.handler(principal, args, { requestId, signal: controller.signal }),
            new Promise<never>((_res, rej) => controller.signal.addEventListener("abort", () => rej(new Error("MCP tool timed out.")), { once: true }))
          ]);
          clearTimeout(timer); signal?.removeEventListener("abort", onAbort);
          if (result && typeof result === "object" && "error" in (result as Record<string, unknown>)) {
            await auditCall(db, principal, tool, "FAILED", args, result, String((result as Record<string, unknown>).error), Date.now() - started, requestId, idempotencyKey);
            return deny(JSON.stringify(result));
          }
          await auditCall(db, principal, tool, "SUCCEEDED", args, result, null, Date.now() - started, requestId, idempotencyKey);
          if (JSON.stringify(result).length > 1_000_000) return deny("Result too large.");
          return ok(result);
        } catch (e) {
          clearTimeout(timer);
          const msg = e instanceof Error ? e.message : "Tool failed.";
          await auditCall(db, principal, tool, "FAILED", args, { error: msg }, "TOOL_ERROR", Date.now() - started, requestId, idempotencyKey);
          return deny("Tool execution failed. See audit log.");
        }
      }
    );
  }
  return server;
}

/**
 * HTTP entry for plain node:http: authenticate BEFORE creating the handler, then
 * delegate to createMcpHandler + toNodeHandler. Mount at /mcp before cookie auth.
 * AuthInfo passed through so tools see ctx.http.authInfo if needed.
 */
export function createMcpHttpHandler(deps: McpDeps) {
  const limiter = new McpLimiter(deps.rateLimitPerMinute ?? 60, deps.maxConcurrent ?? 5);
  return async (req: { headers: Record<string, string | string[] | undefined>; method?: string; url?: string }, res: never) => {
    const { extractBearerToken, authenticateMcpToken } = await import("./auth.js");
    const token = extractBearerToken(req.headers["authorization"]);
    if (!token) {
      const r = res as unknown as { writeHead: (s: number, h?: Record<string, string>) => void; end: (b?: string) => void };
      r.writeHead(401, { "content-type": "application/json", "www-authenticate": 'Bearer realm="aslam-mcp"' });
      r.end(JSON.stringify({ error: "Missing or invalid bearer token." })); return;
    }
    const principal = await authenticateMcpToken(deps.database, token).catch(() => null);
    if (!principal) {
      const r = res as unknown as { writeHead: (s: number, h?: Record<string, string>) => void; end: (b?: string) => void };
      r.writeHead(401, { "content-type": "application/json" });
      r.end(JSON.stringify({ error: "Invalid token." })); return;
    }
    if (!limiter.tryAcquire(principal.clientId)) {
      const r = res as unknown as { writeHead: (s: number, h?: Record<string, string>) => void; end: (b?: string) => void };
      r.writeHead(429, { "content-type": "application/json" });
      r.end(JSON.stringify({ error: "Rate limit exceeded." })); return;
    }
    req.headers["x-mcp-client-id"] = principal.clientId;
    const { toNodeHandler } = await import("@modelcontextprotocol/node");
    const handler = createMcpHandler(async () => createMcpServer(deps, principal), {
      onerror: (e: Error) => console.error("[mcp]", e.message)
    });
    // Attach authInfo pass-through via req.auth (toNodeHandler forwards it).
    (req as unknown as { auth?: unknown }).auth = { token, scopes: principal.roles, clientId: principal.clientId, extra: { principal } };
    const nodeHandler = toNodeHandler(handler as never, { maxRequestBodySize: 1_000_000 });
    await nodeHandler(req as never, res as never);
  };
}

export { TASK_STATUSES };
