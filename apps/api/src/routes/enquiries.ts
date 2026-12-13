import type { IncomingMessage, ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "@aslam-studio/database";
import { validateCustomerEnquiry } from "../customer-enquiries.js";
import { verifyTurnstile } from "../lib/turnstile.js";

import { send, readJson, boundedText, optionalBoundedText, stringList, moneyCents, moneyString, clientIp, allowLogin, allowCustomerEnquiry, UUID_RE, CUSTOMER_ENQUIRY_STATUSES } from "../http.js";
import { requirePermission, SESSION_COOKIE, SESSION_TTL_MS, type AuthContext } from "../auth.js";

export type HandlerContext = {
  database: DatabaseClient;
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  requestId: string;
  auth: AuthContext | null;
};

export async function handlePublicCustomerEnquiry(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    if (!(request.method === "POST" && url.pathname === "/public/customer-enquiries")) return false;
    const ip = clientIp(request);
    if (!allowCustomerEnquiry(ip)) {
      send(response, 429, { error: "Too many enquiries. Please try again later." });
      return true;
    }
    const body = await readJson(request);
    // Honeypot: return the same generic acknowledgement without persisting bot submissions.
    if (typeof body.website === "string" && body.website.trim().length > 0) {
      send(response, 202, { status: "received" });
      return true;
    }
    // Spam protection: only enforced when TURNSTILE_SECRET_KEY is configured.
    // Fail closed on a missing/invalid token, a provider error, or a host mismatch.
    const turnstileSecret = process.env.TURNSTILE_SECRET_KEY;
    if (turnstileSecret) {
      const verification = await verifyTurnstile(body.turnstileToken, clientIp(request), {
        secretKey: turnstileSecret,
        expectedHostname: process.env.TURNSTILE_EXPECTED_HOSTNAME
      });
      if (!verification.ok) {
        send(response, 400, { error: "Verification failed" });
        return true;
      }
    }
    const validation = validateCustomerEnquiry(body);
    if (!validation.ok) {
      send(response, 400, { error: validation.error });
      return true;
    }
    const enquiry = await database.$transaction(async (tx) => {
      const created = await tx.customerEnquiry.create({
        data: {
          ...validation.value,
          requestedFeatures: validation.value.requestedFeatures,
          source: "WEBSITE"
        },
        select: { id: true, status: true, createdAt: true }
      });
      await tx.auditEvent.create({
        data: {
          actorType: "SYSTEM",
          action: "customer_enquiry.created",
          entityType: "customer_enquiry",
          entityId: created.id,
          requestId
        }
      });
      await tx.outboxEvent.create({
        data: {
          eventKey: randomUUID(),
          eventType: "customer.enquiry.received",
          aggregateType: "customer_enquiry",
          aggregateId: created.id,
          payload: { enquiryId: created.id }
        }
      });
      // Transactional acknowledgement through the outbox. The worker sends it;
      // this route never calls the email provider directly.
      if (validation.value.contactEmail) {
        await tx.outboxEvent.create({
          data: {
            eventKey: randomUUID(),
            eventType: "EMAIL_SEND_REQUESTED",
            aggregateType: "customer_enquiry",
            aggregateId: created.id,
            payload: {
              to: validation.value.contactEmail,
              template: "enquiry_received",
              data: { name: validation.value.name, enquiryId: created.id }
            }
          }
        });
      }
      return created;
    });
    send(response, 201, { enquiry: { id: enquiry.id, status: enquiry.status, createdAt: enquiry.createdAt } });
    return true;
}

export async function handleListEnquiries(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    const auth = ctx.auth!;
    if (!(request.method === "GET" && url.pathname === "/admin/customer-enquiries")) return false;
    if (!requirePermission(auth, "customer-enquiry:read")) {
      send(response, 403, { error: "Insufficient permission." });
      return true;
    }
    const status = url.searchParams.get("status");
    if (status && !CUSTOMER_ENQUIRY_STATUSES.has(status)) {
      send(response, 400, { error: "Invalid customer enquiry status." });
      return true;
    }
    const limit = Number(url.searchParams.get("limit") ?? "50");
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      send(response, 400, { error: "Limit must be an integer between 1 and 100." });
      return true;
    }
    const enquiries = await database.customerEnquiry.findMany({
      ...(status ? { where: { status: status as never } } : {}),
      orderBy: { createdAt: "desc" },
      take: limit,
      select: {
        id: true, name: true, contactEmail: true, contactPhone: true,
        companyName: true, projectType: true, requirements: true,
        requestedFeatures: true, status: true, createdAt: true, updatedAt: true,
        _count: { select: { messages: true } }
      }
    });
    send(response, 200, { enquiries });
    return true;
}

