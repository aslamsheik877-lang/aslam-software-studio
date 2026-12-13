import type { IncomingMessage, ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "@aslam-studio/database";
import { createSessionToken, digestSessionToken, parseCookies, verifyPassword } from "../security.js";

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

export async function handleLogin(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    if (!(request.method === "POST" && url.pathname === "/auth/login")) return false;
    if (!allowLogin(clientIp(request))) {
      send(response, 429, { error: "Too many login attempts." });
      return true;
    }
    const body = await readJson(request);
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!email || !password || email.length > 254 || password.length > 256) {
      send(response, 400, { error: "Valid email and password are required." });
      return true;
    }
    const user = await database.user.findUnique({ where: { email } });
    const valid = Boolean(user?.passwordHash && user.status === "ACTIVE" && await verifyPassword(password, user.passwordHash));
    if (!valid || !user) {
      send(response, 401, { error: "Invalid email or password." });
      return true;
    }
    const token = createSessionToken();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await database.authSession.create({ data: { tokenHash: digestSessionToken(token), userId: user.id, expiresAt } });
    await database.auditEvent.create({ data: { actorType: "USER", actorUserId: user.id, action: "auth.login", entityType: "user", entityId: user.id, requestId } });
    send(response, 200, { user: { id: user.id, email: user.email, displayName: user.displayName }, expiresAt: expiresAt.toISOString() }, {
      "set-cookie": `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`
    });
    return true;
}

export async function handleLogout(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    if (!(request.method === "POST" && url.pathname === "/auth/logout")) return false;
    const token = parseCookies(request.headers.cookie)[SESSION_COOKIE];
    if (token) {
      const session = await database.authSession.findUnique({ where: { tokenHash: digestSessionToken(token) } });
      if (session && !session.revokedAt) {
        await database.authSession.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
        await database.auditEvent.create({ data: { actorType: "USER", actorUserId: session.userId, action: "auth.logout", entityType: "user", entityId: session.userId, requestId } });
      }
    }
    send(response, 200, { status: "logged_out" }, { "set-cookie": `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` });
    return true;
}

export async function handleMe(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    const auth = ctx.auth!;
    if (!(request.method === "GET" && url.pathname === "/auth/me")) return false;
    send(response, 200, { user: auth });
    return true;
}

