import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { createDatabaseClient, type DatabaseClient } from "@aslam-studio/database";
import { createSessionToken, digestSessionToken, hashPassword, parseCookies, verifyPassword } from "./security.js";
import { validateCustomerEnquiry } from "./customer-enquiries.js";

const SESSION_COOKIE = "aslam_session";
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 16 * 1024;
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const enquiryAttempts = new Map<string, { count: number; resetAt: number }>();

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

function allowCustomerEnquiry(ip: string): boolean {\n  const now = Date.now();\n  const current = enquiryAttempts.get(ip);\n  if (!current || current.resetAt <= now) {\n    enquiryAttempts.set(ip, { count: 1, resetAt: now + 10 * 60_000 });\n    return true;\n  }\n  current.count += 1;\n  return current.count <= 5;\n}\n\nfunction allowLogin(ip: string): boolean {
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
