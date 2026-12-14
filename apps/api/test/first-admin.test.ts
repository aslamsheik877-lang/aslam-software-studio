import assert from "node:assert/strict";
import { test } from "node:test";
import type { DatabaseClient } from "@aslam-studio/database";
import { ensureFirstAdmin } from "../src/first-admin.js";

type FakeOptions = {
  users?: number;
  role?: boolean;
  existingEmail?: string;
};

function fakeDatabase(options: FakeOptions = {}) {
  const state = {
    users: options.users ?? 0,
    created: [] as Array<{ email: string; displayName: string }>,
    roles: [] as string[],
    audits: [] as string[]
  };

  const database = {
    user: {
      count: async () => state.users,
      findUnique: async ({ where }: { where: { email: string } }) =>
        options.existingEmail === where.email ? { id: "u-existing", email: where.email } : null
    },
    role: {
      findUnique: async ({ where }: { where: { key: string } }) =>
        options.role === false ? null : { id: `role-${where.key}` }
    },
    userRole: {
      create: async ({ data }: { data: { roleId: string } }) => {
        state.roles.push(data.roleId);
        return {};
      }
    },
    auditEvent: {
      create: async ({ data }: { data: { action: string } }) => {
        state.audits.push(data.action);
        return {};
      }
    },
    $transaction: async (run: (tx: unknown) => Promise<unknown>) =>
      run({
        user: {
          create: async ({ data }: { data: { email: string; displayName: string } }) => {
            state.created.push({ email: data.email, displayName: data.displayName });
            state.users += 1;
            return { id: "u-new", email: data.email };
          }
        },
        userRole: {
          create: async ({ data }: { data: { roleId: string } }) => {
            state.roles.push(data.roleId);
            return {};
          }
        },
        auditEvent: {
          create: async ({ data }: { data: { action: string } }) => {
            state.audits.push(data.action);
            return {};
          }
        }
      })
  };

  return { database: database as unknown as DatabaseClient, state };
}

const env = {
  BOOTSTRAP_ADMIN_EMAIL: "Ceo@Example.com",
  BOOTSTRAP_ADMIN_PASSWORD: "a-long-enough-password",
  BOOTSTRAP_ADMIN_NAME: "Owner"
};

test("first admin is created on an empty database", async () => {
  const { database, state } = fakeDatabase();
  const result = await ensureFirstAdmin(database, env);
  assert.deepEqual(result, { status: "created", email: "ceo@example.com" });
  assert.equal(state.created.length, 1);
  assert.equal(state.created[0]?.email, "ceo@example.com");
  assert.deepEqual(state.roles, ["role-CEO"]);
  assert.deepEqual(state.audits, ["identity.bootstrap.created"]);
});

test("first admin does nothing when a user already exists", async () => {
  const { database, state } = fakeDatabase({ users: 3 });
  const result = await ensureFirstAdmin(database, env);
  assert.deepEqual(result, { status: "skipped", reason: "users-exist" });
  assert.equal(state.created.length, 0);
});

test("first admin is disabled when variables are missing", async () => {
  const { database, state } = fakeDatabase();
  const result = await ensureFirstAdmin(database, { BOOTSTRAP_ADMIN_EMAIL: "ceo@example.com" });
  assert.deepEqual(result, { status: "disabled" });
  assert.equal(state.created.length, 0);
});

test("first admin rejects a short password before it touches the database", async () => {
  const { database, state } = fakeDatabase();
  const result = await ensureFirstAdmin(database, { ...env, BOOTSTRAP_ADMIN_PASSWORD: "short" });
  assert.equal(result.status, "invalid");
  assert.equal(state.created.length, 0);
});

test("first admin reports a missing CEO role", async () => {
  const { database } = fakeDatabase({ role: false });
  const result = await ensureFirstAdmin(database, env);
  assert.equal(result.status, "invalid");
  assert.match(result.status === "invalid" ? result.reason : "", /CEO role is missing/);
});
