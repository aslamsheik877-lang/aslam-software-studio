import type { IncomingMessage, ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "@aslam-studio/database";

import { send, readJson, boundedText, optionalBoundedText, stringList, moneyCents, moneyString, clientIp, allowLogin, allowCustomerEnquiry, UUID_RE } from "../http.js";
import { requirePermission, SESSION_COOKIE, SESSION_TTL_MS, type AuthContext } from "../auth.js";

export type HandlerContext = {
  database: DatabaseClient;
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  requestId: string;
  auth: AuthContext | null;
};

export async function handleDemoCollection(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    const auth = ctx.auth!;
  const demoCollectionRoute = url.pathname.match(/^\/admin\/customer-enquiries\/([0-9a-f-]{36})\/demos$/i);
    if (!(demoCollectionRoute && (request.method === "GET" || request.method === "POST"))) return false;
    const enquiryId = demoCollectionRoute[1]!;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(enquiryId)) {
      send(response, 400, { error: "Invalid enquiry ID." }); return true;
    }
    const permission = request.method === "GET" ? "customer-requirements:read" : "customer-requirements:manage";
    if (!requirePermission(auth, permission)) { send(response, 403, { error: "Insufficient permission." }); return true; }
    const enquiry = await database.customerEnquiry.findUnique({ where: { id: enquiryId }, select: { id: true } });
    if (!enquiry) { send(response, 404, { error: "Customer enquiry not found." }); return true; }
    if (request.method === "GET") {
      const demos = await database.demoWorkspace.findMany({
        where: { enquiryId }, orderBy: { revision: "desc" },
        select: { id: true, revision: true, status: true, name: true, previewUrl: true, expiresAt: true,
          maxStorageMb: true, maxRuntimeHours: true, integrationManifest: true, dataPolicy: true,
          buildNotes: true, feedbackEntries: true, previousDemoId: true, approvedAt: true, createdAt: true, updatedAt: true }
      });
      send(response, 200, { demos }); return true;
    }
    const body = await readJson(request);
    const requirementId = boundedText(body.requirementId, 36, 36);
    const name = boundedText(body.name, 3, 160);
    const buildNotes = optionalBoundedText(body.buildNotes, 5000);
    const manifest = Array.isArray(body.integrations) ? body.integrations : [];
    if (!requirementId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requirementId) || !name ||
        manifest.length > 30 || manifest.some((entry) => !entry || typeof entry !== "object" ||
          typeof (entry as Record<string, unknown>).name !== "string" ||
          !["SANDBOX", "SIMULATED"].includes(String((entry as Record<string, unknown>).mode)))) {
      send(response, 400, { error: "A valid requirement, demo name and sandbox/simulated-only integration manifest are required." }); return true;
    }
    const requirement = await database.customerRequirement.findFirst({
      where: { id: requirementId, enquiryId, status: "CURRENT" }, select: { id: true }
    });
    if (!requirement) { send(response, 400, { error: "Demo must reference the current requirements revision." }); return true; }
    const latest = await database.demoWorkspace.findFirst({ where: { enquiryId }, orderBy: { revision: "desc" }, select: { revision: true, id: true } });
    const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
    const environmentKey = `demo-${randomUUID()}`;
    const demo = await database.$transaction(async (tx) => {
      const created = await tx.demoWorkspace.create({
        data: { enquiryId, requirementId, createdByUserId: auth.userId, revision: (latest?.revision ?? 0) + 1,
          name, environmentKey, expiresAt, maxStorageMb: 250, maxRuntimeHours: 40,
          integrationManifest: manifest as never,
          dataPolicy: { isolatedWorkspace: true, syntheticDataOnly: true, productionCredentialsAllowed: false,
            outboundProductionIntegrationsAllowed: false, expiryDays: 14 },
          buildNotes: buildNotes ?? null, previousDemoId: latest?.id ?? null },
        select: { id: true, revision: true, status: true, name: true, environmentKey: true, expiresAt: true,
          maxStorageMb: true, maxRuntimeHours: true, integrationManifest: true, dataPolicy: true }
      });
      await tx.auditEvent.create({ data: { actorType: "USER", actorUserId: auth.userId, action: "demo_workspace.created",
        entityType: "demo_workspace", entityId: created.id, requestId,
        metadata: { enquiryId, requirementId, revision: created.revision, expiresAt: expiresAt.toISOString() } } });
      await tx.outboxEvent.create({ data: { eventKey: randomUUID(), eventType: "customer.demo.created",
        aggregateType: "customer_enquiry", aggregateId: enquiryId, payload: { enquiryId, demoId: created.id, revision: created.revision } } });
      return created;
    });
    send(response, 201, { demo }); return true;
}

