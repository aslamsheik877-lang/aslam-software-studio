import assert from "node:assert/strict";
import { test } from "node:test";
import { createLocalOllamaProvider } from "../src/providers.js";

const enabled = process.env.OLLAMA_LIVE_TEST === "1";
const baseUrl = process.env.OLLAMA_BASE_URL ?? "http://localhost:11434";
const model = process.env.OLLAMA_MODEL ?? "qwen2.5:0.5b";

test("live Ollama server accepts a real request and returns structured JSON", { skip: !enabled }, async () => {
  const provider = createLocalOllamaProvider({
    baseUrl,
    model,
    timeoutMs: 180_000
  });

  const result = await provider.generateStructured({
    system: "You are an integration-test model. Return only a valid JSON object. Do not use markdown.",
    prompt: 'Return exactly this JSON object: {"liveIntegration":true,"reply":"ollama-ok"}'
  });

  assert.equal(result.provider, "ollama-local");
  assert.equal(result.model, model);
  assert.equal(typeof result.content, "object");
  assert.ok(result.content !== null);
  assert.equal(Array.isArray(result.content), false);
  assert.equal(result.content.liveIntegration, true);
  assert.equal(result.content.reply, "ollama-ok");
});
