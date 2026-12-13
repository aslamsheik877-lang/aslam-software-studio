import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createOpenRouterProvider, parseAllowedModels } from "../src/index.js";

const envelope = { choices: [{ message: { content: JSON.stringify({ ok: true, n: 2 }) } }], usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 } };

function fakeFetch(capture?: (body: unknown, headers: HeadersInit | undefined) => void) {
  return async (input: string | URL, init?: RequestInit) => {
    capture?.(JSON.parse(String(init?.body ?? "{}")), init?.headers);
    return new Response(JSON.stringify(envelope), { status: 200, headers: { "content-type": "application/json" } });
  };
}
const base = { apiKey: "test-key-not-real", model: "google/gemini-2.0-flash" };

test("generateStructured returns parsed JSON, usage and cost", async () => {
  let body: unknown, headers: unknown;
  const p = createOpenRouterProvider({ ...base, inputUsdPer1M: 1, outputUsdPer1M: 2 }, fakeFetch((b, h) => { body = b; headers = h; }));
  const r = await p.generateStructured({ system: "JSON only", prompt: "hi" });
  assert.equal(r.provider, "openrouter"); assert.deepEqual(r.content, { ok: true, n: 2 });
  assert.equal(r.usage.totalTokens, 150);
  assert.ok(Math.abs(r.costUsd - (100 / 1e6 * 1 + 50 / 1e6 * 2)) < 1e-9);
  assert.equal((body as { model: string }).model, "google/gemini-2.0-flash");
  assert.equal((headers as Record<string, string>).authorization, "Bearer test-key-not-real");
});

test("allowlist blocks unapproved models", () => {
  assert.throws(() => createOpenRouterProvider({ ...base, model: "evil/model" }, fakeFetch()), /not in the approved allowlist/);
  assert.equal(parseAllowedModels("a/b, c/d").join(","), "a/b,c/d");
});

test("per-call budget blocks before network when worst case too high", async () => {
  let called = false;
  const p = createOpenRouterProvider({ ...base, outputUsdPer1M: 100, maxTokens: 10000, maxCostUsdPerCall: 0.01 }, async () => { called = true; return new Response("{}"); });
  await assert.rejects(p.generateStructured({ system: "s", prompt: "p" }), /exceeds per-call budget/);
  assert.equal(called, false);
});

test("missing key and bad url are rejected", () => {
  assert.throws(() => createOpenRouterProvider({ ...base, apiKey: "" }), /OPENROUTER_API_KEY is required/);
  assert.throws(() => createOpenRouterProvider({ ...base, baseUrl: "http://openrouter.ai/api/v1" }), /must use https/);
});

test("works against a fake HTTP server (no real network)", async () => {
  const server = createServer((req, res) => {
    let raw = ""; req.on("data", (c) => raw += c); req.on("end", () => {
      const b = JSON.parse(raw || "{}") as { model?: string };
      assert.equal(b.model, "google/gemini-2.0-flash");
      res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(envelope));
    });
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  try {
    const p = createOpenRouterProvider({ ...base, baseUrl: `http://127.0.0.1:${port}/api/v1` });
    const r = await p.chat([{ role: "user", content: "Say hi" }]);
    assert.match(r.text, /"ok":true/);
  } finally { server.close(); }
});

test("chat sends one-line prompt through chat()", async () => {
  const p = createOpenRouterProvider(base, fakeFetch(() => undefined));
  const r = await p.chat([{ role: "user", content: "hello" }]);
  assert.equal(r.provider, "openrouter");
});
