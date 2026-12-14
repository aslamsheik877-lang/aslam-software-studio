import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { DatabaseClient } from "@aslam-studio/database";
import { createApiServer } from "../src/server.js";
import { validateCustomerEnquiry } from "../src/customer-enquiries.js";

const validEnquiry = {
  name: "Amina Customer",
  contactEmail: "amina@example.com",
  companyName: "Amina Trading",
  projectType: "E-commerce website",
  requirements: "I need a product catalogue, customer accounts and order tracking.",
  requestedFeatures: ["Product catalogue", "Customer login", "Order tracking"]
};

test("customer enquiry validation accepts email or phone and normalizes fields", () => {
  const result = validateCustomerEnquiry({ ...validEnquiry, name: "  Amina Customer  " });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.value.name, "Amina Customer");
    assert.deepEqual(result.value.requestedFeatures, validEnquiry.requestedFeatures);
  }
  const phoneOnly = validateCustomerEnquiry({
    name: "Phone Customer",
    contactPhone: "+966 500 000 000",
    projectType: "Business app",
    requirements: "A mobile application for staff attendance and reports."
  });
  assert.equal(phoneOnly.ok, true);
});

test("customer enquiry validation rejects missing contact and unsafe feature payloads", () => {
  const missingContact = validateCustomerEnquiry({
    ...validEnquiry,
    contactEmail: undefined
  });
  assert.deepEqual(missingContact, { ok: false, error: "Provide an email address or phone number." });

  const tooManyFeatures = validateCustomerEnquiry({
    ...validEnquiry,
    requestedFeatures: Array.from({ length: 31 }, (_, index) => `Feature ${index}`)
  });
  assert.equal(tooManyFeatures.ok, false);

  const shortRequirements = validateCustomerEnquiry({ ...validEnquiry, requirements: "Too short" });
  assert.equal(shortRequirements.ok, false);
});

async function withApi(
  handler: (url: string) => Promise<void>,
  options: { persist?: boolean } = {}
): Promise<void> {
  const calls = { enquiry: 0, audit: 0, outbox: 0 };
  const transactionClient = {
    customerEnquiry: {
      create: async () => {
        calls.enquiry += 1;
        return { id: "00000000-0000-4000-8000-000000000123", status: "NEW", createdAt: new Date("2026-12-07T00:00:00.000Z") };
      }
    },
    auditEvent: { create: async () => { calls.audit += 1; return {}; } },
    outboxEvent: { create: async () => { calls.outbox += 1; return {}; } }
  };
  const database = {
    $transaction: async (callback: (tx: typeof transactionClient) => Promise<unknown>) => callback(transactionClient)
  } as unknown as DatabaseClient;
  const server = createApiServer(database);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  try {
    await handler(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
  if (options.persist === false) {
    assert.deepEqual(calls, { enquiry: 0, audit: 0, outbox: 0 });
  } else {
    // Two outbox events: the enquiry event and the acknowledgement email event.
    assert.deepEqual(calls, { enquiry: 1, audit: 1, outbox: 2 });
  }
}

test("public enquiry endpoint persists the enquiry, audit event and outbox event atomically", async () => {
  await withApi(async (url) => {
    const response = await fetch(`${url}/public/customer-enquiries`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(validEnquiry)
    });
    assert.equal(response.status, 201);
    const body = await response.json() as { enquiry: { id: string; status: string } };
    assert.equal(body.enquiry.id, "00000000-0000-4000-8000-000000000123");
    assert.equal(body.enquiry.status, "NEW");
  });
});

test("public enquiry endpoint rejects invalid data and does not write to the database", async () => {
  await withApi(async (url) => {
    const response = await fetch(`${url}/public/customer-enquiries`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "No Contact", projectType: "Website", requirements: "A valid project description with enough detail." })
    });
    assert.equal(response.status, 400);
    const body = await response.json() as { error: string };
    assert.match(body.error, /email address or phone number/);
  }, { persist: false });
});

test("public enquiry endpoint silently drops honeypot submissions", async () => {
  await withApi(async (url) => {
    const response = await fetch(`${url}/public/customer-enquiries`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...validEnquiry, website: "https://spam.example" })
    });
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { status: "received" });
  }, { persist: false });
});
