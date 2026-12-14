import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { createDatabaseClient, type DatabaseClient } from "@aslam-studio/database";
import { authenticate } from "./auth.js";
import { send } from "./http.js";
import { preAuthRoutes, routes, type HandlerContext } from "./routes/index.js";
import { createMcpRuntime } from "@aslam-studio/mcp";
import { ensureFirstAdmin } from "./first-admin.js";

// Order note: /public/delivery/:token was originally handled AFTER authentication
// (it sits near the end of the old server.ts), so an unauthenticated request
// to that path returned 401 "Authentication required." first. Preserved here:
// deliveryPublic is in `routes` (authenticated) via dashboard.ts, NOT preAuthRoutes,
// to keep status codes identical. The preAuthRoutes entry above documents the
// public token path but is only reached when a session cookie is present...
// To keep behaviour identical we run deliveryPublic in the authenticated phase.

export function createApiServer(database: DatabaseClient) {
  // One runtime per process: the rate limiter and in-flight counter must be shared.
  const mcp = createMcpRuntime({ database });
  return createServer(async (request, response) => {
    const requestId = randomUUID();
    response.setHeader("x-request-id", requestId);
    const url = new URL(request.url ?? "/", "http://localhost");
    try {
      // MCP route runs BEFORE cookie auth: bearer-token auth only. See packages/mcp.
      if (url.pathname === "/mcp") {
        await mcp.handler(request, response);
        return;
      }
      const baseCtx: Omit<HandlerContext, "auth"> = { database, request, response, url, requestId };
      // Pre-auth phase: health, login, logout, public enquiry (old order).
      for (const route of preAuthRoutes) {
        if (route.pattern === "/public/delivery/:token") continue; // handled post-auth below, as before
        if (await route.handler({ ...baseCtx, auth: null })) return;
      }
      const auth = await authenticate(database, request);
      if (!auth) {
        send(response, 401, { error: "Authentication required." });
        return;
      }
      const ctx: HandlerContext = { ...baseCtx, auth };
      for (const route of routes) {
        if (await route.handler(ctx)) return;
      }
      // Delivery public token route was after dashboard routes in old code.
      const { handleDeliveryPublic } = await import("./routes/dashboard.js");
      if (await handleDeliveryPublic(ctx)) return;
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

  // Render Free has no shell, so the first CEO account can come from env.
  // This is a no-op when the variables are absent or a user already exists.
  try {
    const bootstrap = await ensureFirstAdmin(database, process.env);
    if (bootstrap.status === "created") {
      console.log(JSON.stringify({ event: "first_admin.created", email: bootstrap.email }));
    } else if (bootstrap.status === "invalid") {
      process.stderr.write(`First admin bootstrap skipped: ${bootstrap.reason}\n`);
    }
  } catch (error) {
    process.stderr.write(
      `First admin bootstrap failed: ${error instanceof Error ? error.message : "unknown error"}\n`
    );
  }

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
