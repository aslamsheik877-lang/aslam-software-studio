import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { createDatabaseClient, type DatabaseClient } from "@aslam-studio/database";
import { createStudioTaskWithOutbox, requestStudioTaskApproval, decideStudioTaskApproval } from "@aslam-studio/task-workflow";
import { createSessionToken, digestSessionToken, hashPassword, parseCookies, verifyPassword } from "./security.js";
import { validateCustomerEnquiry } from "./customer-enquiries.js";

const SESSION_COOKIE = "aslam_session";
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 16 * 1024;
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const enquiryAttempts = new Map<string, { count: number; resetAt: number }>();
const CUSTOMER_ENQUIRY_STATUSES = new Set([
  "NEW", "QUALIFYING", "DEMO_IN_PROGRESS", "DEMO_READY", "QUOTED",
  "AWAITING_ADVANCE", "APPROVED", "DECLINED", "CONVERTED", "CLOSED"
]);
const TASK_STATUSES = new Set(["BACKLOG", "READY", "QUEUED", "IN_PROGRESS", "BLOCKED", "WAITING_APPROVAL", "SUCCEEDED", "FAILED", "CANCELLED"]);
const TASK_PRIORITIES = new Set(["LOW", "NORMAL", "HIGH", "URGENT"]);
const TASK_TRANSITIONS: Record<string, string[]> = {
  BACKLOG: ["READY", "CANCELLED"], READY: ["QUEUED", "BLOCKED", "CANCELLED", "WAITING_APPROVAL"],
  QUEUED: ["IN_PROGRESS", "BLOCKED", "CANCELLED"], IN_PROGRESS: ["BLOCKED", "WAITING_APPROVAL", "SUCCEEDED", "FAILED", "CANCELLED"],
  BLOCKED: ["READY", "CANCELLED"], WAITING_APPROVAL: ["READY", "BLOCKED"], FAILED: ["READY", "CANCELLED"], SUCCEEDED: [], CANCELLED: []
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type AuthContext = {
  userId: string;
  email: string | null;
  displayName: string;
  roles: string[];
  permissions: string[];
  employee: { id: string; employeeCode: string; kind: string; agentRole: string | null } | null;
};

function send(response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", ...headers });
  response.end(JSON.stringify(body));
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = "";
  for await (const chunk of request) {
    raw += chunk.toString();
    if (Buffer.byteLength(raw) > MAX_BODY_BYTES) throw new Error("Request body too large.");
  }
  if (!raw) return {};
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("JSON object required.");
  return value as Record<string, unknown>;
}

function clientIp(request: IncomingMessage): string {
  return request.socket.remoteAddress ?? "unknown";
}

function allowCustomerEnquiry(ip: string): boolean {
  const now = Date.now();
  const current = enquiryAttempts.get(ip);
  if (!current || current.resetAt <= now) {
    enquiryAttempts.set(ip, { count: 1, resetAt: now + 10 * 60_000 });
    return true;
  }
  current.count += 1;
  return current.count <= 5;
}

function allowLogin(ip: string): boolean {
  const now = Date.now();
  const current = loginAttempts.get(ip);
  if (!current || current.resetAt <= now) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  current.count += 1;
  return current.count <= 10;
}

async function authenticate(database: DatabaseClient, request: IncomingMessage): Promise<AuthContext | null> {
  const token = parseCookies(request.headers.cookie)[SESSION_COOKIE];
  if (!token || token.length > 128) return null;
  const session = await database.authSession.findUnique({
    where: { tokenHash: digestSessionToken(token) },
    include: {
      user: {
        include: {
          roles: {
            include: {
              role: { include: { permissions: { include: { permission: true } } } }
            }
          },
          employeeProfile: true
        }
      }
    }
  });
  if (!session || session.revokedAt || session.expiresAt <= new Date() || session.user.status !== "ACTIVE") return null;
  return {
    userId: session.user.id,
    email: session.user.email,
    displayName: session.user.displayName,
    roles: session.user.roles.map((entry) => entry.role.key),
    permissions: session.user.roles.flatMap((entry) => entry.role.permissions.map((item) => item.permission.key)),
    employee: session.user.employeeProfile ? {
      id: session.user.employeeProfile.id,
      employeeCode: session.user.employeeProfile.employeeCode,
      kind: session.user.employeeProfile.kind,
      agentRole: session.user.employeeProfile.agentRole
    } : null
  };
}

function requirePermission(auth: AuthContext | null, permission: string): boolean {
  return Boolean(auth && auth.permissions.includes(permission));
}


function boundedText(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null;
  const result = value.trim();
  return result.length >= min && result.length <= max ? result : null;
}

function optionalBoundedText(value: unknown, max: number): string | null | undefined {
  if (value === undefined || value === null || value === "") return null;
  return boundedText(value, 1, max) ?? undefined;
}

function stringList(value: unknown, maxItems = 40, maxLength = 500): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maxItems) return null;
  const result: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") return null;
    const item = entry.trim();
    if (!item || item.length > maxLength) return null;
    result.push(item);
  }
  return result;
}

