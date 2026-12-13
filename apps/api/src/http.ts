import type { IncomingMessage, ServerResponse } from "node:http";

export const MAX_BODY_BYTES = 16 * 1024;
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const enquiryAttempts = new Map<string, { count: number; resetAt: number }>();

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function send(response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", ...headers });
  response.end(JSON.stringify(body));
}

export async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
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

export function clientIp(request: IncomingMessage): string {
  return request.socket.remoteAddress ?? "unknown";
}

export function allowCustomerEnquiry(ip: string): boolean {
  const now = Date.now();
  const current = enquiryAttempts.get(ip);
  if (!current || current.resetAt <= now) {
    enquiryAttempts.set(ip, { count: 1, resetAt: now + 10 * 60_000 });
    return true;
  }
  current.count += 1;
  return current.count <= 5;
}

export function allowLogin(ip: string): boolean {
  const now = Date.now();
  const current = loginAttempts.get(ip);
  if (!current || current.resetAt <= now) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  current.count += 1;
  return current.count <= 10;
}

export function boundedText(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null;
  const result = value.trim();
  return result.length >= min && result.length <= max ? result : null;
}

export function optionalBoundedText(value: unknown, max: number): string | null | undefined {
  if (value === undefined || value === null || value === "") return null;
  return boundedText(value, 1, max) ?? undefined;
}

export function stringList(value: unknown, maxItems = 40, maxLength = 500): string[] | null {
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

export function moneyCents(value: unknown): number | null {
  if (!(typeof value === "number" || typeof value === "string")) return null;
  const raw = String(value).trim();
  if (!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(raw)) return null;
  const [whole = "0", fraction = ""] = raw.split(".");
  const cents = Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
  return Number.isSafeInteger(cents) ? cents : null;
}

export function moneyString(cents: number): string {
  return (cents / 100).toFixed(2);
}

export const CUSTOMER_ENQUIRY_STATUSES = new Set([
  "NEW", "QUALIFYING", "DEMO_IN_PROGRESS", "DEMO_READY", "QUOTED",
  "AWAITING_ADVANCE", "APPROVED", "DECLINED", "CONVERTED", "CLOSED"
]);
export const TASK_STATUSES = new Set(["BACKLOG", "READY", "QUEUED", "IN_PROGRESS", "BLOCKED", "WAITING_APPROVAL", "SUCCEEDED", "FAILED", "CANCELLED"]);
export const TASK_PRIORITIES = new Set(["LOW", "NORMAL", "HIGH", "URGENT"]);
export const TASK_TRANSITIONS: Record<string, string[]> = {
  BACKLOG: ["READY", "CANCELLED"], READY: ["QUEUED", "BLOCKED", "CANCELLED", "WAITING_APPROVAL"],
  QUEUED: ["IN_PROGRESS", "BLOCKED", "CANCELLED"], IN_PROGRESS: ["BLOCKED", "WAITING_APPROVAL", "SUCCEEDED", "FAILED", "CANCELLED"],
  BLOCKED: ["READY", "CANCELLED"], WAITING_APPROVAL: ["READY", "BLOCKED"], FAILED: ["READY", "CANCELLED"], SUCCEEDED: [], CANCELLED: []
};
export const QC_TYPES = new Set(["START_WORK_COMPANY", "CEO_AWAY_MODE", "REQUEST_OVERTIME", "PAUSE_NON_URGENT_TASKS"]);
