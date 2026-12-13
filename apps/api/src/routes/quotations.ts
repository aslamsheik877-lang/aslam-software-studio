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

export async function handleQuotationCollection(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    const auth = ctx.auth!;
  const quotationCollectionRoute = url.pathname.match(/^\/admin\/customer-enquiries\/([0-9a-f-]{36})\/quotations$/i);
    if (!(quotationCollectionRoute && (request.method === "GET" || request.method === "POST"))) return false;
    const enquiryId = quotationCollectionRoute[1]!;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(enquiryId)) {
      send(response, 400, { error: "Invalid enquiry ID." });
      return true;
    }
    const permission = request.method === "GET" ? "quotation:read" : "quotation:manage";
    if (!requirePermission(auth, permission)) {
      send(response, 403, { error: "Insufficient permission." });
      return true;
    }
    const enquiry = await database.customerEnquiry.findUnique({ where: { id: enquiryId }, select: { id: true } });
    if (!enquiry) {
      send(response, 404, { error: "Customer enquiry not found." });
      return true;
    }
    if (request.method === "GET") {
      const quotations = await database.quotation.findMany({
        where: { enquiryId }, orderBy: { revision: "desc" },
        include: { items: { orderBy: { position: "asc" } } }
      });
      send(response, 200, { quotations });
      return true;
    }
    const body = await readJson(request);
    const title = boundedText(body.title, 3, 160);
    const currency = typeof body.currency === "string" ? body.currency.trim().toUpperCase() : "";
    const scopeSummary = boundedText(body.scopeSummary, 10, 10_000);
    const rawItems = body.items;
    const discountCents = body.discountAmount === undefined ? 0 : moneyCents(body.discountAmount);
    const taxRateBps = body.taxRateBps === undefined ? 0 : typeof body.taxRateBps === "number" ? body.taxRateBps : Number.NaN;
    const deliveryDays = body.deliveryDays === undefined || body.deliveryDays === null ? null : typeof body.deliveryDays === "number" ? body.deliveryDays : Number.NaN;
    const validUntil = body.validUntil === undefined || body.validUntil === null || body.validUntil === ""
      ? null : new Date(String(body.validUntil));
    const assumptions = optionalBoundedText(body.assumptions, 5_000);
    const exclusions = optionalBoundedText(body.exclusions, 5_000);
    const paymentTerms = optionalBoundedText(body.paymentTerms, 5_000);
    if (!title || !/^[A-Z]{3}$/.test(currency) || !scopeSummary ||
        !Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > 50 ||
        discountCents === null || !Number.isInteger(taxRateBps) || taxRateBps < 0 || taxRateBps > 10000 ||
        (deliveryDays !== null && (!Number.isInteger(deliveryDays) || deliveryDays < 1 || deliveryDays > 3650)) ||
        (validUntil && Number.isNaN(validUntil.getTime())) ||
        assumptions === undefined || exclusions === undefined || paymentTerms === undefined) {
      send(response, 400, { error: "Invalid quotation details, currency, dates, tax, discount or line items." });
      return true;
    }
    const items: Array<{ description: string; quantity: number; unitPriceCents: number; lineTotalCents: number; position: number }> = [];
    let subtotalCents = 0;
    for (let index = 0; index < rawItems.length; index += 1) {
      const item = rawItems[index] as Record<string, unknown>;
      const description = boundedText(item.description, 2, 500);
      const quantity = item.quantity;
      const unitPriceCents = moneyCents(item.unitPrice);
      if (!description || !Number.isInteger(quantity) || Number(quantity) < 1 || Number(quantity) > 100000 ||
          unitPriceCents === null || unitPriceCents < 0) {
        send(response, 400, { error: "Each line item needs a description, positive quantity and non-negative two-decimal unit price." });
        return true;
      }
      const lineTotalCents = Number(quantity) * unitPriceCents;
      if (!Number.isSafeInteger(lineTotalCents) || !Number.isSafeInteger(subtotalCents + lineTotalCents)) {
        send(response, 400, { error: "Quotation amount is too large." });
        return true;
      }
      subtotalCents += lineTotalCents;
      items.push({ description, quantity: Number(quantity), unitPriceCents, lineTotalCents, position: index + 1 });
    }
    if (discountCents > subtotalCents) {
      send(response, 400, { error: "Discount cannot exceed subtotal." });
      return true;
    }
    const taxableCents = subtotalCents - discountCents;
    const taxCents = Math.round((taxableCents * taxRateBps) / 10000);
    const totalCents = taxableCents + taxCents;
    if (![taxCents, totalCents].every(Number.isSafeInteger)) {
      send(response, 400, { error: "Quotation total is too large." });
      return true;
    }
    const created = await database.$transaction(async (tx) => {
      const latest = await tx.quotation.findFirst({
        where: { enquiryId }, orderBy: { revision: "desc" }, select: { revision: true }
      });
      const revision = (latest?.revision ?? 0) + 1;
      const record = await tx.quotation.create({
        data: {
          enquiryId, revision, createdByUserId: auth.userId, title, currency,
          subtotal: moneyString(subtotalCents), discountAmount: moneyString(discountCents),
          taxRateBps, taxAmount: moneyString(taxCents), totalAmount: moneyString(totalCents),
          scopeSummary, assumptions, exclusions, paymentTerms, deliveryDays, validUntil,
          items: { create: items.map((item) => ({
            position: item.position, description: item.description, quantity: item.quantity,
            unitPrice: moneyString(item.unitPriceCents), lineTotal: moneyString(item.lineTotalCents)
          })) }
        },
        include: { items: { orderBy: { position: "asc" } } }
      });
      await tx.auditEvent.create({
        data: {
          actorType: "USER", actorUserId: auth.userId,
          action: "quotation.draft_created", entityType: "quotation",
          entityId: record.id, requestId, metadata: { enquiryId, revision, currency, totalAmount: moneyString(totalCents) }
        }
      });
      await tx.outboxEvent.create({
        data: {
          eventKey: randomUUID(), eventType: "customer.quotation.draft_created",
          aggregateType: "customer_enquiry", aggregateId: enquiryId,
          payload: { enquiryId, quotationId: record.id, revision }
        }
      });
      return record;
    });
    send(response, 201, { quotation: created });
    return true;
}

