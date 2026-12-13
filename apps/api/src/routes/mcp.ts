import type { IncomingMessage, ServerResponse } from "node:http";
import { readJson, send, UUID_RE } from "../http.js";
import { requirePermission } from "../auth.js";
import type { HandlerContext } from "./health.js";

export async function handleAuditList(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url } = ctx;
  const auth = ctx.auth!;
  if (!(request.method === "GET" && url.pathname === "/audit")) return false;
  if (!requirePermission(auth, "audit:read") && !requirePermission(auth, "dashboard:read")) { send(response, 403, { error: "Insufficient permission." }); return true; }
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? "50") || 50));
  const [events, mcpCalls] = await Promise.all([
    database.auditEvent.findMany({ orderBy: { createdAt: "desc" }, take: limit }),
    database.mcpToolCall.findMany({ orderBy: { createdAt: "desc" }, take: limit }).catch(() => [])
  ]);
  send(response, 200, { events, mcpToolCalls: mcpCalls });
  return true;
}

export async function handleMcpApprovals(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
  const auth = ctx.auth!;
  const m = url.pathname.match(/^\/mcp-approvals(?:\/([0-9a-f-]{36})\/(approve|reject))?$/i);
  if (!m) return false;

  if (request.method === "GET" && url.pathname === "/mcp-approvals") {
    if (!requirePermission(auth, "mcp:approve")) { send(response, 403, { error: "Insufficient permission." }); return true; }
    const approvals = await database.mcpWriteApproval.findMany({ orderBy: { createdAt: "desc" }, take: 50 });
    send(response, 200, { approvals });
    return true;
  }
  if (request.method === "POST" && m[1] && m[2]) {
    if (!UUID_RE.test(m[1])) { send(response, 400, { error: "Invalid approval ID." }); return true; }
    if (!requirePermission(auth, "mcp:approve")) { send(response, 403, { error: "Insufficient permission." }); return true; }
    const body = await readJson(request).catch(() => ({} as Record<string, unknown>));
    void body;
    const next = m[2] === "approve" ? "APPROVED" : "REJECTED";
    const approval = await database.mcpWriteApproval.findUnique({ where: { id: m[1] } });
    if (!approval) { send(response, 404, { error: "Approval not found." }); return true; }
    if (approval.status !== "PENDING") { send(response, 409, { error: "Approval already decided." }); return true; }
    const updated = await database.$transaction(async (tx) => {
      const u = await tx.mcpWriteApproval.update({ where: { id: approval.id }, data: { status: next, decidedByUserId: auth.userId, decidedAt: new Date() } });
      await tx.auditEvent.create({ data: { actorType: "USER", actorUserId: auth.userId, action: `mcp.write_approval.${next.toLowerCase()}`, entityType: "mcp_write_approval", entityId: u.id, requestId, metadata: { tool: u.toolName } } });
      return u;
    });
    send(response, 200, { approval: updated });
    return true;
  }
  return false;
}
