export const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:4000";
export async function apiFetch(path: string, init: RequestInit = {}) {
  const res = await fetch(`${API_BASE}${path}`, { credentials: "include", headers: { "content-type": "application/json", ...(init.headers ?? {}) }, ...init });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `Request failed (${res.status})`);
  return body as Record<string, unknown>;
}
export const QUICK_CONTROLS = [
  { key: "START_WORK_COMPANY", label: "Start work (company)" },
  { key: "CEO_AWAY_MODE", label: "CEO away mode" },
  { key: "REQUEST_OVERTIME", label: "Request overtime" },
  { key: "PAUSE_NON_URGENT_TASKS", label: "Pause non-urgent tasks" },
] as const;
export const TASK_COLUMNS = [
  { status: "BACKLOG", label: "Backlog" }, { status: "READY", label: "Ready" },
  { status: "IN_PROGRESS", label: "In progress" }, { status: "WAITING_APPROVAL", label: "Waiting approval" },
  { status: "BLOCKED", label: "Blocked" }, { status: "SUCCEEDED", label: "Done" },
] as const;
