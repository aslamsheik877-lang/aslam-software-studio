import { timingSafeEqual } from "node:crypto";
import { runScheduledWork } from "../scheduler.js";

import { send } from "../http.js";
import type { HandlerContext } from "./health.js";

const MIN_TOKEN_LENGTH = 32;

function tokenMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * POST /internal/scheduler/run
 *
 * Called by the free GitHub Actions cron. Protected by SCHEDULER_TOKEN
 * (Authorization: Bearer <token>). Runs before authentication on purpose: a
 * cron job has no session cookie. Without a token the route is disabled.
 */
export async function handleSchedulerRun(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url } = ctx;
  if (!(request.method === "POST" && url.pathname === "/internal/scheduler/run")) return false;

  const expected = process.env.SCHEDULER_TOKEN?.trim() ?? "";
  if (expected.length < MIN_TOKEN_LENGTH) {
    send(response, 503, { error: "Scheduler is not configured." });
    return true;
  }

  const header = request.headers.authorization ?? "";
  const provided = header.startsWith("Bearer ") ? header.slice("Bearer ".length).trim() : "";
  if (!provided || !tokenMatches(provided, expected)) {
    send(response, 401, { error: "Scheduler token is invalid." });
    return true;
  }

  const result = await runScheduledWork(database, process.env);
  if (!result) {
    send(response, 409, { error: "A scheduler run is already active." });
    return true;
  }
  send(response, 200, result);
  return true;
}
