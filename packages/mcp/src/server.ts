import { createHash, randomUUID } from "node:crypto";
import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import type { DatabaseClient } from "@aslam-studio/database";
import { canUseReadTool, hasGrant } from "./auth.js";
import { createReadTools, createWriteTools, inputSchemaFor, advertisedSchemaFor } from "./tools.js";
import type { McpDeps, McpPrincipal, McpRateLimiter, McpToolDefinition } from "./types.js";
import { authorizeAgentToolCall, getCodingAgent, type CodingAgentRole } from "@aslam-studio/agents";

const TASK_STATUSES = new Set(["BACKLOG","READY","QUEUED","IN_PROGRESS","BLOCKED","WAITING_APPROVAL","SUCCEEDED","FAILED","CANCELLED"]);

export const READ_TOOL_NAMES = new Set([
  "company-status", "list-company-tasks", "get-task-details", "get-employee-status", "get-demo-status"
]);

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

/**
 * Per-client request rate limit + global in-flight tool limit.
 * Both fail closed. One instance must be shared by the whole API process
 * (see createMcpRuntime), otherwise limits reset on each request.
 */
export class McpLimiter {
  private windows = new Map<string, number[]>();
  private inFlight = 0;
  constructor(private readonly perMinute: number, private readonly maxConcurrent: number) {}
  /** Rate check for one inbound HTTP request. */
  tryAcquire(clientId: string, nowMs: number = Date.now()): boolean {
    const arr = (this.windows.get(clientId) ?? []).filter((t) => nowMs - t < 60_000);
    if (arr.length >= this.perMinute) { this.windows.set(clientId, arr); return false; }
    arr.push(nowMs); this.windows.set(clientId, arr);
    return true;
  }
  /** Concurrency check for one running tool call. */
  tryEnter(): boolean {
    if (this.inFlight >= this.maxConcurrent) return false;
    this.inFlight += 1;
    return true;
  }
  leave(): void { if (this.inFlight > 0) this.inFlight -= 1; }
  get currentInFlight(): number { return this.inFlight; }
  get limits(): { perMinute: number; maxConcurrent: number } { return { perMinute: this.perMinute, maxConcurrent: this.maxConcurrent }; }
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
          actorType: principal?.employeeId ? "EMPLOYEE" : "SYSTEM",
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

/**
 * AI employee authorization gate. A client linked to an AI employee only gets
 * the MCP tools its coding-agent profile allows. Unknown role = deny (fail closed).
 * Read tools need "mcp.read"; write tools need "mcp.write" (no profile has it, so
 * AI employees cannot write through MCP at all — a human approval is still required
 * for any service client that has it).
 */
export function agentGate(principal: McpPrincipal, toolName: string): boolean {
  if (!principal.agentRole) return true;
  let profile;
  try { profile = getCodingAgent(principal.agentRole as CodingAgentRole); } catch { return false; }
  const toolId = READ_TOOL_NAMES.has(toolName) ? "mcp.read" : "mcp.write";
  return authorizeAgentToolCall(profile, toolId);
}

export function createMcpServer(deps: McpDeps, principal: McpPrincipal, limiter?: McpRateLimiter) {
  const db = deps.database;
  const server = new McpServer({ name: "aslam-studio-mcp", version: "0.1.0" });
  const tools = [...createReadTools(db), ...createWriteTools(db)];

  for (const tool of tools) {
    const isWrite = tool.effect === "WRITE";
    const grant = hasGrant(principal, tool.name);
    if (!grant) continue;
    if (!isWrite && !canUseReadTool(principal, tool.name, tool.permission)) continue;

    (server as unknown as { registerTool: (n: string, c: unknown, cb: unknown) => unknown }).registerTool(
      tool.name,
      { title: tool.title, description: tool.description, inputSchema: advertisedSchemaFor(tool.name) },
      async (rawArgs: unknown, ctx: { mcpReq?: { signal?: AbortSignal; id?: string } }) => {
        const requestId = (ctx.mcpReq as unknown as { id?: string })?.id ? String((ctx.mcpReq as unknown as { id: string }).id) : randomUUID();
        const signal = (ctx.mcpReq as unknown as { signal?: AbortSignal })?.signal;
        const started = Date.now();

        const fail = async (code: string, message: string, args: Record<string, unknown> | null) => {
          await auditCall(db, principal, tool, "REJECTED", args, { error: code }, code, Date.now() - started, requestId, null);
          return deny(message);
        };

        if (!agentGate(principal, tool.name)) return fail("AGENT_NOT_AUTHORIZED", "Agent profile is not authorized for this tool.", null);
        if (signal?.aborted) return fail("CANCELLED", "Request was cancelled.", null);
        if (limiter && !limiter.tryEnter()) return fail("CONCURRENCY_LIMIT", "Too many MCP tool calls in flight. Retry later.", null);

        try {
          // Strict validation here (not only in the SDK) so every rejection is audited.
          const parsed = inputSchemaFor(tool.name).safeParse(rawArgs ?? {});
          if (!parsed.success) {
            const issue = parsed.error.issues[0];
            return await fail("INVALID_ARGUMENTS", `Invalid arguments: ${issue?.path.join(".") || "body"} ${issue?.message ?? "rejected"}.`, null);
          }
          const args = parsed.data as Record<string, unknown>;
          const idempotencyKey = typeof args.idempotencyKey === "string" ? args.idempotencyKey : null;

          if (isWrite) {
            if (!grant.requiresApproval) return await fail("APPROVAL_REQUIRED", "Write tools require approval. Grant requiresApproval is off.", args);
            if (!idempotencyKey) return await fail("IDEMPOTENCY_KEY_REQUIRED", "Idempotency key is required for write tools.", args);
            const existing = await db.mcpToolCall.findFirst({ where: { idempotencyKey, status: "SUCCEEDED" } }).catch(() => null);
            if (existing) {
              await auditCall(db, principal, tool, "SUCCEEDED", args, { deduplicated: true }, null, Date.now() - started, requestId, null);
              return ok({ deduplicated: true, note: "Same idempotency key already executed. No second write performed." });
            }
            const argsHash = createHash("sha256").update(JSON.stringify(args)).digest("hex");
            const approval = await db.mcpWriteApproval.findUnique({ where: { idempotencyKey: idempotencyKey! } }).catch(() => null);
            if (!approval || approval.status !== "APPROVED" || approval.argsHash !== argsHash) {
              if (!approval) {
                await db.mcpWriteApproval.create({ data: { clientId: principal.clientId, toolName: tool.name, argsHash, idempotencyKey: idempotencyKey!, status: "PENDING" } }).catch(() => undefined);
              }
              return await fail("APPROVAL_REQUIRED", "This write needs a human approval first. Approval request recorded.", args);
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
            if (result && typeof result === "object" && "error" in (result as Record<string, unknown>)) {
              await auditCall(db, principal, tool, "FAILED", args, result, String((result as Record<string, unknown>).error), Date.now() - started, requestId, idempotencyKey);
              return deny(JSON.stringify(result));
            }
            const size = JSON.stringify(result).length;
            if (size > 1_000_000) {
              await auditCall(db, principal, tool, "FAILED", args, { error: "RESULT_TOO_LARGE", size }, "RESULT_TOO_LARGE", Date.now() - started, requestId, idempotencyKey);
              return deny("Result too large.");
            }
            await auditCall(db, principal, tool, "SUCCEEDED", args, result, null, Date.now() - started, requestId, idempotencyKey);
            return ok(result);
          } catch (e) {
            const msg = e instanceof Error ? e.message : "Tool failed.";
            await auditCall(db, principal, tool, "FAILED", args, { error: msg }, "TOOL_ERROR", Date.now() - started, requestId, idempotencyKey);
            return deny("Tool execution failed. See audit log.");
          } finally {
            clearTimeout(timer);
            signal?.removeEventListener("abort", onAbort);
          }
        } finally {
          limiter?.leave();
        }
      }
    );
  }
  return server;
}

export type McpRuntime = {
  handler: (req: unknown, res: unknown) => Promise<void>;
  limiter: McpLimiter;
};

/**
 * Build ONE runtime per API process. The limiter must be shared, so do not call
 * this per request. Authenticates with a bearer token before any MCP work.
 */
export function createMcpRuntime(deps: McpDeps): McpRuntime {
  const limiter = deps.limiter instanceof McpLimiter
    ? deps.limiter
    : new McpLimiter(deps.rateLimitPerMinute ?? 60, deps.maxConcurrent ?? 5);
  const handler = async (req: unknown, res: unknown) => {
    const request = req as { headers: Record<string, string | string[] | undefined>; auth?: unknown };
    const response = res as { writeHead: (s: number, h?: Record<string, string>) => unknown; end: (b?: string) => unknown };
    const { extractBearerToken, authenticateMcpToken } = await import("./auth.js");
    const token = extractBearerToken(request.headers["authorization"]);
    if (!token) {
      response.writeHead(401, { "content-type": "application/json", "www-authenticate": 'Bearer realm="aslam-mcp"' });
      response.end(JSON.stringify({ error: "Missing or invalid bearer token." }));
      return;
    }
    const principal = await authenticateMcpToken(deps.database, token).catch(() => null);
    if (!principal) {
      response.writeHead(401, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "Invalid token." }));
      return;
    }
    if (!limiter.tryAcquire(principal.clientId)) {
      response.writeHead(429, { "content-type": "application/json", "retry-after": "60" });
      response.end(JSON.stringify({ error: "Rate limit exceeded." }));
      return;
    }
    request.headers["x-mcp-client-id"] = principal.clientId;
    const { toNodeHandler } = await import("@modelcontextprotocol/node");
    const mcpHandler = createMcpHandler(async () => createMcpServer(deps, principal, limiter), {
      onerror: (e: Error) => console.error("[mcp]", e.message)
    });
    request.auth = { token, scopes: principal.roles, clientId: principal.clientId, extra: { principal } };
    const nodeHandler = toNodeHandler(mcpHandler as never, { maxRequestBodySize: 1_000_000 });
    await nodeHandler(request as never, response as never);
  };
  return { handler, limiter };
}

/** Backwards-compatible helper: creates a runtime with its own limiter. */
export function createMcpHttpHandler(deps: McpDeps) {
  return createMcpRuntime(deps).handler;
}

export { TASK_STATUSES };
