import assert from "node:assert/strict";
import { test } from "node:test";
import type { DatabaseClient } from "@aslam-studio/database";
import { runScheduledWork, SCHEDULER_LOCK_KEY } from "../src/scheduler.js";

/**
 * The scheduler is tested with a fake database. The task path needs a real
 * PostgreSQL transaction, so these tests cover the lock and the empty pass.
 */
function fakeDatabase(options: { locked?: boolean; pending?: number } = {}) {
  const state = { locked: options.locked ?? true, releases: 0, lookups: 0 };
  const database = {
    $queryRaw: async (strings: TemplateStringsArray) => {
      const sql = strings.join("?");
      if (sql.includes("pg_try_advisory_lock")) return [{ locked: state.locked }];
      if (sql.includes("pg_advisory_unlock")) {
        state.releases += 1;
        return [{ pg_advisory_unlock: true }];
      }
      throw new Error("Unexpected SQL in scheduler test.");
    },
    outboxEvent: {
      findMany: async () => {
        state.lookups += 1;
        return [];
      },
      count: async () => options.pending ?? 0
    }
  };
  return { database: database as unknown as DatabaseClient, state };
}

test("scheduler lock id is a stable 32-bit integer", () => {
  assert.equal(Number.isInteger(SCHEDULER_LOCK_KEY), true);
  assert.ok(SCHEDULER_LOCK_KEY > 0 && SCHEDULER_LOCK_KEY <= 2_147_483_647);
});

test("scheduler returns null when another run holds the lock", async () => {
  const { database, state } = fakeDatabase({ locked: false });
  const result = await runScheduledWork(database, {});
  assert.equal(result, null);
  assert.equal(state.releases, 0, "a run that did not take the lock must not release it");
});

test("scheduler releases the lock and reports empty work", async () => {
  const { database, state } = fakeDatabase();
  const result = await runScheduledWork(database, {}, { taskBatchSize: 2 });
  assert.deepEqual(result, {
    notifications: { sent: 0, failed: 0 },
    tasks: { processed: 0, failed: 0, remaining: 0 }
  });
  assert.equal(state.releases, 1);
});

test("scheduler keeps a batch size inside the safe range", async () => {
  const { database } = fakeDatabase();
  await assert.rejects(() => runScheduledWork(database, {}, { taskBatchSize: 500 }), /taskBatchSize/);
});

test("scheduler turns no channels on without provider keys", async () => {
  const { database, state } = fakeDatabase();
  await runScheduledWork(database, { RESEND_API_KEY: "only-key-no-sender" });
  // No sender is configured, so the notification consumer returns early and
  // only the task path reads the outbox.
  assert.equal(state.lookups, 1);
});
