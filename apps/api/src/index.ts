import http from "node:http";
import { createDatabaseClient, verifyDatabaseConnection } from "@aslam-studio/database";

const port = Number(process.env.API_PORT ?? 3001);
const databaseUrl = process.env.DATABASE_URL ?? "";

async function readJson(request: http.IncomingMessage): Promise<Record<string, unknown>> {
  let body = "";
  for await (const chunk of request) body += chunk;
  if (!body.trim()) return {};
  const value = JSON.parse(body) as unknown;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("JSON body must be an object");
  }
  return value as Record<string, unknown>;
}

async function getSystemUser(client: ReturnType<typeof createDatabaseClient>) {
  return client.user.upsert({
    where: { email: "system@aslam.local" },
    update: {},
    create: { email: "system@aslam.local", displayName: "ASLAM System" }
  });
}

function send(response: http.ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

const server = http.createServer(async (request, response) => {
  const corsOrigin = process.env.CORS_ORIGIN ?? "http://127.0.0.1:4173";
  response.setHeader("Access-Control-Allow-Origin", corsOrigin);
  response.setHeader("Access-Control-Allow-Headers", "Content-Type");
  response.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  if (request.method === "OPTIONS") {
    send(response, 204, {});
    return;
  }

  try {
    if (request.method === "GET" && request.url === "/api/health") {
      send(response, 200, { status: "ok", service: "api" });
      return;
    }

    if (request.method === "GET" && request.url === "/api/health/database") {
      const client = createDatabaseClient(databaseUrl);
      await verifyDatabaseConnection(client);
      await client.$disconnect();
      send(response, 200, { status: "ok", service: "postgres" });
      return;
    }

    if (request.method === "GET" && request.url === "/api/tasks") {
      const client = createDatabaseClient(databaseUrl);
      const tasks = await client.task.findMany({ orderBy: { createdAt: "desc" }, include: { statusHistory: { orderBy: { createdAt: "desc" }, take: 5 } } });
      await client.$disconnect();
      send(response, 200, { tasks });
      return;
    }

    if (request.method === "POST" && request.url === "/api/tasks") {
      const body = await readJson(request);
      const title = typeof body.title === "string" ? body.title.trim() : "";
      if (!title) {
        send(response, 400, { error: "title is required" });
        return;
      }
      const description = typeof body.description === "string" ? body.description : null;
      const idempotencyKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey : null;
      const client = createDatabaseClient(databaseUrl);
      const user = await getSystemUser(client);
      const task = await client.$transaction(async (tx) => {
        const created = await tx.task.create({
          data: { title, ...(description ? { description } : {}), ...(idempotencyKey ? { idempotencyKey } : {}), status: "BACKLOG", createdByUserId: user.id }
        });
        await tx.taskStatusHistory.create({ data: { taskId: created.id, toStatus: "BACKLOG", changedByUserId: user.id, note: "Task created" } });
        await tx.outboxEvent.create({
          data: { eventKey: `task-created:${created.id}`, eventType: "task.created", aggregateType: "Task", aggregateId: created.id, payload: { taskId: created.id, title } }
        });
        return created;
      });
      await client.$disconnect();
      send(response, 201, { task });
      return;
    }

    const taskQueueMatch = request.url?.match(/^\/api\/tasks\/([^/]+)\/queue$/);
    if (request.method === "POST" && taskQueueMatch?.[1]) {
      const taskId = taskQueueMatch[1];
      const client = createDatabaseClient(databaseUrl);
      const user = await getSystemUser(client);
      const task = await client.task.findUnique({ where: { id: taskId } });
      if (!task) {
        await client.$disconnect();
        send(response, 404, { error: "Task not found" });
        return;
      }
      await client.$transaction(async (tx) => {
        await tx.task.update({ where: { id: taskId }, data: { status: "QUEUED" } });
        await tx.taskStatusHistory.create({ data: { taskId, fromStatus: task.status, toStatus: "QUEUED", changedByUserId: user.id, note: "Task queued" } });
        await tx.outboxEvent.upsert({
          where: { eventKey: `task-queue:${taskId}` },
          update: { status: "PENDING", availableAt: new Date(), lastError: null },
          create: { eventKey: `task-queue:${taskId}`, eventType: "task.queue", aggregateType: "Task", aggregateId: taskId, payload: { taskId }, status: "PENDING" }
        });
      });
      await client.$disconnect();
      send(response, 200, { status: "QUEUED", taskId });
      return;
    }

    const approvalMatch = request.url?.match(/^\/api\/tasks\/([^/]+)\/request-approval$/);
    if (request.method === "POST" && approvalMatch?.[1]) {
      const taskId = approvalMatch[1];
      const body = await readJson(request);
      const reason = typeof body.reason === "string" ? body.reason.trim() : "Human approval required";
      const client = createDatabaseClient(databaseUrl);
      const user = await getSystemUser(client);
      const task = await client.task.findUnique({ where: { id: taskId } });
      if (!task) {
        await client.$disconnect();
        send(response, 404, { error: "Task not found" });
        return;
      }
      const approval = await client.$transaction(async (tx) => {
        await tx.task.update({ where: { id: taskId }, data: { status: "WAITING_APPROVAL" } });
        await tx.taskStatusHistory.create({ data: { taskId, fromStatus: task.status, toStatus: "WAITING_APPROVAL", changedByUserId: user.id, note: reason } });
        return tx.approval.create({ data: { taskId, requestedByUserId: user.id, reason } });
      });
      await client.$disconnect();
      send(response, 201, { approval });
      return;
    }

    if (request.method === "GET" && request.url === "/api/approvals") {
      const client = createDatabaseClient(databaseUrl);
      const approvals = await client.approval.findMany({ orderBy: { requestedAt: "desc" }, include: { task: true } });
      await client.$disconnect();
      send(response, 200, { approvals });
      return;
    }

    const approveMatch = request.url?.match(/^\/api\/approvals\/([^/]+)\/approve$/);
    if (request.method === "POST" && approveMatch?.[1]) {
      const approvalId = approveMatch[1];
      const body = await readJson(request);
      const decisionNote = typeof body.decisionNote === "string" ? body.decisionNote : null;
      const client = createDatabaseClient(databaseUrl);
      const user = await getSystemUser(client);
      const approval = await client.approval.findUnique({ where: { id: approvalId }, include: { task: true } });
      if (!approval) {
        await client.$disconnect();
        send(response, 404, { error: "Approval not found" });
        return;
      }
      await client.$transaction(async (tx) => {
        await tx.approval.update({ where: { id: approvalId }, data: { status: "APPROVED", decidedByUserId: user.id, decidedAt: new Date(), ...(decisionNote ? { decisionNote } : {}) } });
        await tx.task.update({ where: { id: approval.taskId }, data: { status: "QUEUED" } });
        await tx.taskStatusHistory.create({ data: { taskId: approval.taskId, fromStatus: "WAITING_APPROVAL", toStatus: "QUEUED", changedByUserId: user.id, note: decisionNote ?? "Approval granted" } });
        await tx.outboxEvent.upsert({
          where: { eventKey: `approval-approved:${approvalId}` },
          update: { status: "PENDING", availableAt: new Date(), lastError: null },
          create: { eventKey: `approval-approved:${approvalId}`, eventType: "approval.approved", aggregateType: "Task", aggregateId: approval.taskId, payload: { approvalId, taskId: approval.taskId }, status: "PENDING" }
        });
      });
      await client.$disconnect();
      send(response, 200, { status: "APPROVED", approvalId });
      return;
    }

    send(response, 404, { error: "not_found" });
  } catch (error) {
    send(response, 500, { error: error instanceof Error ? error.message : "Unknown error" });
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`ASLAM API listening at http://127.0.0.1:${port}`);
});
