import type { IncomingMessage, ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "@aslam-studio/database";
import { createStudioTaskWithOutbox, requestStudioTaskApproval, decideStudioTaskApproval } from "@aslam-studio/task-workflow";

import { send, readJson, boundedText, optionalBoundedText, stringList, moneyCents, moneyString, clientIp, allowLogin, allowCustomerEnquiry, UUID_RE, TASK_PRIORITIES, TASK_STATUSES, TASK_TRANSITIONS } from "../http.js";
import { requirePermission, SESSION_COOKIE, SESSION_TTL_MS, type AuthContext } from "../auth.js";

export type HandlerContext = {
  database: DatabaseClient;
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  requestId: string;
  auth: AuthContext | null;
};

export async function handleTaskCreate(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    const auth = ctx.auth!;
    if (!(request.method === "POST" && url.pathname === "/tasks")) return false;
    if (!requirePermission(auth, "task:create")) { send(response, 403, { error: "Insufficient permission." }); return true; }
    const body = await readJson(request);
    const title = boundedText(body.title, 3, 200);
    const description = optionalBoundedText(body.description, 5000);
    const idempotencyKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey.trim() : "";
    const taskType = typeof body.taskType === "string" ? body.taskType.trim() : "foundation.echo";
    const priority = typeof body.priority === "string" ? body.priority : "NORMAL";
    const payload = (body.payload && typeof body.payload === "object" && !Array.isArray(body.payload)) ? body.payload as Record<string, unknown> : null;
    if (!title || description === undefined || !/^[a-zA-Z0-9_-]{8,128}$/.test(idempotencyKey) || !TASK_PRIORITIES.has(priority) || !payload) {
      send(response, 400, { error: "Valid title (3-200), idempotencyKey (8-128), priority and payload object are required." }); return true;
    }
    try {
      const result = await createStudioTaskWithOutbox(database, { idempotencyKey, title, ...(description ? { description } : {}), priority: priority as never, taskType: taskType || "foundation.echo", payload });
      await database.auditEvent.create({ data: { actorType: "USER", actorUserId: auth.userId, action: result.created ? "task.created" : "task.create_deduplicated", entityType: "task", entityId: result.taskId, requestId } }).catch(() => undefined);
      const task = await database.task.findUnique({ where: { id: result.taskId } }).catch(() => null);
      send(response, result.created ? 201 : 200, { task: task ?? { id: result.taskId }, created: result.created, outboxEventId: result.outboxEventId });
    } catch (e) { send(response, 400, { error: e instanceof Error ? e.message : "Task create failed." }); }
    return true;
}

export async function handleTaskList(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    const auth = ctx.auth!;
    if (!(request.method === "GET" && url.pathname === "/tasks")) return false;
    if (!requirePermission(auth, "task:read")) { send(response, 403, { error: "Insufficient permission." }); return true; }
    const status = url.searchParams.get("status");
    if (status && !TASK_STATUSES.has(status)) { send(response, 400, { error: "Invalid task status." }); return true; }
    const limit = Number(url.searchParams.get("limit") ?? "50");
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) { send(response, 400, { error: "Limit must be 1-100." }); return true; }
    const tasks = await database.task.findMany({ ...(status ? { where: { status: status as never } } : {}), orderBy: { createdAt: "desc" }, take: limit });
    send(response, 200, { tasks }); return true;
}

export async function handleTaskDetail(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    const auth = ctx.auth!;
  const taskRoute = url.pathname.match(/^\/tasks\/([0-9a-f-]{36})$/i);
    if (!(taskRoute && request.method === "GET")) return false;
    if (!requirePermission(auth, "task:read")) { send(response, 403, { error: "Insufficient permission." }); return true; }
    if (!UUID_RE.test(taskRoute[1]!)) { send(response, 400, { error: "Invalid task ID." }); return true; }
    const task = await database.task.findUnique({ where: { id: taskRoute[1]! }, include: { statusHistory: { orderBy: { createdAt: "asc" } }, approvals: { orderBy: { requestedAt: "desc" } } } });
    if (!task) { send(response, 404, { error: "Task not found." }); return true; }
    send(response, 200, { task }); return true;
}

export async function handleTaskStatus(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    const auth = ctx.auth!;
  const taskStatusRoute = url.pathname.match(/^\/tasks\/([0-9a-f-]{36})\/status$/i);
    if (!(taskStatusRoute && request.method === "PATCH")) return false;
    if (!requirePermission(auth, "task:update")) { send(response, 403, { error: "Insufficient permission." }); return true; }
    if (!UUID_RE.test(taskStatusRoute[1]!)) { send(response, 400, { error: "Invalid task ID." }); return true; }
    const body = await readJson(request);
    const next = typeof body.status === "string" ? body.status : "";
    if (!TASK_STATUSES.has(next)) { send(response, 400, { error: "Invalid task status." }); return true; }
    const current = await database.task.findUnique({ where: { id: taskStatusRoute[1]! }, select: { id: true, status: true } });
    if (!current) { send(response, 404, { error: "Task not found." }); return true; }
    if (!TASK_TRANSITIONS[current.status]?.includes(next)) { send(response, 409, { error: "Task status transition is not allowed." }); return true; }
    const updated = await database.$transaction(async (tx) => {
      const saved = await tx.task.update({ where: { id: current.id }, data: { status: next as never } });
      await tx.taskStatusHistory.create({ data: { taskId: current.id, fromStatus: current.status, toStatus: next as never, changedByUserId: auth.userId } });
      return saved;
    });
    send(response, 200, { task: updated }); return true;
}

export async function handleTaskApprovalRequest(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    const auth = ctx.auth!;
    if (!(request.method === "POST" && url.pathname === "/tasks/approvals")) return false;
    if (!requirePermission(auth, "task:approve")) { send(response, 403, { error: "Insufficient permission." }); return true; }
    const body = await readJson(request);
    const taskId = typeof body.taskId === "string" ? body.taskId : "";
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (!UUID_RE.test(taskId) || !reason || reason.length > 2000) { send(response, 400, { error: "Valid taskId and reason (1-2000) are required." }); return true; }
    try { const r = await requestStudioTaskApproval(database, { taskId, requestedByUserId: auth.userId, reason }); send(response, 201, { approvalId: r.approvalId }); }
    catch (e) { send(response, 409, { error: e instanceof Error ? e.message : "Approval request failed." }); }
    return true;
}

export async function handleTaskApprovalDecision(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    const auth = ctx.auth!;
  const approvalDecision = url.pathname.match(/^\/tasks\/approvals\/([0-9a-f-]{36})\/decision$/i);
    if (!(approvalDecision && request.method === "POST")) return false;
    if (!requirePermission(auth, "task:approve")) { send(response, 403, { error: "Insufficient permission." }); return true; }
    if (!UUID_RE.test(approvalDecision[1]!)) { send(response, 400, { error: "Invalid approval ID." }); return true; }
    const body = await readJson(request);
    const decision = body.decision === "APPROVED" || body.decision === "REJECTED" ? body.decision : null;
    if (!decision) { send(response, 400, { error: "decision must be APPROVED or REJECTED." }); return true; }
    try { const r = await decideStudioTaskApproval(database, { approvalId: approvalDecision[1]!, decidedByUserId: auth.userId, decision, ...(typeof body.decisionNote === "string" ? { decisionNote: body.decisionNote.slice(0, 2000) } : {}) }); send(response, 200, r); }
    catch (e) { send(response, 409, { error: e instanceof Error ? e.message : "Approval decision failed." }); }
    return true;
}

