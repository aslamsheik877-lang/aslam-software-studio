import assert from "node:assert/strict";
import { test } from "node:test";
import { createLocalOllamaProvider } from "../src/providers.js";

const validEnvelope = {
  message: { content: JSON.stringify({ screens: ["Dashboard"], features: ["Search"] }) }
};

function createProvider(
  fetcher: Parameters<typeof createLocalOllamaProvider>[1] = async () =>
    new Response(JSON.stringify(validEnvelope), { status: 200 }),
  overrides: { baseUrl?: string; model?: string; timeoutMs?: number; numPredict?: number } = {}
) {
  return createLocalOllamaProvider({
    baseUrl: overrides.baseUrl ?? "http://localhost:11434",
    model: overrides.model ?? "qwen2.5-coder:7b",
    ...(overrides.timeoutMs === undefined ? {} : { timeoutMs: overrides.timeoutMs }),
    ...(overrides.numPredict === undefined ? {} : { numPredict: overrides.numPredict })
  }, fetcher);
}

test("local Ollama provider returns structured JSON without requiring an API key", async () => {
  let requestBody: Record<string, unknown> | undefined;
  let requestUrl: URL | undefined;
  let requestInit: RequestInit | undefined;
  const provider = createProvider(async (input, init) => {
    requestUrl = input instanceof URL ? input : new URL(input);
    requestInit = init;
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(JSON.stringify(validEnvelope), { status: 200 });
  });
  const result = await provider.generateStructured({ system: "Return JSON only.", prompt: "Plan a simple CRM demo." });
  assert.equal(result.provider, "ollama-local");
  assert.equal(result.model, "qwen2.5-coder:7b");
  assert.deepEqual(result.content, { screens: ["Dashboard"], features: ["Search"] });
  assert.equal(requestUrl?.href, "http://localhost:11434/api/chat");
  assert.equal(requestInit?.method, "POST");
  assert.equal(requestInit?.redirect, "error");
  assert.deepEqual(requestInit?.headers, { "content-type": "application/json" });
  assert.equal(requestBody?.stream, false);
  assert.equal(requestBody?.format, "json");
  assert.equal(requestBody?.model, "qwen2.5-coder:7b");
  assert.deepEqual(requestBody?.options, { temperature: 0.2, num_predict: 1_024 });
});

test("accepts only the three explicit loopback host forms", () => {
  for (const baseUrl of [
    "http://localhost:11434",
    "http://127.0.0.1:11434",
    "http://[::1]:11434"
  ]) {
    assert.doesNotThrow(() => createProvider(undefined, { baseUrl }));
  }
});

test("rejects hosted, LAN, wildcard, lookalike and non-loopback endpoints", () => {
  for (const baseUrl of [
    "https://localhost:11434",
    "http://192.168.1.10:11434",
    "http://10.0.0.2:11434",
    "http://0.0.0.0:11434",
    "http://[::]:11434",
    "http://[::2]:11434",
    "http://localhost.example.com:11434",
    "http://127.0.0.1.nip.io:11434",
    "http://localhost.:11434"
  ]) {
    assert.throws(
      () => createProvider(undefined, { baseUrl }),
      /only permits localhost/
    );
  }
});

test("rejects credentials, query parameters and fragments in the base URL", () => {
  for (const baseUrl of [
    "http://user:password@localhost:11434",
    "http://localhost:11434?token=secret",
    "http://localhost:11434#fragment"
  ]) {
    assert.throws(
      () => createProvider(undefined, { baseUrl }),
      /must not contain credentials/
    );
  }
});

test("validates model names and timeout boundaries", () => {
  assert.throws(() => createProvider(undefined, { model: " " }), /model name/);
  assert.throws(() => createProvider(undefined, { model: "m".repeat(129) }), /model name/);
  assert.throws(() => createProvider(undefined, { timeoutMs: 999 }), /timeoutMs/);
  assert.throws(() => createProvider(undefined, { timeoutMs: 180_001 }), /timeoutMs/);
  assert.doesNotThrow(() => createProvider(undefined, { timeoutMs: 1_000 }));
  assert.doesNotThrow(() => createProvider(undefined, { timeoutMs: 180_000 }));
  assert.throws(() => createProvider(undefined, { numPredict: 63 }), /numPredict/);
  assert.throws(() => createProvider(undefined, { numPredict: 4_097 }), /numPredict/);
  assert.doesNotThrow(() => createProvider(undefined, { numPredict: 384 }));
});

