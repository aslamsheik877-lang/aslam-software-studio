#!/usr/bin/env node
// Smoke test: one prompt, print the answer. Needs env keys (never in code).
//   OPENROUTER_API_KEY=... OPENROUTER_MODEL=google/gemini-2.0-flash npm run smoke --workspace @aslam-studio/provider-openrouter
import { createOpenRouterProviderFromEnv } from "../dist/src/index.js";
const prompt = process.argv[2] ?? "Reply with one short sentence: smoke test passed.";
const provider = createOpenRouterProviderFromEnv();
const r = await provider.chat([{ role: "user", content: prompt }]);
console.log(r.text);
console.log(`[model=${r.model} tokens=${r.usage.totalTokens} costUsd=${r.costUsd.toFixed(6)}]`);
