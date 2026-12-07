import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { DatabaseClient } from "@aslam-studio/database";
import { createApiServer } from "../src/server.js";
import { createSessionToken } from "../src/security.js";

const enquiryId = "00000000-0000-4000-8000-000000000123";
const quotationId = "00000000-0000-4000-8000-000000000321";

async function withApi(
  permissions: string[],
  handler: (url: string, cookie: string, calls: Record<string, unknown>) => Promise<void>
): Promise<void> {
  const calls: Record<string, unknown> = {
    requirementRevision: 2,
    requirementSupersede: 0,
    requirementCreate: 0,
    quotationCreate: 0,
    quotationStatusUpdate: 0,
    audit: 0,
    outbox: 0,
    lastQuotationData: null
  };
  const token = createSessionToken();
  const userId = "00000000-0000-4000-8000-000000000789";
  const session = {
    id: "session-1", revokedAt: null, expiresAt: new Date(Date.now() + 60_000),
    user: {
      id: userId, email: "employee@aslamstudio.example", displayName: "Studio Employee",
      status: "ACTIVE", employeeProfile: null,
      roles: [{ role: { key: "CLIENT_RELATIONS", permissions: permissions.map((key) => ({ permission: { key } })) } }]
    }
  };
  const tx = {
    customerRequirement: {
      findFirst: async () => ({ revision: calls.requirementRevision }),
      updateMany: async () => { calls.requirementSupersede = Number(calls.requirementSupersede) + 1; return { count: 1 }; },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        calls.requirementCreate = Number(calls.requirementCreate) + 1;
        return { id: "00000000-0000-4000-8000-000000000654", ...data, status: "CURRENT" };
      }
    },
    quotation: {
      findFirst: async () => null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        calls.quotationCreate = Number(calls.quotationCreate) + 1;
        calls.lastQuotationData = data;
        return {
          id: quotationId, ...data, status: "DRAFT",
          items: Array.isArray((data.items as { create?: unknown[] })?.create) ? (data.items as { create: unknown[] }).create : []
        };
      },
      update: async ({ data }: { data: { status: string } }) => {
        calls.quotationStatusUpdate = Number(calls.quotationStatusUpdate) + 1;
        return { id: quotationId, status: data.status, items: [] };
      }
    },
    auditEvent: { create: async () => { calls.audit = Number(calls.audit) + 1; return {}; } },
    outboxEvent: { create: async () => { calls.outbox = Number(calls.outbox) + 1; return {}; } }
  };
  const database = {
    authSession: { findUnique: async () => session },
    customerEnquiry: { findUnique: async () => ({ id: enquiryId }) },
    customerRequirement: {
      findFirst: async () => ({ revision: calls.requirementRevision }),
      findMany: async () => [{ id: "req-1", revision: 2, status: "SUPERSEDED" }]
    },
    quotation: {
      findFirst: async () => null,
      findMany: async () => [],
      findUnique: async () => ({ id: quotationId, enquiryId, revision: 1, status: "DRAFT", validUntil: null })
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

const requirementPayload = {
  projectOverview: "A customer portal for managing service requests and account information.",
  businessGoals: ["Reduce manual customer support"],
  functionalRequirements: ["Customer login", "Service request tracking"],
  nonFunctionalRequirements: ["Mobile responsive", "Accessible interface"],
  integrations: ["Existing CRM"],
  constraints: "Must support existing customer records.",
  assumptions: "Customer supplies approved brand assets.",
  acceptanceCriteria: ["Customer can submit and track requests"],
  requestedAiProviders: ["Optional Gemini"],
  hostingPreferences: ["Provider selected after quotation"],
  dataClassification: "Confidential customer data"
};

test("requirements are versioned, previous current revision is superseded and audited", async () => {
  await withApi(["customer-requirements:read", "customer-requirements:manage"], async (url, cookie, calls) => {
    const response = await fetch(`${url}/admin/customer-enquiries/${enquiryId}/requirements`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify(requirementPayload)
    });
    assert.equal(response.status, 201);
    const body = await response.json() as { requirement: { revision: number; status: string } };
    assert.equal(body.requirement.revision, 3);
    assert.equal(body.requirement.status, "CURRENT");
    assert.equal(calls.requirementSupersede, 1);
    assert.equal(calls.requirementCreate, 1);
    assert.equal(calls.audit, 1);
    assert.equal(calls.outbox, 1);

    const list = await fetch(`${url}/admin/customer-enquiries/${enquiryId}/requirements`, { headers: { cookie } });
    assert.equal(list.status, 200);
    const listed = await list.json() as { requirements: Array<{ revision: number }> };
    assert.equal(listed.requirements[0]?.revision, 2);
  });
});

test("requirements endpoints enforce role permission and validate required project overview", async () => {
  await withApi(["quotation:read"], async (url, cookie, calls) => {
    const denied = await fetch(`${url}/admin/customer-enquiries/${enquiryId}/requirements`, {
      method: "POST", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify(requirementPayload)
    });
    assert.equal(denied.status, 403);
    assert.equal(calls.requirementCreate, 0);
  });
  await withApi(["customer-requirements:manage"], async (url, cookie, calls) => {
    const invalid = await fetch(`${url}/admin/customer-enquiries/${enquiryId}/requirements`, {
      method: "POST", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ ...requirementPayload, projectOverview: "short" })
    });
    assert.equal(invalid.status, 400);
    assert.equal(calls.requirementCreate, 0);
  });
});

