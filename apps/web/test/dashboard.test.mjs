import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../src/components/Dashboard.tsx", import.meta.url), "utf8");
test("dashboard has CEO overview, board, employees and quick controls", () => {
  for (const s of ["Pending approvals", "Task board", "AI employees by department", "Quick Controls", "Create task"]) assert.ok(src.includes(s), s);
});
test("quick controls use confirm dialog and audit wording", () => {
  assert.ok(src.includes("Confirm Quick Control")); assert.ok(src.includes("audit log"));
});
test("accessible patterns present", () => {
  assert.ok(src.includes('role="status"')); assert.ok(src.includes('role="alert"')); assert.ok(src.includes('aria-live="polite"'));
});
test("4 quick controls defined", () => {
  const api = readFileSync(new URL("../src/lib/api.ts", import.meta.url), "utf8");
  for (const k of ["START_WORK_COMPANY", "CEO_AWAY_MODE", "REQUEST_OVERTIME", "PAUSE_NON_URGENT_TASKS"]) assert.ok(api.includes(k), k);
});