function moneyCents(value: unknown): number | null {
  if (!(typeof value === "number" || typeof value === "string")) return null;
  const raw = String(value).trim();
  if (!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(raw)) return null;
  const [whole = "0", fraction = ""] = raw.split(".");
  const cents = Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
  return Number.isSafeInteger(cents) ? cents : null;
}

function moneyString(cents: number): string {
  return (cents / 100).toFixed(2);
}

export function createApiServer(database: DatabaseClient) {
  return createServer(async (request, response) => {
    const requestId = randomUUID();
    response.setHeader("x-request-id", requestId);
    const url = new URL(request.url ?? "/", "http://localhost");
    try {
      if (request.method === "GET" && url.pathname === "/health") {
        await database.$queryRaw`SELECT 1`;
        send(response, 200, { status: "ok", service: "aslam-api", requestId });
        return;
      }

      if (request.method === "POST" && url.pathname === "/auth/login") {
        if (!allowLogin(clientIp(request))) {
          send(response, 429, { error: "Too many login attempts." });
          return;
        }
        const body = await readJson(request);
        const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
        const password = typeof body.password === "string" ? body.password : "";
        if (!email || !password || email.length > 254 || password.length > 256) {
          send(response, 400, { error: "Valid email and password are required." });
          return;
        }
        const user = await database.user.findUnique({ where: { email } });
        const valid = Boolean(user?.passwordHash && user.status === "ACTIVE" && await verifyPassword(password, user.passwordHash));
        if (!valid || !user) {
          send(response, 401, { error: "Invalid email or password." });
          return;
        }
        const token = createSessionToken();
        const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
        await database.authSession.create({ data: { tokenHash: digestSessionToken(token), userId: user.id, expiresAt } });
        await database.auditEvent.create({ data: { actorType: "USER", actorUserId: user.id, action: "auth.login", entityType: "user", entityId: user.id, requestId } });
        send(response, 200, { user: { id: user.id, email: user.email, displayName: user.displayName }, expiresAt: expiresAt.toISOString() }, {
          "set-cookie": `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`
        });
        return;
      }

      if (request.method === "POST" && url.pathname === "/auth/logout") {
        const token = parseCookies(request.headers.cookie)[SESSION_COOKIE];
        if (token) {
          const session = await database.authSession.findUnique({ where: { tokenHash: digestSessionToken(token) } });
          if (session && !session.revokedAt) {
            await database.authSession.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
            await database.auditEvent.create({ data: { actorType: "USER", actorUserId: session.userId, action: "auth.logout", entityType: "user", entityId: session.userId, requestId } });
          }
        }
        send(response, 200, { status: "logged_out" }, { "set-cookie": `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` });
        return;
      }

      if (request.method === "POST" && url.pathname === "/public/customer-enquiries") {
        const ip = clientIp(request);
        if (!allowCustomerEnquiry(ip)) {
          send(response, 429, { error: "Too many enquiries. Please try again later." });
          return;
        }
        const body = await readJson(request);
        // Honeypot: return the same generic acknowledgement without persisting bot submissions.
        if (typeof body.website === "string" && body.website.trim().length > 0) {
          send(response, 202, { status: "received" });
          return;
        }
        const validation = validateCustomerEnquiry(body);
        if (!validation.ok) {
          send(response, 400, { error: validation.error });
          return;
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
          return created;
        });
        send(response, 201, { enquiry: { id: enquiry.id, status: enquiry.status, createdAt: enquiry.createdAt } });
        return;
      }

      const auth = await authenticate(database, request);
      if (!auth) {
        send(response, 401, { error: "Authentication required." });
        return;
      }

      if (request.method === "GET" && url.pathname === "/auth/me") {
        send(response, 200, { user: auth });
        return;
      }

      if (request.method === "GET" && url.pathname === "/admin/customer-enquiries") {
        if (!requirePermission(auth, "customer-enquiry:read")) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        const status = url.searchParams.get("status");
        if (status && !CUSTOMER_ENQUIRY_STATUSES.has(status)) {
          send(response, 400, { error: "Invalid customer enquiry status." });
          return;
        }
        const limit = Number(url.searchParams.get("limit") ?? "50");
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
          send(response, 400, { error: "Limit must be an integer between 1 and 100." });
          return;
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
        return;
      }

      const enquiryStatusMatch = url.pathname.match(/^\/admin\/customer-enquiries\/([0-9a-f-]{36})\/status$/i);
      if (request.method === "PATCH" && enquiryStatusMatch) {
        if (!requirePermission(auth, "customer-enquiry:manage")) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        const enquiryId = enquiryStatusMatch[1]!;
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(enquiryId)) {
          send(response, 400, { error: "Invalid enquiry ID." });
          return;
        }
        const body = await readJson(request);
        const nextStatus = typeof body.status === "string" ? body.status : "";
        if (!CUSTOMER_ENQUIRY_STATUSES.has(nextStatus)) {
          send(response, 400, { error: "Invalid customer enquiry status." });
          return;
        }
        const current = await database.customerEnquiry.findUnique({
          where: { id: enquiryId },
          select: { id: true, status: true }
        });
        if (!current) {
          send(response, 404, { error: "Customer enquiry not found." });
          return;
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
        return;
      }

      const enquiryMessagesMatch = url.pathname.match(/^\/admin\/customer-enquiries\/([0-9a-f-]{36})\/messages$/i);
      if (enquiryMessagesMatch) {
        const enquiryId = enquiryMessagesMatch[1]!;
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(enquiryId)) {
          send(response, 400, { error: "Invalid enquiry ID." });
          return;
        }
        if (request.method === "GET") {
          if (!requirePermission(auth, "customer-enquiry:read")) {
            send(response, 403, { error: "Insufficient permission." });
            return;
          }
          const enquiry = await database.customerEnquiry.findUnique({ where: { id: enquiryId }, select: { id: true } });
          if (!enquiry) {
            send(response, 404, { error: "Customer enquiry not found." });
            return;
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
          return;
        }
        if (request.method === "POST") {
          if (!requirePermission(auth, "customer-enquiry:manage")) {
            send(response, 403, { error: "Insufficient permission." });
            return;
          }
          const enquiry = await database.customerEnquiry.findUnique({ where: { id: enquiryId }, select: { id: true } });
          if (!enquiry) {
            send(response, 404, { error: "Customer enquiry not found." });
            return;
          }
          const body = await readJson(request);
          const note = typeof body.body === "string" ? body.body.trim() : "";
          if (!note || note.length > 5_000) {
            send(response, 400, { error: "Internal note must contain 1-5000 characters." });
            return;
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
          return;
        }
      }


      const requirementRoute = url.pathname.match(/^\/admin\/customer-enquiries\/([0-9a-f-]{36})\/requirements$/i);
      if (requirementRoute && (request.method === "GET" || request.method === "POST")) {
        const enquiryId = requirementRoute[1]!;
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(enquiryId)) {
          send(response, 400, { error: "Invalid enquiry ID." });
          return;
        }
        const permission = request.method === "GET" ? "customer-requirements:read" : "customer-requirements:manage";
        if (!requirePermission(auth, permission)) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        const enquiry = await database.customerEnquiry.findUnique({ where: { id: enquiryId }, select: { id: true } });
        if (!enquiry) {
          send(response, 404, { error: "Customer enquiry not found." });
          return;
        }
        if (request.method === "GET") {
          const revisions = await database.customerRequirement.findMany({
            where: { enquiryId }, orderBy: { revision: "desc" }
          });
          send(response, 200, { requirements: revisions });
          return;
        }
        const body = await readJson(request);
        const projectOverview = boundedText(body.projectOverview, 10, 10_000);
        const businessGoals = stringList(body.businessGoals);
        const functionalRequirements = stringList(body.functionalRequirements);
        const nonFunctionalRequirements = stringList(body.nonFunctionalRequirements);
        const integrations = stringList(body.integrations);
        const acceptanceCriteria = stringList(body.acceptanceCriteria);
        const requestedAiProviders = stringList(body.requestedAiProviders, 20, 120);
        const hostingPreferences = stringList(body.hostingPreferences, 20, 120);
        const constraints = optionalBoundedText(body.constraints, 5_000);
        const assumptions = optionalBoundedText(body.assumptions, 5_000);
        const dataClassification = optionalBoundedText(body.dataClassification, 120);
        if (!projectOverview || !businessGoals || !functionalRequirements || !nonFunctionalRequirements ||
            !integrations || !acceptanceCriteria || !requestedAiProviders || !hostingPreferences ||
            constraints === undefined || assumptions === undefined || dataClassification === undefined) {
          send(response, 400, { error: "Invalid requirements. Provide a 10-10000 character overview and valid bounded lists/text fields." });
          return;
        }
        const created = await database.$transaction(async (tx) => {
          const latest = await tx.customerRequirement.findFirst({
            where: { enquiryId }, orderBy: { revision: "desc" }, select: { revision: true }
          });
          const revision = (latest?.revision ?? 0) + 1;
          await tx.customerRequirement.updateMany({
            where: { enquiryId, status: "CURRENT" }, data: { status: "SUPERSEDED" }
          });
          const record = await tx.customerRequirement.create({
            data: {
              enquiryId, revision, createdByUserId: auth.userId, projectOverview,
              businessGoals, functionalRequirements, nonFunctionalRequirements,
              integrations, constraints, assumptions, acceptanceCriteria,
              requestedAiProviders, hostingPreferences, dataClassification
            }
          });
          await tx.auditEvent.create({
            data: {
              actorType: "USER", actorUserId: auth.userId,
              action: "customer_requirements.revision_created",
              entityType: "customer_requirement", entityId: record.id, requestId,
              metadata: { enquiryId, revision }
            }
          });
          await tx.outboxEvent.create({
            data: {
              eventKey: randomUUID(), eventType: "customer.requirements.revision_created",
              aggregateType: "customer_enquiry", aggregateId: enquiryId,
              payload: { enquiryId, requirementId: record.id, revision }
            }
          });
          return record;
        });
        send(response, 201, { requirement: created });
        return;
      }

      const quotationCollectionRoute = url.pathname.match(/^\/admin\/customer-enquiries\/([0-9a-f-]{36})\/quotations$/i);
      if (quotationCollectionRoute && (request.method === "GET" || request.method === "POST")) {
        const enquiryId = quotationCollectionRoute[1]!;
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(enquiryId)) {
          send(response, 400, { error: "Invalid enquiry ID." });
          return;
        }
        const permission = request.method === "GET" ? "quotation:read" : "quotation:manage";
        if (!requirePermission(auth, permission)) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        const enquiry = await database.customerEnquiry.findUnique({ where: { id: enquiryId }, select: { id: true } });
        if (!enquiry) {
          send(response, 404, { error: "Customer enquiry not found." });
          return;
        }
        if (request.method === "GET") {
          const quotations = await database.quotation.findMany({
            where: { enquiryId }, orderBy: { revision: "desc" },
            include: { items: { orderBy: { position: "asc" } } }
          });
          send(response, 200, { quotations });
          return;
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
          return;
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
            return;
          }
          const lineTotalCents = Number(quantity) * unitPriceCents;
          if (!Number.isSafeInteger(lineTotalCents) || !Number.isSafeInteger(subtotalCents + lineTotalCents)) {
            send(response, 400, { error: "Quotation amount is too large." });
            return;
          }
          subtotalCents += lineTotalCents;
          items.push({ description, quantity: Number(quantity), unitPriceCents, lineTotalCents, position: index + 1 });
        }
        if (discountCents > subtotalCents) {
          send(response, 400, { error: "Discount cannot exceed subtotal." });
          return;
        }
        const taxableCents = subtotalCents - discountCents;
        const taxCents = Math.round((taxableCents * taxRateBps) / 10000);
        const totalCents = taxableCents + taxCents;
        if (![taxCents, totalCents].every(Number.isSafeInteger)) {
          send(response, 400, { error: "Quotation total is too large." });
          return;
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
        return;
      }

      const quotationStatusRoute = url.pathname.match(/^\/admin\/quotations\/([0-9a-f-]{36})\/status$/i);
      if (quotationStatusRoute && request.method === "PATCH") {
        const quotationId = quotationStatusRoute[1]!;
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(quotationId)) {
          send(response, 400, { error: "Invalid quotation ID." });
          return;
        }
        const body = await readJson(request);
        const nextStatus = typeof body.status === "string" ? body.status : "";
        const needsApproval = nextStatus === "APPROVED";
        const needsManagement = ["INTERNAL_REVIEW", "SENT", "ACCEPTED", "DECLINED", "EXPIRED"].includes(nextStatus);
        if (needsApproval ? !requirePermission(auth, "quotation:approve") :
            needsManagement ? !requirePermission(auth, "quotation:manage") : true) {
          send(response, 403, { error: "Insufficient permission for this quotation transition." });
          return;
        }
        const current = await database.quotation.findUnique({
          where: { id: quotationId }, select: { id: true, enquiryId: true, revision: true, status: true, validUntil: true }
        });
        if (!current) {
          send(response, 404, { error: "Quotation not found." });
          return;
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
          return;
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
        return;
      }


      const demoCollectionRoute = url.pathname.match(/^\/admin\/customer-enquiries\/([0-9a-f-]{36})\/demos$/i);
      if (demoCollectionRoute && (request.method === "GET" || request.method === "POST")) {
        const enquiryId = demoCollectionRoute[1]!;
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(enquiryId)) {
          send(response, 400, { error: "Invalid enquiry ID." }); return;
        }
        const permission = request.method === "GET" ? "customer-requirements:read" : "customer-requirements:manage";
        if (!requirePermission(auth, permission)) { send(response, 403, { error: "Insufficient permission." }); return; }
        const enquiry = await database.customerEnquiry.findUnique({ where: { id: enquiryId }, select: { id: true } });
        if (!enquiry) { send(response, 404, { error: "Customer enquiry not found." }); return; }
        if (request.method === "GET") {
          const demos = await database.demoWorkspace.findMany({
            where: { enquiryId }, orderBy: { revision: "desc" },
            select: { id: true, revision: true, status: true, name: true, previewUrl: true, expiresAt: true,
              maxStorageMb: true, maxRuntimeHours: true, integrationManifest: true, dataPolicy: true,
              buildNotes: true, feedbackEntries: true, previousDemoId: true, approvedAt: true, createdAt: true, updatedAt: true }
          });
          send(response, 200, { demos }); return;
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
          send(response, 400, { error: "A valid requirement, demo name and sandbox/simulated-only integration manifest are required." }); return;
        }
        const requirement = await database.customerRequirement.findFirst({
          where: { id: requirementId, enquiryId, status: "CURRENT" }, select: { id: true }
        });
        if (!requirement) { send(response, 400, { error: "Demo must reference the current requirements revision." }); return; }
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
        send(response, 201, { demo }); return;
      }

      const demoRoute = url.pathname.match(/^\/admin\/demos\/([0-9a-f-]{36})$/i);
      if (demoRoute && request.method === "PATCH") {
        const demoId = demoRoute[1]!;
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(demoId)) {
          send(response, 400, { error: "Invalid demo ID." }); return;
        }
        if (!requirePermission(auth, "customer-requirements:manage")) { send(response, 403, { error: "Insufficient permission." }); return; }
        const body = await readJson(request);
        const current = await database.demoWorkspace.findUnique({ where: { id: demoId } });
        if (!current) { send(response, 404, { error: "Demo workspace not found." }); return; }
        if (current.expiresAt <= new Date() && current.status !== "EXPIRED") {
          await database.demoWorkspace.update({ where: { id: demoId }, data: { status: "EXPIRED" } });
          send(response, 409, { error: "Demo workspace has expired." }); return;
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
          send(response, 409, { error: "Demo status transition is not allowed." }); return;
        }
        if (!nextStatus && (!feedback || feedback.length > 5000)) {
          send(response, 400, { error: "Provide a valid status transition or feedback (1-5000 characters)." }); return;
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
        send(response, 200, { demo: updated }); return;
      }

      if (request.method === "GET" && url.pathname === "/admin/identities") {
        if (!requirePermission(auth, "identity:read")) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        const identities = await database.employeeProfile.findMany({
          where: { kind: "AI" },
          orderBy: { employeeCode: "asc" },
          select: { id: true, employeeCode: true, displayName: true, jobTitle: true, status: true, agentRole: true }
        });
        send(response, 200, { identities });
        return;
      }

      if (request.method === "POST" && url.pathname === "/admin/users") {
        if (!requirePermission(auth, "identity:manage")) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        const body = await readJson(request);
        const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
        const displayName = typeof body.displayName === "string" ? body.displayName.trim() : "";
        const password = typeof body.password === "string" ? body.password : "";
        const roleKey = typeof body.roleKey === "string" ? body.roleKey : "";
        if (!email.includes("@") || email.length > 254 || !displayName || displayName.length > 120 || !roleKey) {
          send(response, 400, { error: "Valid email, displayName and roleKey are required." });
          return;
        }
        let passwordHash: string;
        try { passwordHash = await hashPassword(password); }
        catch { send(response, 400, { error: "Password must contain 12-256 characters." }); return; }
        const role = await database.role.findUnique({ where: { key: roleKey } });
        if (!role) { send(response, 400, { error: "Unknown role." }); return; }
        const created = await database.$transaction(async (tx) => {
          const newUser = await tx.user.create({ data: { email, displayName, passwordHash } });
          await tx.userRole.create({ data: { userId: newUser.id, roleId: role.id } });
          await tx.auditEvent.create({ data: { actorType: "USER", actorUserId: auth.userId, action: "identity.user.created", entityType: "user", entityId: newUser.id, requestId, metadata: { roleKey } } });
          return newUser;
        });
        send(response, 201, { user: { id: created.id, email: created.email, displayName: created.displayName } });
        return;
      }

      // --- Tasks (Phase 2): create, status, approval. Role-based via permissions. ---
      if (request.method === "POST" && url.pathname === "/tasks") {
        if (!requirePermission(auth, "task:create")) { send(response, 403, { error: "Insufficient permission." }); return; }
        const body = await readJson(request);
        const title = boundedText(body.title, 3, 200);
        const description = optionalBoundedText(body.description, 5000);
        const idempotencyKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey.trim() : "";
        const taskType = typeof body.taskType === "string" ? body.taskType.trim() : "foundation.echo";
        const priority = typeof body.priority === "string" ? body.priority : "NORMAL";
        const payload = (body.payload && typeof body.payload === "object" && !Array.isArray(body.payload)) ? body.payload as Record<string, unknown> : null;
        if (!title || description === undefined || !/^[a-zA-Z0-9_-]{8,128}$/.test(idempotencyKey) || !TASK_PRIORITIES.has(priority) || !payload) {
          send(response, 400, { error: "Valid title (3-200), idempotencyKey (8-128), priority and payload object are required." }); return;
        }
        try {
          const result = await createStudioTaskWithOutbox(database, { idempotencyKey, title, ...(description ? { description } : {}), priority: priority as never, taskType: taskType || "foundation.echo", payload });
          await database.auditEvent.create({ data: { actorType: "USER", actorUserId: auth.userId, action: result.created ? "task.created" : "task.create_deduplicated", entityType: "task", entityId: result.taskId, requestId } }).catch(() => undefined);
          const task = await database.task.findUnique({ where: { id: result.taskId } }).catch(() => null);
          send(response, result.created ? 201 : 200, { task: task ?? { id: result.taskId }, created: result.created, outboxEventId: result.outboxEventId });
        } catch (e) { send(response, 400, { error: e instanceof Error ? e.message : "Task create failed." }); }
        return;
      }
      if (request.method === "GET" && url.pathname === "/tasks") {
        if (!requirePermission(auth, "task:read")) { send(response, 403, { error: "Insufficient permission." }); return; }
        const status = url.searchParams.get("status");
        if (status && !TASK_STATUSES.has(status)) { send(response, 400, { error: "Invalid task status." }); return; }
        const limit = Number(url.searchParams.get("limit") ?? "50");
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) { send(response, 400, { error: "Limit must be 1-100." }); return; }
        const tasks = await database.task.findMany({ ...(status ? { where: { status: status as never } } : {}), orderBy: { createdAt: "desc" }, take: limit });
        send(response, 200, { tasks }); return;
      }
      const taskRoute = url.pathname.match(/^\/tasks\/([0-9a-f-]{36})$/i);
      if (taskRoute && request.method === "GET") {
        if (!requirePermission(auth, "task:read")) { send(response, 403, { error: "Insufficient permission." }); return; }
        if (!UUID_RE.test(taskRoute[1]!)) { send(response, 400, { error: "Invalid task ID." }); return; }
        const task = await database.task.findUnique({ where: { id: taskRoute[1]! }, include: { statusHistory: { orderBy: { createdAt: "asc" } }, approvals: { orderBy: { requestedAt: "desc" } } } });
        if (!task) { send(response, 404, { error: "Task not found." }); return; }
        send(response, 200, { task }); return;
      }
      const taskStatusRoute = url.pathname.match(/^\/tasks\/([0-9a-f-]{36})\/status$/i);
      if (taskStatusRoute && request.method === "PATCH") {
        if (!requirePermission(auth, "task:update")) { send(response, 403, { error: "Insufficient permission." }); return; }
        if (!UUID_RE.test(taskStatusRoute[1]!)) { send(response, 400, { error: "Invalid task ID." }); return; }
        const body = await readJson(request);
        const next = typeof body.status === "string" ? body.status : "";
        if (!TASK_STATUSES.has(next)) { send(response, 400, { error: "Invalid task status." }); return; }
        const current = await database.task.findUnique({ where: { id: taskStatusRoute[1]! }, select: { id: true, status: true } });
        if (!current) { send(response, 404, { error: "Task not found." }); return; }
        if (!TASK_TRANSITIONS[current.status]?.includes(next)) { send(response, 409, { error: "Task status transition is not allowed." }); return; }
        const updated = await database.$transaction(async (tx) => {
          const saved = await tx.task.update({ where: { id: current.id }, data: { status: next as never } });
          await tx.taskStatusHistory.create({ data: { taskId: current.id, fromStatus: current.status, toStatus: next as never, changedByUserId: auth.userId } });
          return saved;
        });
        send(response, 200, { task: updated }); return;
      }
      if (request.method === "POST" && url.pathname === "/tasks/approvals") {
        if (!requirePermission(auth, "task:approve")) { send(response, 403, { error: "Insufficient permission." }); return; }
        const body = await readJson(request);
        const taskId = typeof body.taskId === "string" ? body.taskId : "";
        const reason = typeof body.reason === "string" ? body.reason.trim() : "";
        if (!UUID_RE.test(taskId) || !reason || reason.length > 2000) { send(response, 400, { error: "Valid taskId and reason (1-2000) are required." }); return; }
        try { const r = await requestStudioTaskApproval(database, { taskId, requestedByUserId: auth.userId, reason }); send(response, 201, { approvalId: r.approvalId }); }
        catch (e) { send(response, 409, { error: e instanceof Error ? e.message : "Approval request failed." }); }
        return;
      }
      const approvalDecision = url.pathname.match(/^\/tasks\/approvals\/([0-9a-f-]{36})\/decision$/i);
      if (approvalDecision && request.method === "POST") {
        if (!requirePermission(auth, "task:approve")) { send(response, 403, { error: "Insufficient permission." }); return; }
        if (!UUID_RE.test(approvalDecision[1]!)) { send(response, 400, { error: "Invalid approval ID." }); return; }
        const body = await readJson(request);
        const decision = body.decision === "APPROVED" || body.decision === "REJECTED" ? body.decision : null;
        if (!decision) { send(response, 400, { error: "decision must be APPROVED or REJECTED." }); return; }
        try { const r = await decideStudioTaskApproval(database, { approvalId: approvalDecision[1]!, decidedByUserId: auth.userId, decision, ...(typeof body.decisionNote === "string" ? { decisionNote: body.decisionNote.slice(0, 2000) } : {}) }); send(response, 200, r); }
        catch (e) { send(response, 409, { error: e instanceof Error ? e.message : "Approval decision failed." }); }
        return;
      }

      // --- Dashboard / Quick Controls / customer delivery (Phase 7 + 11) ---
      if (request.method === "GET" && url.pathname === "/dashboard/overview") {
        if (!requirePermission(auth, "dashboard:read")) { send(response, 403, { error: "Insufficient permission." }); return; }
        const [total, pendingApprovals, inProgress, byDept] = await Promise.all([
          database.task.count(), database.approval.count({ where: { status: "PENDING" } }), database.task.count({ where: { status: "IN_PROGRESS" } }),
          database.employeeProfile.groupBy({ by: ["departmentId"], where: { kind: "AI" }, _count: { _all: true } }).catch(() => [] as Array<{ departmentId: string | null; _count: { _all: number } }>),
        ]);
        send(response, 200, { totalTasks: total, pendingApprovals, inProgress, employeesByDepartment: byDept }); return;
      }
      if (request.method === "GET" && url.pathname === "/employees") {
        if (!requirePermission(auth, "employee:read")) { send(response, 403, { error: "Insufficient permission." }); return; }
        const employees = await database.employeeProfile.findMany({ where: { kind: "AI" }, orderBy: [{ departmentId: "asc" }, { employeeCode: "asc" }], include: { department: true } });
        // inventory.csv has 25 AI employees; DB may hold fewer until seeded — return both counts honestly.
        send(response, 200, { employees, count: employees.length }); return;
      }
      const QC_TYPES = new Set(["START_WORK_COMPANY", "CEO_AWAY_MODE", "REQUEST_OVERTIME", "PAUSE_NON_URGENT_TASKS"]);
      if (request.method === "POST" && url.pathname === "/quick-controls") {
        if (!requirePermission(auth, "quick-control:execute")) { send(response, 403, { error: "Insufficient permission." }); return; }
        const body = await readJson(request);
        const control = typeof body.control === "string" ? body.control : "";
        if (!QC_TYPES.has(control) || body.confirmed !== true) { send(response, 400, { error: "Valid control and confirmed=true are required." }); return; }
        const created = await database.$transaction(async (tx) => {
          const rec = await tx.quickControlRequest.create({ data: { control: control as never, requestedByUserId: auth.userId, approvedByUserId: auth.userId, status: "APPROVED", decidedAt: new Date(), executedAt: new Date(), requestPayload: { confirmed: true, source: "dashboard" } as never } });
          await tx.auditEvent.create({ data: { actorType: "USER", actorUserId: auth.userId, action: "quick_control.executed", entityType: "quick_control_request", entityId: rec.id, requestId, metadata: { control } } });
          return rec;
        });
        send(response, 201, { quickControl: created }); return;
      }
      if (request.method === "GET" && url.pathname === "/quick-controls") {
        if (!requirePermission(auth, "quick-control:read")) { send(response, 403, { error: "Insufficient permission." }); return; }
        const items = await database.quickControlRequest.findMany({ orderBy: { requestedAt: "desc" }, take: 50 });
        send(response, 200, { quickControls: items }); return;
      }

      // --- Customer delivery (Phase 11): token review link, no auto-send ---
      const deliveryCreate = url.pathname.match(/^\/admin\/customer-enquiries\/([0-9a-f-]{36})\/delivery-packages$/i);
      if (deliveryCreate && (request.method === "POST" || request.method === "GET")) {
        if (!UUID_RE.test(deliveryCreate[1]!)) { send(response, 400, { error: "Invalid enquiry ID." }); return; }
        const perm = request.method === "GET" ? "delivery:read" : "delivery:manage";
        if (!requirePermission(auth, perm)) { send(response, 403, { error: "Insufficient permission." }); return; }
        const enquiryId = deliveryCreate[1]!;
        const enquiry = await database.customerEnquiry.findUnique({ where: { id: enquiryId }, select: { id: true } });
        if (!enquiry) { send(response, 404, { error: "Customer enquiry not found." }); return; }
        if (request.method === "GET") {
          const packages = await database.customerDeliveryPackage.findMany({ where: { enquiryId }, orderBy: { createdAt: "desc" }, include: { decisions: { orderBy: { createdAt: "asc" } } } });
          send(response, 200, { packages }); return;
        }
        const body = await readJson(request);
        const title = boundedText(body.title, 3, 200);
        const evidence = Array.isArray(body.evidence) ? body.evidence.slice(0, 50) : [];
        if (!title || evidence.some((e: unknown) => !e || typeof e !== "object")) { send(response, 400, { error: "Valid title and evidence list are required." }); return; }
        const reviewToken = createSessionToken();
        const reviewExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
        const pkg = await database.$transaction(async (tx) => {
          const created = await tx.customerDeliveryPackage.create({ data: { enquiryId, createdByUserId: auth.userId, title, evidence: evidence as never, reviewTokenHash: digestSessionToken(reviewToken), reviewExpiresAt, ...(typeof body.demoWorkspaceId === "string" && UUID_RE.test(body.demoWorkspaceId) ? { demoWorkspaceId: body.demoWorkspaceId } : {}), ...(typeof body.quotationId === "string" && UUID_RE.test(body.quotationId) ? { quotationId: body.quotationId } : {}) }, include: { decisions: true } });
          await tx.auditEvent.create({ data: { actorType: "USER", actorUserId: auth.userId, action: "customer_delivery.package_created", entityType: "customer_delivery_package", entityId: created.id, requestId, metadata: { enquiryId, expiresAt: reviewExpiresAt.toISOString() } } });
          return created;
        });
        // Token is returned ONCE here; only its hash is stored. Staff share it manually — no auto-send.
        send(response, 201, { package: pkg, reviewToken, reviewExpiresAt: reviewExpiresAt.toISOString() }); return;
      }
      const deliveryPublic = url.pathname.match(/^\/public\/delivery\/([A-Za-z0-9_-]{20,128})$/);
      if (deliveryPublic && (request.method === "GET" || request.method === "POST")) {
        const token = deliveryPublic[1]!;
        const pkg = await database.customerDeliveryPackage.findUnique({ where: { reviewTokenHash: digestSessionToken(token) }, include: { decisions: { orderBy: { createdAt: "asc" } } } });
        if (!pkg) { send(response, 404, { error: "Review link not found." }); return; }
        if (pkg.reviewExpiresAt <= new Date() && !["APPROVED", "DELIVERED"].includes(pkg.status)) { send(response, 410, { error: "Review link has expired." }); return; }
        if (request.method === "GET") {
          const { reviewTokenHash, ...safe } = pkg;
          send(response, 200, { package: safe }); return;
        }
        const body = await readJson(request);
        const decision = body.decision;
        if (!["APPROVED", "CHANGES_REQUESTED", "REJECTED"].includes(String(decision))) { send(response, 400, { error: "Invalid decision." }); return; }
        if (pkg.status !== "PENDING_CUSTOMER_REVIEW" && pkg.status !== "DRAFT") { send(response, 409, { error: "This package can no longer be decided." }); return; }
        const nextStatus = decision === "APPROVED" ? "APPROVED" : decision === "CHANGES_REQUESTED" ? "CHANGES_REQUESTED" : "REJECTED";
        const note = typeof body.note === "string" ? body.note.slice(0, 5000) : null;
        const updated = await database.$transaction(async (tx) => {
          const saved = await tx.customerDeliveryPackage.update({ where: { id: pkg.id }, data: { status: nextStatus as never, ...(decision === "APPROVED" ? { approvedAt: new Date() } : {}) } });
          await tx.customerDeliveryDecision.create({ data: { packageId: pkg.id, decision: decision as never, note, decidedBy: typeof body.decidedBy === "string" ? body.decidedBy.slice(0, 200) : null } });
          await tx.auditEvent.create({ data: { actorType: "SYSTEM", action: "customer_delivery.customer_decision", entityType: "customer_delivery_package", entityId: pkg.id, requestId, metadata: { decision: String(decision) } } });
          return saved;
        });
        send(response, 200, { package: updated }); return;
      }
      const deliveryMark = url.pathname.match(/^\/admin\/delivery-packages\/([0-9a-f-]{36})\/mark-delivered$/i);
      if (deliveryMark && request.method === "POST") {
        if (!requirePermission(auth, "delivery:manage")) { send(response, 403, { error: "Insufficient permission." }); return; }
        if (!UUID_RE.test(deliveryMark[1]!)) { send(response, 400, { error: "Invalid package ID." }); return; }
        const pkg = await database.customerDeliveryPackage.findUnique({ where: { id: deliveryMark[1]! } });
        if (!pkg) { send(response, 404, { error: "Delivery package not found." }); return; }
        if (pkg.status !== "APPROVED") { send(response, 409, { error: "Only customer-approved packages can be delivered. Nothing auto-sends." }); return; }
        const updated = await database.$transaction(async (tx) => {
          const saved = await tx.customerDeliveryPackage.update({ where: { id: pkg.id }, data: { status: "DELIVERED", deliveredAt: new Date() } });
          await tx.auditEvent.create({ data: { actorType: "USER", actorUserId: auth.userId, action: "customer_delivery.marked_delivered", entityType: "customer_delivery_package", entityId: pkg.id, requestId } });
          return saved;
        });
        send(response, 200, { package: updated }); return;
      }

      send(response, 404, { error: "Route not found." });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unexpected server error.";
      const status = message === "Request body too large." ? 413 : message.includes("JSON") ? 400 : 500;
      if (status === 500) {
        console.error(JSON.stringify({ requestId, error: message }));
        send(response, 500, { error: "Internal server error.", requestId });
      } else send(response, status, { error: message });
    }
  });
}

export async function startApi(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required.");
  const database = createDatabaseClient(connectionString);
  await database.$connect();
  const port = Number(process.env.PORT ?? "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be a valid TCP port.");
  const server = createApiServer(database);
  server.listen(port, "0.0.0.0");
  const shutdown = async () => {
    server.close();
    await database.$disconnect();
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}

if (process.argv[1]?.endsWith("/server.js")) {
  startApi().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