export async function handleDemoSingle(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    const auth = ctx.auth!;
  const demoRoute = url.pathname.match(/^\/admin\/demos\/([0-9a-f-]{36})$/i);
    if (!(demoRoute && request.method === "PATCH")) return false;
    const demoId = demoRoute[1]!;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(demoId)) {
      send(response, 400, { error: "Invalid demo ID." }); return true;
    }
    if (!requirePermission(auth, "customer-requirements:manage")) { send(response, 403, { error: "Insufficient permission." }); return true; }
    const body = await readJson(request);
    const current = await database.demoWorkspace.findUnique({ where: { id: demoId } });
    if (!current) { send(response, 404, { error: "Demo workspace not found." }); return true; }
    if (current.expiresAt <= new Date() && current.status !== "EXPIRED") {
      await database.demoWorkspace.update({ where: { id: demoId }, data: { status: "EXPIRED" } });
      send(response, 409, { error: "Demo workspace has expired." }); return true;
    }
    const feedback = typeof body.feedback === "string" ? body.feedback.trim() : "";
    const nextStatus = typeof body.status === "string" ? body.status : "";
    const allowed: Record<string, string[]> = {
      DRAFT: ["BUILDING", "FAILED"], BUILDING: ["READY", "FAILED"],
      READY: ["CUSTOMER_REVIEW", "BUILDING"], CUSTOMER_REVIEW: ["REVISION_REQUESTED", "APPROVED", "BUILDING"],
      REVISION_REQUESTED: ["BUILDING", "ARCHIVED"], FAILED: ["BUILDING", "ARCHIVED"],
      APPROVED: ["ARCHIVED"], EXPIRED: ["ARCHIVED"], ARCHIVED: []
    };
    if (nextStatus && !allowed[current.status]?.includes(nextStatus)) {
      send(response, 409, { error: "Demo status transition is not allowed." }); return true;
    }
    if (!nextStatus && (!feedback || feedback.length > 5000)) {
      send(response, 400, { error: "Provide a valid status transition or feedback (1-5000 characters)." }); return true;
    }
    const feedbackEntries = Array.isArray(current.feedbackEntries) ? current.feedbackEntries as Array<Record<string, unknown>> : [];
    if (feedback) feedbackEntries.push({ body: feedback, authorUserId: auth.userId, createdAt: new Date().toISOString() });
    const updated = await database.$transaction(async (tx) => {
      const saved = await tx.demoWorkspace.update({ where: { id: demoId }, data: {
        ...(nextStatus ? { status: nextStatus as never } : {}),
        ...(feedback ? { feedbackEntries: feedbackEntries as never } : {}),
        ...(typeof body.previewUrl === "string" && body.previewUrl.startsWith("https://") && body.previewUrl.length <= 2048 && !/\s/.test(body.previewUrl) ? { previewUrl: body.previewUrl } : {}),
        ...(typeof body.buildNotes === "string" && body.buildNotes.length <= 5000 ? { buildNotes: body.buildNotes } : {}),
        ...(nextStatus === "APPROVED" ? { approvedAt: new Date() } : {})
      } });
      await tx.auditEvent.create({ data: { actorType: "USER", actorUserId: auth.userId,
        action: feedback ? "demo_workspace.feedback_added" : "demo_workspace.status_changed",
        entityType: "demo_workspace", entityId: demoId, requestId,
        metadata: { from: current.status, to: nextStatus || current.status, feedbackAdded: Boolean(feedback) } } });
      await tx.outboxEvent.create({ data: { eventKey: randomUUID(), eventType: feedback ? "customer.demo.feedback_added" : "customer.demo.status_changed",
        aggregateType: "customer_enquiry", aggregateId: current.enquiryId,
        payload: { enquiryId: current.enquiryId, demoId, status: nextStatus || current.status } } });
      return saved;
    });
    send(response, 200, { demo: updated }); return true;
}

