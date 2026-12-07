import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { DatabaseClient } from "@aslam-studio/database";
import { createApiServer } from "../src/server.js";
import { createSessionToken, digestSessionToken } from "../src/security.js";

const enquiryId = "00000000-0000-4000-8000-000000000123";

async function withAuthenticatedApi(
  handler: (url: string, cookie: string) => Promise<void>,
  permissions: string[] = ["customer-enquiry:read", "customer-enquiry:manage"],
  enquiryExists = true
): Promise<{ statusUpdate: number; messageCreate: number; audit: number; outbox: number }> {
  const calls = { statusUpdate: 0, messageCreate: 0, audit: 0, outbox: 0 };
  const token = createSessionToken();
  const transactionClient = {
    customerEnquiry: {
      update: async ({ data }: { data: { status: string } }) => {
        calls.statusUpdate += 1;
        return { id: enquiryId, status: data.status, updatedAt: new Date("2026-12-07T00:00:00.000Z") };
      }
    },
    customerEnquiryMessage: {
      create: async ({ data }: { data: { body: string; visibility: string } }) => {
        calls.messageCreate += 1;
        return {
          id: "00000000-0000-4000-8000-000000000456",
          body: data.body,
          visibility: data.visibility,
          createdAt: new Date("2026-12-07T00:00:00.000Z"),
          author: { id: "00000000-0000-4000-8000-000000000789", displayName: "Studio Employee" }
        };
      }
    },
    auditEvent: { create: async () => { calls.audit += 1; return {}; } },
    outboxEvent: { create: async () => { calls.outbox += 1; return {}; } }
  };
  const session = {
    id: "session-1",
    revokedAt: null,
    expiresAt: new Date(Date.now() + 60_000),
    user: {
      id: "00000000-0000-4000-8000-000000000789",
      email: "employee@aslamstudio.example",
      displayName: "Studio Employee",
      status: "ACTIVE",
      employeeProfile: null,
      roles: [{
        role: {
          key: "CEO",
          permissions: permissions.map((key) => ({ permission: { key } }))
        }
      }]
    }
  };
  const database = {
    authSession: { findUnique: async () => session },
    customerEnquiry: {
      findMany: async () => [{
        id: enquiryId, name: "Amina Customer", projectType: "E-commerce website",
        status: "NEW", _count: { messages: 0 }
      }],
      findUnique: async () => enquiryExists ? { id: enquiryId, status: "NEW" } : null
    },
    customerEnquiryMessage: {
      findMany: async () => [{
        id: "00000000-0000-4000-8000-000000000456",
        body: "Need to confirm the product catalogue scope.",
        visibility: "INTERNAL",
        createdAt: new Date("2026-12-07T00:00:00.000Z"),
        author: { id: session.user.id, displayName: session.user.displayName }
      }]
    },
    $transaction: async (callback: (tx: typeof transactionClient) => Promise<unknown>) => callback(transactionClient)
  } as unknown as DatabaseClient;
  const server = createApiServer(database);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  try {
    await handler(`http://127.0.0.1:${address.port}`, `aslam_session=${encodeURIComponent(token)}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
  assert.equal(digestSessionToken(token).length, 64);
  return calls;
}

test("employee enquiry list requires permission and returns scoped enquiry records", async () => {
  const listCalls = await withAuthenticatedApi(async (url, cookie) => {
    const response = await fetch(`${url}/admin/customer-enquiries?status=NEW&limit=20`, {
      headers: { cookie }
    });
    assert.equal(response.status, 200);
    const body = await response.json() as { enquiries: Array<{ id: string; name: string }> };
    assert.equal(body.enquiries[0]?.id, enquiryId);
  });
  assert.deepEqual(listCalls, { statusUpdate: 0, messageCreate: 0, audit: 0, outbox: 0 });

  const deniedCalls = await withAuthenticatedApi(async (url, cookie) => {
    const response = await fetch(`${url}/admin/customer-enquiries`, { headers: { cookie } });
    assert.equal(response.status, 403);
  }, []);
  assert.deepEqual(deniedCalls, { statusUpdate: 0, messageCreate: 0, audit: 0, outbox: 0 });
});

test("employee can change enquiry status with audit and outbox records", async () => {
  const calls = await withAuthenticatedApi(async (url, cookie) => {
    const response = await fetch(`${url}/admin/customer-enquiries/${enquiryId}/status`, {
      method: "PATCH",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ status: "DEMO_IN_PROGRESS" })
    });
    assert.equal(response.status, 200);
    const body = await response.json() as { enquiry: { status: string } };
    assert.equal(body.enquiry.status, "DEMO_IN_PROGRESS");
  });
  assert.deepEqual(calls, { statusUpdate: 1, messageCreate: 0, audit: 1, outbox: 1 });
});

test("employee can add and read private internal enquiry notes", async () => {
  const calls = await withAuthenticatedApi(async (url, cookie) => {
    const created = await fetch(`${url}/admin/customer-enquiries/${enquiryId}/messages`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ body: "Discussed the demo scope with the customer." })
    });
    assert.equal(created.status, 201);
    const createdBody = await created.json() as { message: { visibility: string; body: string } };
    assert.equal(createdBody.message.visibility, "INTERNAL");
    assert.equal(createdBody.message.body, "Discussed the demo scope with the customer.");

    const listed = await fetch(`${url}/admin/customer-enquiries/${enquiryId}/messages`, { headers: { cookie } });
    assert.equal(listed.status, 200);
    const listedBody = await listed.json() as { messages: Array<{ visibility: string }> };
    assert.equal(listedBody.messages[0]?.visibility, "INTERNAL");
  });
  assert.deepEqual(calls, { statusUpdate: 0, messageCreate: 1, audit: 1, outbox: 0 });
});

test("employee enquiry endpoints reject invalid status and unknown enquiries", async () => {
  const invalidCalls = await withAuthenticatedApi(async (url, cookie) => {
    const invalid = await fetch(`${url}/admin/customer-enquiries/${enquiryId}/status`, {
      method: "PATCH",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ status: "PAYMENT_RECEIVED" })
    });
    assert.equal(invalid.status, 400);
  });
  assert.deepEqual(invalidCalls, { statusUpdate: 0, messageCreate: 0, audit: 0, outbox: 0 });

  const missingCalls = await withAuthenticatedApi(async (url, cookie) => {
    const missing = await fetch(`${url}/admin/customer-enquiries/${enquiryId}/messages`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ body: "A note for a missing enquiry." })
    });
    assert.equal(missing.status, 404);
  }, ["customer-enquiry:read", "customer-enquiry:manage"], false);
  assert.deepEqual(missingCalls, { statusUpdate: 0, messageCreate: 0, audit: 0, outbox: 0 });
});
