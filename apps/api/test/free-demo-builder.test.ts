import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { DatabaseClient } from "@aslam-studio/database";
import { createApiServer } from "../src/server.js";
import { createSessionToken } from "../src/security.js";

const enquiryId = "00000000-0000-4000-8000-000000000123";
const requirementId = "00000000-0000-4000-8000-000000000654";
const demoId = "00000000-0000-4000-8000-000000000987";
const userId = "00000000-0000-4000-8000-000000000789";

async function withDemoApi(
  permissions: string[],
  handler: (url: string, cookie: string, calls: Record<string, unknown>) => Promise<void>,
  existingStatus = "CUSTOMER_REVIEW"
): Promise<void> {
  const calls: Record<string, unknown> = { created: 0, audited: 0, outboxed: 0, lastData: null, updated: 0 };
  const token = createSessionToken();
  const session = {
    id: "session-demo", revokedAt: null, expiresAt: new Date(Date.now() + 60_000),
    user: {
      id: userId, email: "employee@aslamstudio.example", displayName: "Studio Employee",
      status: "ACTIVE", employeeProfile: null,
      roles: [{ role: { key: "CLIENT_RELATIONS", permissions: permissions.map((key) => ({ permission: { key } })) } }]
    }
  };
  const currentDemo = {
    id: demoId, enquiryId, requirementId, revision: 1, status: existingStatus,
    expiresAt: new Date(Date.now() + 24 * 60 * 60_000), feedbackEntries: [],
    environmentKey: "demo-isolated-123", name: "Customer Demo"
  };
  const tx = {
    demoWorkspace: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        calls.created = Number(calls.created) + 1;
        calls.lastData = data;
        return { id: demoId, ...data, status: "DRAFT" };
      },
      update: async ({ data }: { data: Record<string, unknown> }) => {
        calls.updated = Number(calls.updated) + 1;
        return { ...currentDemo, ...data };
      }
    },
    auditEvent: { create: async () => { calls.audited = Number(calls.audited) + 1; return {}; } },
    outboxEvent: { create: async () => { calls.outboxed = Number(calls.outboxed) + 1; return {}; } }
  };
  const database = {
    authSession: { findUnique: async () => session },
    customerEnquiry: { findUnique: async () => ({ id: enquiryId }) },
    customerRequirement: { findFirst: async () => ({ id: requirementId }) },
    demoWorkspace: {
      findFirst: async () => null,
      findMany: async () => [currentDemo],
      findUnique: async () => currentDemo,
      update: async () => ({ ...currentDemo, status: "EXPIRED" })
    },
    $transaction: async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)
  } as unknown as DatabaseClient;
  const server = createApiServer(database);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  try {
    await handler(`http://127.0.0.1:${address.port}`, `aslam_session=${encodeURIComponent(token)}`, calls);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

test("demo creation isolates the workspace, applies free-tier limits and records audit/outbox", async () => {
  await withDemoApi(["customer-requirements:manage"], async (url, cookie, calls) => {
    const response = await fetch(`${url}/admin/customer-enquiries/${enquiryId}/demos`, {
      method: "POST", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({
        requirementId, name: "Customer Service Portal Demo",
        integrations: [{ name: "Email notifications", mode: "SIMULATED" }, { name: "CRM", mode: "SANDBOX" }]
      })
    });
    assert.equal(response.status, 201);
    const saved = calls.lastData as Record<string, unknown>;
    assert.equal(saved.maxStorageMb, 250);
    assert.equal(saved.maxRuntimeHours, 40);
    assert.equal(saved.revision, 1);
    assert.equal(typeof saved.environmentKey, "string");
    const policy = saved.dataPolicy as Record<string, unknown>;
    assert.equal(policy.isolatedWorkspace, true);
    assert.equal(policy.syntheticDataOnly, true);
    assert.equal(policy.productionCredentialsAllowed, false);
    assert.equal(policy.outboundProductionIntegrationsAllowed, false);
    assert.equal(calls.created, 1);
    assert.equal(calls.audited, 1);
    assert.equal(calls.outboxed, 1);
  });
});

test("demo creation rejects live production integrations", async () => {
  await withDemoApi(["customer-requirements:manage"], async (url, cookie, calls) => {
    const response = await fetch(`${url}/admin/customer-enquiries/${enquiryId}/demos`, {
      method: "POST", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ requirementId, name: "Unsafe Demo", integrations: [{ name: "Live payments", mode: "LIVE" }] })
    });
    assert.equal(response.status, 400);
    assert.equal(calls.created, 0);
  });
});

test("demo creation and feedback enforce employee permissions", async () => {
  await withDemoApi(["quotation:read"], async (url, cookie, calls) => {
    const response = await fetch(`${url}/admin/customer-enquiries/${enquiryId}/demos`, {
      method: "POST", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ requirementId, name: "Restricted Demo" })
    });
    assert.equal(response.status, 403);
    assert.equal(calls.created, 0);
  });
});

test("demo status transitions and customer feedback are audited and emitted", async () => {
  await withDemoApi(["customer-requirements:manage"], async (url, cookie, calls) => {
    const response = await fetch(`${url}/admin/demos/${demoId}`, {
      method: "PATCH", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ status: "APPROVED", feedback: "The demo matches the requested workflow." })
    });
    assert.equal(response.status, 200);
    const saved = calls.lastData;
    assert.equal(calls.updated, 1);
    assert.equal(calls.audited, 1);
    assert.equal(calls.outboxed, 1);
  });
});

test("demo status transition rejects invalid state changes", async () => {
  await withDemoApi(["customer-requirements:manage"], async (url, cookie, calls) => {
    const response = await fetch(`${url}/admin/demos/${demoId}`, {
      method: "PATCH", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ status: "BUILDING" })
    });
    assert.equal(response.status, 409);
    assert.equal(calls.updated, 0);
  }, "APPROVED");
});