export async function handleQuotationStatus(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    const auth = ctx.auth!;
  const quotationStatusRoute = url.pathname.match(/^\/admin\/quotations\/([0-9a-f-]{36})\/status$/i);
    if (!(quotationStatusRoute && request.method === "PATCH")) return false;
    const quotationId = quotationStatusRoute[1]!;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(quotationId)) {
      send(response, 400, { error: "Invalid quotation ID." });
      return true;
    }
    const body = await readJson(request);
    const nextStatus = typeof body.status === "string" ? body.status : "";
    const needsApproval = nextStatus === "APPROVED";
    const needsManagement = ["INTERNAL_REVIEW", "SENT", "ACCEPTED", "DECLINED", "EXPIRED"].includes(nextStatus);
    if (needsApproval ? !requirePermission(auth, "quotation:approve") :
        needsManagement ? !requirePermission(auth, "quotation:manage") : true) {
      send(response, 403, { error: "Insufficient permission for this quotation transition." });
      return true;
    }
    const current = await database.quotation.findUnique({
      where: { id: quotationId }, select: { id: true, enquiryId: true, revision: true, status: true, validUntil: true }
    });
    if (!current) {
      send(response, 404, { error: "Quotation not found." });
      return true;
    }
    const transitions: Record<string, string[]> = {
      DRAFT: ["INTERNAL_REVIEW"],
      INTERNAL_REVIEW: ["DRAFT", "APPROVED"],
      APPROVED: ["SENT"],
      SENT: ["ACCEPTED", "DECLINED", "EXPIRED"]
    };
    if (!transitions[current.status]?.includes(nextStatus) ||
        (nextStatus === "EXPIRED" && current.validUntil && current.validUntil > new Date()) ||
        (nextStatus === "SENT" && current.validUntil && current.validUntil <= new Date())) {
      send(response, 409, { error: "Quotation status transition is not allowed." });
      return true;
    }
    const updated = await database.$transaction(async (tx) => {
      const saved = await tx.quotation.update({
        where: { id: quotationId }, data: { status: nextStatus as never },
        include: { items: { orderBy: { position: "asc" } } }
      });
      await tx.auditEvent.create({
        data: {
          actorType: "USER", actorUserId: auth.userId,
          action: "quotation.status_changed", entityType: "quotation",
          entityId: quotationId, requestId,
          metadata: { enquiryId: current.enquiryId, revision: current.revision, from: current.status, to: nextStatus }
        }
      });
      await tx.outboxEvent.create({
        data: {
          eventKey: randomUUID(), eventType: "customer.quotation.status_changed",
          aggregateType: "customer_enquiry", aggregateId: current.enquiryId,
          payload: { enquiryId: current.enquiryId, quotationId, from: current.status, to: nextStatus }
        }
      });
      return saved;
    });
    send(response, 200, { quotation: updated });
    return true;
}