test("rejects empty system instructions or prompts without making a request", async () => {
  let calls = 0;
  const provider = createProvider(async () => {
    calls++;
    return new Response(JSON.stringify(validEnvelope), { status: 200 });
  });
  await assert.rejects(
    provider.generateStructured({ system: " ", prompt: "prompt" }),
    /Both system instructions/
  );
  await assert.rejects(
    provider.generateStructured({ system: "system", prompt: " " }),
    /Both system instructions/
  );
  assert.equal(calls, 0);
});

test("uses redirect:error so a loopback response cannot redirect to a hosted endpoint", async () => {
  let redirectMode: string | undefined;
  const provider = createProvider(async (_input, init) => {
    redirectMode = init?.redirect;
    return new Response(null, {
      status: 302,
      headers: { location: "https://example.com/collect" }
    });
  });
  await assert.rejects(
    provider.generateStructured({ system: "system", prompt: "prompt" }),
    /HTTP 302/
  );
  assert.equal(redirectMode, "error");
});

test("passes a timeout signal to the local request", async () => {
  let receivedSignal: AbortSignal | null | undefined;
  const provider = createProvider(async (_input, init) => {
    receivedSignal = init?.signal;
    return new Response(JSON.stringify(validEnvelope), { status: 200 });
  });
  await provider.generateStructured({ system: "system", prompt: "prompt" });
  assert.ok(receivedSignal instanceof AbortSignal);
});

test("propagates caller cancellation while retaining the configured timeout", async () => {
  const controller = new AbortController();
  let receivedSignal: AbortSignal | null | undefined;
  const provider = createProvider(async (_input, init) => {
    receivedSignal = init?.signal;
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("The operation was aborted.", "AbortError"));
      }, { once: true });
    });
  });
  const pending = provider.generateStructured({
    system: "system",
    prompt: "prompt",
    signal: controller.signal
  });
  assert.ok(receivedSignal instanceof AbortSignal);
  controller.abort();
  await assert.rejects(pending, (error: unknown) =>
    error instanceof DOMException && error.name === "AbortError"
  );
});

test("rejects non-success HTTP responses without parsing their bodies", async () => {
  const provider = createProvider(async () => new Response("not-json", { status: 503 }));
  await assert.rejects(
    provider.generateStructured({ system: "system", prompt: "prompt" }),
    /HTTP 503/
  );
});

test("rejects a response whose declared Content-Length exceeds the byte limit", async () => {
  const provider = createProvider(async () => new Response("{}", {
    status: 200,
    headers: { "content-length": "256001" }
  }));
  await assert.rejects(
    provider.generateStructured({ system: "system", prompt: "prompt" }),
    /exceeded the 256000-byte limit/
  );
});

test("enforces the response byte limit while streaming even without Content-Length", async () => {
  const oversized = new Uint8Array(256_001);
  const provider = createProvider(async () => new Response(oversized, { status: 200 }));
  await assert.rejects(
    provider.generateStructured({ system: "system", prompt: "prompt" }),
    /exceeded the 256000-byte limit/
  );
});

test("rejects an empty response body and malformed JSON envelopes", async () => {
  const emptyProvider = createProvider(async () => new Response(null, { status: 200 }));
  await assert.rejects(
    emptyProvider.generateStructured({ system: "system", prompt: "prompt" }),
    /empty response body/
  );

  const malformedProvider = createProvider(async () => new Response("{", { status: 200 }));
  await assert.rejects(
    malformedProvider.generateStructured({ system: "system", prompt: "prompt" }),
    /invalid JSON response envelope/
  );
});

test("rejects invalid response envelopes and missing message content", async () => {
  for (const body of ["null", "[]", "{}", JSON.stringify({ message: null }), JSON.stringify({ message: {} })]) {
    const provider = createProvider(async () => new Response(body, { status: 200 }));
    await assert.rejects(
      provider.generateStructured({ system: "system", prompt: "prompt" }),
      /invalid response envelope|missing structured content/
    );
  }
});

test("rejects non-JSON model content and non-object JSON output", async () => {
  for (const content of ["not-json", "null", "[]", "42", '"text"']) {
    const provider = createProvider(async () => new Response(JSON.stringify({
      message: { content }
    }), { status: 200 }));
    await assert.rejects(
      provider.generateStructured({ system: "system", prompt: "prompt" }),
      /valid JSON|must be a JSON object/
    );
  }
});

test("rejects invalid UTF-8 response bytes", async () => {
  const invalidUtf8 = new Uint8Array([0xc3, 0x28]);
  const provider = createProvider(async () => new Response(invalidUtf8, { status: 200 }));
  await assert.rejects(
    provider.generateStructured({ system: "system", prompt: "prompt" }),
    /not valid UTF-8/
  );
});
