import type { IncomingMessage, ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "@aslam-studio/database";
import { hashPassword } from "../security.js";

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

export async function handleIdentities(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    const auth = ctx.auth!;
    if (!(request.method === "GET" && url.pathname === "/admin/identities")) return false;
    if (!requirePermission(auth, "identity:read")) {
      send(response, 403, { error: "Insufficient permission." });
      return true;
    }
    const identities = await database.employeeProfile.findMany({
      where: { kind: "AI" },
      orderBy: { employeeCode: "asc" },
      select: { id: true, employeeCode: true, displayName: true, jobTitle: true, status: true, agentRole: true }
    });
    send(response, 200, { identities });
    return true;
}

export async function handleCreateUser(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
  const auth = ctx.auth!;
    if (!(request.method === "POST" && url.pathname === "/admin/users")) return false;

    if (!requirePermission(auth, "identity:manage")) {
      send(response, 403, { error: "Insufficient permission." });
      return true;
    }
    const body = await readJson(request);
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const displayName = typeof body.displayName === "string" ? body.displayName.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    const roleKey = typeof body.roleKey === "string" ? body.roleKey : "";
    if (!email.includes("@") || email.length > 254 || !displayName || displayName.length > 120 || !roleKey) {
      send(response, 400, { error: "Valid email, displayName and roleKey are required." });
      return true;
    }
    let passwordHash: string;
    try { passwordHash = await hashPassword(password); }
    catch { send(response, 400, { error: "Password must contain 12-256 characters." }); return true; }
    const role = await database.role.findUnique({ where: { key: roleKey } });
    if (!role) { send(response, 400, { error: "Unknown role." }); return true; }
    const created = await database.$transaction(async (tx) => {
      const newUser = await tx.user.create({ data: { email, displayName, passwordHash } });
      await tx.userRole.create({ data: { userId: newUser.id, roleId: role.id } });
      await tx.auditEvent.create({ data: { actorType: "USER", actorUserId: auth.userId, action: "identity.user.created", entityType: "user", entityId: newUser.id, requestId, metadata: { roleKey } } });
      return newUser;
    });
    send(response, 201, { user: { id: created.id, email: created.email, displayName: created.displayName } });
    return true;
}

