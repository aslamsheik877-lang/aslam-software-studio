import assert from "node:assert/strict";
import { test } from "node:test";
import { verifyTurnstile } from "../src/lib/turnstile.js";

const config = { secretKey: "test-secret-not-real" };

function respond(body: unknown, status = 200) {
  return async (_input: string | URL, init?: RequestInit) => {
    assert.equal(init?.method, "POST");
    assert.match(String(init?.body), /secret=test-secret-not-real/);
    return new Response(JSON.stringify(body), { status });
  };
}

test("Turnstile accepts a valid token", async () => {
  const result = await verifyTurnstile(
    "token-ok",
    "127.0.0.1",
    config,
    respond({ success: true, hostname: "studio.example.com" })
  );
  assert.deepEqual(result, { ok: true });
});

test("Turnstile rejects a missing token without calling the network", async () => {
  let called = false;
  const result = await verifyTurnstile("", undefined, config, async () => {
    called = true;
    return new Response("{}");
  });
  assert.deepEqual(result, { ok: false, error: "missing_token" });
  assert.equal(called, false);
});

test("Turnstile rejects a failed verification", async () => {
  const result = await verifyTurnstile("bad", undefined, config, respond({ success: false }));
  assert.deepEqual(result, { ok: false, error: "verification_failed" });
});

test("Turnstile fails closed on a network error or non-2xx", async () => {
  assert.deepEqual(
    await verifyTurnstile("t", undefined, config, async () => {
      throw new Error("network down");
    }),
    { ok: false, error: "unavailable" }
  );
  assert.deepEqual(
    await verifyTurnstile("t", undefined, config, respond({}, 500)),
    { ok: false, error: "unavailable" }
  );
});

test("Turnstile enforces the expected hostname", async () => {
  const result = await verifyTurnstile(
    "t",
    undefined,
    { ...config, expectedHostname: "studio.example.com" },
    respond({ success: true, hostname: "evil.example.com" })
  );
  assert.deepEqual(result, { ok: false, error: "verification_failed" });
});