test("quotation totals are calculated server-side with discount and tax", async () => {
  await withApi(["quotation:read", "quotation:manage"], async (url, cookie, calls) => {
    const response = await fetch(`${url}/admin/customer-enquiries/${enquiryId}/quotations`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({
        title: "Customer Portal Build",
        currency: "SAR",
        scopeSummary: "Design, build and test the customer portal.",
        discountAmount: "10.00",
        taxRateBps: 1000,
        deliveryDays: 30,
        items: [
          { description: "Frontend and dashboard", quantity: 2, unitPrice: "100.00" },
          { description: "Backend API", quantity: 1, unitPrice: "50.00" }
        ]
      })
    });
    assert.equal(response.status, 201);
    const saved = calls.lastQuotationData as { subtotal: string; discountAmount: string; taxAmount: string; totalAmount: string };
    assert.equal(saved.subtotal, "250.00");
    assert.equal(saved.discountAmount, "10.00");
    assert.equal(saved.taxAmount, "24.00");
    assert.equal(saved.totalAmount, "264.00");
    assert.equal(calls.quotationCreate, 1);
    assert.equal(calls.audit, 1);
    assert.equal(calls.outbox, 1);
  });
});

test("quotation rejects invalid amounts and cannot be approved without CEO approval permission", async () => {
  await withApi(["quotation:manage"], async (url, cookie, calls) => {
    const invalid = await fetch(`${url}/admin/customer-enquiries/${enquiryId}/quotations`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({
        title: "Invalid quote", currency: "SAR", scopeSummary: "A valid scope summary.",
        items: [{ description: "Work", quantity: 1, unitPrice: "-5.00" }]
      })
    });
    assert.equal(invalid.status, 400);
    assert.equal(calls.quotationCreate, 0);

    const approval = await fetch(`${url}/admin/quotations/${quotationId}/status`, {
      method: "PATCH", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ status: "APPROVED" })
    });
    assert.equal(approval.status, 403);
    assert.equal(calls.quotationStatusUpdate, 0);
  });
});

test("quotation status transition is audited and published to the outbox", async () => {
  await withApi(["quotation:manage"], async (url, cookie, calls) => {
    const response = await fetch(`${url}/admin/quotations/${quotationId}/status`, {
      method: "PATCH", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ status: "INTERNAL_REVIEW" })
    });
    assert.equal(response.status, 200);
    const body = await response.json() as { quotation: { status: string } };
    assert.equal(body.quotation.status, "INTERNAL_REVIEW");
    assert.equal(calls.quotationStatusUpdate, 1);
    assert.equal(calls.audit, 1);
    assert.equal(calls.outbox, 1);
  });
});
