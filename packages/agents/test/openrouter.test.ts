import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { getCodingAgent } from "../src/index.js";
import {
  createOpenRouterAdapter,
  createProviderFromEnv,
  parseAllowedModels
} from "../src/providers/index.js";

const envelope = {
  choices: [{ message: { content: JSON.stringify({ ok: true, n: 2 }) } }],
  usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 }
};

function fakeFetchOk(capture?: (body: unknown) => void) {
  return async (_input: string | URL, init?: RequestInit) => {
    capture?.(JSON.parse(String(init?.body ?? "{}")));
    return new Response(JSON.stringify(envelope), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  };
}

const base = { apiKey: "test-key-not-real", model: "google/gemini-2.0-flash" };

test("generateStructured returns parsed JSON, usage and cost (mocked)", async () => {
  let body: unknown;
  const adapter = createOpenRouterAdapter(
    { ...base, inputUsdPer1M: 1, outputUsdPer1M: 2 },
    fakeFetchOk((value) => {
      body = value;
    })
  );
  const result = await adapter.generateStructured({ system: "JSON only", prompt: "hi" });
  assert.equal(result.provider, "openrouter");
  assert.deepEqual(result.content, { ok: true, n: 2 });
  assert.equal(result.usage.totalTokens, 150);
  assert.equal((body as { model: string }).model, "google/gemini-2.0-flash");
  assert.equal(adapter.dataEgress, "EXTERNAL");
});

test("timeout: caller AbortSignal already aborted fails before network result", async () => {
  const controller = new AbortController();
  controller.abort();
  let called = false;
  const adapter = createOpenRouterAdapter(base, async (_input, init) => {
    called = true;
    // Real fetch honors the AbortSignal; the fake must too, otherwise the
    // timeout path is never exercised.
    if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    return new Response(JSON.stringify(envelope), { status: 200 });
  });
  await assert.rejects(
    adapter.generateStructured({ system: "s", prompt: "p", signal: controller.signal }),
    () => true
  );
  assert.equal(called, true);
});

test("429 is retried exactly once and then succeeds", async () => {
  let calls = 0;
  const adapter = createOpenRouterAdapter(base, async () => {
    calls += 1;
    if (calls === 1) return new Response("rate limited", { status: 429 });
    return new Response(JSON.stringify(envelope), { status: 200 });
  });
  const result = await adapter.generateStructured({ system: "s", prompt: "p" });
  assert.equal(calls, 2);
  assert.deepEqual(result.content, { ok: true, n: 2 });
});

test("5xx is retried exactly once, second failure surfaces", async () => {
  let calls = 0;
  const adapter = createOpenRouterAdapter(base, async () => {
    calls += 1;
    return new Response("boom", { status: 503 });
  });
  await assert.rejects(adapter.generateStructured({ system: "s", prompt: "p" }), /HTTP 503/);
  assert.equal(calls, 2);
});

test("non-retryable 400 is not retried", async () => {
  let calls = 0;
  const adapter = createOpenRouterAdapter(base, async () => {
    calls += 1;
    return new Response("bad request", { status: 400 });
  });
  await assert.rejects(adapter.chat({ messages: [{ role: "user", content: "hi" }] }), /HTTP 400/);
  assert.equal(calls, 1);
});

test("bad JSON from provider is rejected clearly (no raw body logged)", async () => {
  const adapter = createOpenRouterAdapter(base, async () =>
    new Response(JSON.stringify({ choices: [{ message: { content: "not json at all" } }] }), {
      status: 200
    })
  );
  await assert.rejects(
    adapter.generateStructured({ system: "s", prompt: "p" }),
    /did not return valid JSON/
  );
});

test("allowlist, missing key and bad url fail closed; env factory reads config only", () => {
  assert.throws(
    () => createOpenRouterAdapter({ ...base, model: "evil/model" }, fakeFetchOk()),
    /not in the approved allowlist/
  );
  assert.throws(() => createOpenRouterAdapter({ ...base, apiKey: "" }), /OPENROUTER_API_KEY is required/);
  assert.throws(
    () => createOpenRouterAdapter({ ...base, baseUrl: "http://openrouter.ai/api/v1" }),
    /must use https/
  );
  assert.equal(parseAllowedModels("a/b, c/d").join(","), "a/b,c/d");
  // No key in env -> factory throws, never invents one.
  assert.throws(() => createProviderFromEnv({}), /OPENROUTER_API_KEY is required/);
  const fromEnv = createProviderFromEnv({
    OPENROUTER_API_KEY: "env-key-for-test",
    OPENROUTER_MODEL: "anthropic/claude-3.5-sonnet"
  });
  assert.equal(fromEnv.model, "anthropic/claude-3.5-sonnet");
});

test("works against a fake HTTP server (no real network)", async () => {
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      const body = JSON.parse(raw || "{}") as { model?: string };
      assert.equal(body.model, "google/gemini-2.0-flash");
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(envelope));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  try {
    const adapter = createOpenRouterAdapter({
      ...base,
      baseUrl: `http://127.0.0.1:${port}/api/v1`
    });
    const result = await adapter.chat({ messages: [{ role: "user", content: "Say hi" }] });
    assert.match(result.text, /"ok":true/);
  } finally {
    server.close();
  }
});

test("agent profile gate: provider.generate must be authorized before network", async () => {
  const architect = getCodingAgent("PROJECT_ARCHITECT");
  let called = false;
  const allowed = createOpenRouterAdapter(
    { ...base, agentProfile: architect },
    async () => {
      called = true;
      return new Response(JSON.stringify(envelope), { status: 200 });
    }
  );
  await allowed.generateStructured({ system: "s", prompt: "p" });
  assert.equal(called, true);

  // A profile whose tool allowlist lacks provider.generate is blocked before fetch.
  const blockedProfile = { ...architect, toolAllowlist: [] as readonly string[] };
  let blockedCalled = false;
  const blocked = createOpenRouterAdapter(
    { ...base, agentProfile: blockedProfile },
    async () => {
      blockedCalled = true;
      return new Response(JSON.stringify(envelope), { status: 200 });
    }
  );
  await assert.rejects(
    blocked.generateStructured({ system: "s", prompt: "p" }),
    /not authorized for provider\.generate/
  );
  assert.equal(blockedCalled, false);
});