export async function handleEnquiryStatus(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    const auth = ctx.auth!;
  const enquiryStatusMatch = url.pathname.match(/^\/admin\/customer-enquiries\/([0-9a-f-]{36})\/status$/i);
    if (!(request.method === "PATCH" && enquiryStatusMatch)) return false;
    if (!requirePermission(auth, "customer-enquiry:manage")) {
      send(response, 403, { error: "Insufficient permission." });
      return true;
    }
    const enquiryId = enquiryStatusMatch[1]!;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(enquiryId)) {
      send(response, 400, { error: "Invalid enquiry ID." });
      return true;
    }
    const body = await readJson(request);
    const nextStatus = typeof body.status === "string" ? body.status : "";
    if (!CUSTOMER_ENQUIRY_STATUSES.has(nextStatus)) {
      send(response, 400, { error: "Invalid customer enquiry status." });
      return true;
    }
    const current = await database.customerEnquiry.findUnique({
      where: { id: enquiryId },
      select: { id: true, status: true }
    });
    if (!current) {
      send(response, 404, { error: "Customer enquiry not found." });
      return true;
    }
    const updated = await database.$transaction(async (tx) => {
      const saved = await tx.customerEnquiry.update({
        where: { id: enquiryId },
        data: { status: nextStatus as never },
        select: { id: true, status: true, updatedAt: true }
      });
      await tx.auditEvent.create({
        data: {
          actorType: "USER", actorUserId: auth.userId,
          action: "customer_enquiry.status_changed",
          entityType: "customer_enquiry", entityId: enquiryId, requestId,
          metadata: { from: current.status, to: nextStatus }
        }
      });
      await tx.outboxEvent.create({
        data: {
          eventKey: randomUUID(), eventType: "customer.enquiry.status_changed",
          aggregateType: "customer_enquiry", aggregateId: enquiryId,
          payload: { enquiryId, from: current.status, to: nextStatus }
        }
      });
      return saved;
    });
    send(response, 200, { enquiry: updated });
    return true;
}

export async function handleEnquiryMessages(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    const auth = ctx.auth!;
  const enquiryMessagesMatch = url.pathname.match(/^\/admin\/customer-enquiries\/([0-9a-f-]{36})\/messages$/i);
    if (!(enquiryMessagesMatch)) return false;
    const enquiryId = enquiryMessagesMatch[1]!;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(enquiryId)) {
      send(response, 400, { error: "Invalid enquiry ID." });
      return true;
    }
    if (request.method === "GET") {
      if (!requirePermission(auth, "customer-enquiry:read")) {
        send(response, 403, { error: "Insufficient permission." });
        return true;
      }
      const enquiry = await database.customerEnquiry.findUnique({ where: { id: enquiryId }, select: { id: true } });
      if (!enquiry) {
        send(response, 404, { error: "Customer enquiry not found." });
        return true;
      }
      const messages = await database.customerEnquiryMessage.findMany({
        where: { enquiryId },
        orderBy: { createdAt: "asc" },
        select: {
          id: true, body: true, visibility: true, createdAt: true,
          author: { select: { id: true, displayName: true } }
        }
      });
      send(response, 200, { messages });
      return true;
    }
    if (request.method === "POST") {
      if (!requirePermission(auth, "customer-enquiry:manage")) {
        send(response, 403, { error: "Insufficient permission." });
        return true;
      }
      const enquiry = await database.customerEnquiry.findUnique({ where: { id: enquiryId }, select: { id: true } });
      if (!enquiry) {
        send(response, 404, { error: "Customer enquiry not found." });
        return true;
      }
      const body = await readJson(request);
      const note = typeof body.body === "string" ? body.body.trim() : "";
      if (!note || note.length > 5_000) {
        send(response, 400, { error: "Internal note must contain 1-5000 characters." });
        return true;
      }
      const message = await database.$transaction(async (tx) => {
        const created = await tx.customerEnquiryMessage.create({
          data: { enquiryId, authorUserId: auth.userId, body: note, visibility: "INTERNAL" },
          select: {
            id: true, body: true, visibility: true, createdAt: true,
            author: { select: { id: true, displayName: true } }
          }
        });
        await tx.auditEvent.create({
          data: {
            actorType: "USER", actorUserId: auth.userId,
            action: "customer_enquiry.internal_note_added",
            entityType: "customer_enquiry", entityId: enquiryId, requestId
          }
        });
        return created;
      });
      send(response, 201, { message });
      return true;
    }
    return true;
}

