import assert from "node:assert/strict";
import { test } from "node:test";
import { createLocalOllamaProvider } from "../src/providers.js";

test("local Ollama provider returns structured JSON without requiring an API key", async () => {
  let requestBody: Record<string, unknown> | undefined;
  const provider = createLocalOllamaProvider(
    { baseUrl: "http://localhost:11434", model: "qwen2.5-coder:7b" },
    async (_input, init) => {
      requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ message: { content: JSON.stringify({ screens: ["Dashboard"], features: ["Search"] }) } }), { status: 200 });
    }
  );
  const result = await provider.generateStructured({ system: "Return JSON only.", prompt: "Plan a simple CRM demo." });
  assert.equal(result.provider, "ollama-local");
  assert.equal(result.model, "qwen2.5-coder:7b");
  assert.deepEqual(result.content, { screens: ["Dashboard"], features: ["Search"] });
  assert.equal(requestBody?.stream, false);
  assert.equal(requestBody?.format, "json");
});

test("local Ollama provider rejects hosted endpoints to prevent accidental data egress", () => {
  assert.throws(
    () => createLocalOllamaProvider({ baseUrl: "https://api.example.com", model: "model" }),
    /only permits localhost/
  );
  assert.throws(
    () => createLocalOllamaProvider({ baseUrl: "http://192.168.1.10:11434", model: "model" }),
    /only permits localhost/
  );
});

test("local Ollama provider validates model and response shape", async () => {
  assert.throws(() => createLocalOllamaProvider({ baseUrl: "http://localhost:11434", model: " " }), /model name/);
  const provider = createLocalOllamaProvider(
    { baseUrl: "http://127.0.0.1:11434", model: "test" },
    async () => new Response(JSON.stringify({ message: { content: "not-json" } }), { status: 200 })
  );
  await assert.rejects(
    provider.generateStructured({ system: "system", prompt: "prompt" }),
    /valid JSON/
  );
});
