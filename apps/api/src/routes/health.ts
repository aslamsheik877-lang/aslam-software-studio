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

export async function handleHealth(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    if (!(request.method === "GET" && url.pathname === "/health")) return false;
    await database.$queryRaw`SELECT 1`;
    send(response, 200, { status: "ok", service: "aslam-api", requestId });
    return true;
}

