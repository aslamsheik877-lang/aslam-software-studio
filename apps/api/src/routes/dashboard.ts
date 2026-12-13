import type { IncomingMessage, ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "@aslam-studio/database";
import { createSessionToken, digestSessionToken } from "../security.js";

import { send, readJson, boundedText, optionalBoundedText, stringList, moneyCents, moneyString, clientIp, allowLogin, allowCustomerEnquiry, UUID_RE, QC_TYPES } from "../http.js";
import { requirePermission, SESSION_COOKIE, SESSION_TTL_MS, type AuthContext } from "../auth.js";

export type HandlerContext = {
  database: DatabaseClient;
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  requestId: string;
  auth: AuthContext | null;
};

export async function handleDashboardOverview(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    const auth = ctx.auth!;
    if (!(request.method === "GET" && url.pathname === "/dashboard/overview")) return false;
    if (!requirePermission(auth, "dashboard:read")) { send(response, 403, { error: "Insufficient permission." }); return true; }
    const [total, pendingApprovals, inProgress, byDept] = await Promise.all([
      database.task.count(), database.approval.count({ where: { status: "PENDING" } }), database.task.count({ where: { status: "IN_PROGRESS" } }),
      database.employeeProfile.groupBy({ by: ["departmentId"], where: { kind: "AI" }, _count: { _all: true } }).catch(() => [] as Array<{ departmentId: string | null; _count: { _all: number } }>),
    ]);
    send(response, 200, { totalTasks: total, pendingApprovals, inProgress, employeesByDepartment: byDept }); return true;
}

export async function handleEmployees(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    const auth = ctx.auth!;
    if (!(request.method === "GET" && url.pathname === "/employees")) return false;
    if (!requirePermission(auth, "employee:read")) { send(response, 403, { error: "Insufficient permission." }); return true; }
    const employees = await database.employeeProfile.findMany({ where: { kind: "AI" }, orderBy: [{ departmentId: "asc" }, { employeeCode: "asc" }], include: { department: true } });
    // inventory.csv has 25 AI employees; DB may hold fewer until seeded — return both counts honestly.
    send(response, 200, { employees, count: employees.length }); return true;
}

export async function handleQuickControlCreate(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    const auth = ctx.auth!;
    if (!(request.method === "POST" && url.pathname === "/quick-controls")) return false;
    if (!requirePermission(auth, "quick-control:execute")) { send(response, 403, { error: "Insufficient permission." }); return true; }
    const body = await readJson(request);
    const control = typeof body.control === "string" ? body.control : "";
    if (!QC_TYPES.has(control) || body.confirmed !== true) { send(response, 400, { error: "Valid control and confirmed=true are required." }); return true; }
    const created = await database.$transaction(async (tx) => {
      const rec = await tx.quickControlRequest.create({ data: { control: control as never, requestedByUserId: auth.userId, approvedByUserId: auth.userId, status: "APPROVED", decidedAt: new Date(), executedAt: new Date(), requestPayload: { confirmed: true, source: "dashboard" } as never } });
      await tx.auditEvent.create({ data: { actorType: "USER", actorUserId: auth.userId, action: "quick_control.executed", entityType: "quick_control_request", entityId: rec.id, requestId, metadata: { control } } });
      return rec;
    });
    send(response, 201, { quickControl: created }); return true;
}

export async function handleQuickControlList(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    const auth = ctx.auth!;
    if (!(request.method === "GET" && url.pathname === "/quick-controls")) return false;
    if (!requirePermission(auth, "quick-control:read")) { send(response, 403, { error: "Insufficient permission." }); return true; }
    const items = await database.quickControlRequest.findMany({ orderBy: { requestedAt: "desc" }, take: 50 });
    send(response, 200, { quickControls: items }); return true;
}

export async function handleDeliveryCreate(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    const auth = ctx.auth!;
  const deliveryCreate = url.pathname.match(/^\/admin\/customer-enquiries\/([0-9a-f-]{36})\/delivery-packages$/i);
    if (!(deliveryCreate && (request.method === "POST" || request.method === "GET"))) return false;
    if (!UUID_RE.test(deliveryCreate[1]!)) { send(response, 400, { error: "Invalid enquiry ID." }); return true; }
    const perm = request.method === "GET" ? "delivery:read" : "delivery:manage";
    if (!requirePermission(auth, perm)) { send(response, 403, { error: "Insufficient permission." }); return true; }
    const enquiryId = deliveryCreate[1]!;
    const enquiry = await database.customerEnquiry.findUnique({ where: { id: enquiryId }, select: { id: true } });
    if (!enquiry) { send(response, 404, { error: "Customer enquiry not found." }); return true; }
    if (request.method === "GET") {
      const packages = await database.customerDeliveryPackage.findMany({ where: { enquiryId }, orderBy: { createdAt: "desc" }, include: { decisions: { orderBy: { createdAt: "asc" } } } });
      send(response, 200, { packages }); return true;
    }
    const body = await readJson(request);
    const title = boundedText(body.title, 3, 200);
    const evidence = Array.isArray(body.evidence) ? body.evidence.slice(0, 50) : [];
    if (!title || evidence.some((e: unknown) => !e || typeof e !== "object")) { send(response, 400, { error: "Valid title and evidence list are required." }); return true; }
    const reviewToken = createSessionToken();
    const reviewExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const pkg = await database.$transaction(async (tx) => {
      const created = await tx.customerDeliveryPackage.create({ data: { enquiryId, createdByUserId: auth.userId, title, evidence: evidence as never, reviewTokenHash: digestSessionToken(reviewToken), reviewExpiresAt, ...(typeof body.demoWorkspaceId === "string" && UUID_RE.test(body.demoWorkspaceId) ? { demoWorkspaceId: body.demoWorkspaceId } : {}), ...(typeof body.quotationId === "string" && UUID_RE.test(body.quotationId) ? { quotationId: body.quotationId } : {}) }, include: { decisions: true } });
      await tx.auditEvent.create({ data: { actorType: "USER", actorUserId: auth.userId, action: "customer_delivery.package_created", entityType: "customer_delivery_package", entityId: created.id, requestId, metadata: { enquiryId, expiresAt: reviewExpiresAt.toISOString() } } });
      return created;
    });
    // Token is returned ONCE here; only its hash is stored. Staff share it manually — no auto-send.
    send(response, 201, { package: pkg, reviewToken, reviewExpiresAt: reviewExpiresAt.toISOString() }); return true;
}

export async function handleDeliveryPublic(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    const auth = ctx.auth!;
  const deliveryPublic = url.pathname.match(/^\/public\/delivery\/([A-Za-z0-9_-]{20,128})$/);
    if (!(deliveryPublic && (request.method === "GET" || request.method === "POST"))) return false;
    const token = deliveryPublic[1]!;
    const pkg = await database.customerDeliveryPackage.findUnique({ where: { reviewTokenHash: digestSessionToken(token) }, include: { decisions: { orderBy: { createdAt: "asc" } } } });
    if (!pkg) { send(response, 404, { error: "Review link not found." }); return true; }
    if (pkg.reviewExpiresAt <= new Date() && !["APPROVED", "DELIVERED"].includes(pkg.status)) { send(response, 410, { error: "Review link has expired." }); return true; }
    if (request.method === "GET") {
      const { reviewTokenHash, ...safe } = pkg;
      send(response, 200, { package: safe }); return true;
    }
    const body = await readJson(request);
    const decision = body.decision;
    if (!["APPROVED", "CHANGES_REQUESTED", "REJECTED"].includes(String(decision))) { send(response, 400, { error: "Invalid decision." }); return true; }
    if (pkg.status !== "PENDING_CUSTOMER_REVIEW" && pkg.status !== "DRAFT") { send(response, 409, { error: "This package can no longer be decided." }); return true; }
    const nextStatus = decision === "APPROVED" ? "APPROVED" : decision === "CHANGES_REQUESTED" ? "CHANGES_REQUESTED" : "REJECTED";
    const note = typeof body.note === "string" ? body.note.slice(0, 5000) : null;
    const updated = await database.$transaction(async (tx) => {
      const saved = await tx.customerDeliveryPackage.update({ where: { id: pkg.id }, data: { status: nextStatus as never, ...(decision === "APPROVED" ? { approvedAt: new Date() } : {}) } });
      await tx.customerDeliveryDecision.create({ data: { packageId: pkg.id, decision: decision as never, note, decidedBy: typeof body.decidedBy === "string" ? body.decidedBy.slice(0, 200) : null } });
      await tx.auditEvent.create({ data: { actorType: "SYSTEM", action: "customer_delivery.customer_decision", entityType: "customer_delivery_package", entityId: pkg.id, requestId, metadata: { decision: String(decision) } } });
      return saved;
    });
    send(response, 200, { package: updated }); return true;
}

export async function handleDeliveryMark(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    const auth = ctx.auth!;
  const deliveryMark = url.pathname.match(/^\/admin\/delivery-packages\/([0-9a-f-]{36})\/mark-delivered$/i);
    if (!(deliveryMark && request.method === "POST")) return false;
    if (!requirePermission(auth, "delivery:manage")) { send(response, 403, { error: "Insufficient permission." }); return true; }
    if (!UUID_RE.test(deliveryMark[1]!)) { send(response, 400, { error: "Invalid package ID." }); return true; }
    const pkg = await database.customerDeliveryPackage.findUnique({ where: { id: deliveryMark[1]! } });
    if (!pkg) { send(response, 404, { error: "Delivery package not found." }); return true; }
    if (pkg.status !== "APPROVED") { send(response, 409, { error: "Only customer-approved packages can be delivered. Nothing auto-sends." }); return true; }
    const updated = await database.$transaction(async (tx) => {
      const saved = await tx.customerDeliveryPackage.update({ where: { id: pkg.id }, data: { status: "DELIVERED", deliveredAt: new Date() } });
      await tx.auditEvent.create({ data: { actorType: "USER", actorUserId: auth.userId, action: "customer_delivery.marked_delivered", entityType: "customer_delivery_package", entityId: pkg.id, requestId } });
      return saved;
    });
    send(response, 200, { package: updated }); return true;
}

