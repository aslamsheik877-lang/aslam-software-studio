# @aslam-studio/provider-openrouter

OpenRouter adapter (OpenAI-compatible, `https://openrouter.ai/api/v1`).
Same provider-neutral shape as the Ollama adapter in draft PR #9:
`{ provider, model, dataEgress: "EXTERNAL", generateStructured }` plus `chat()`.

External = prompts leave this machine. Send only data approved for an
external provider. Ollama (PR #9, local-only) stays the no-egress option.

## Env (set in host secrets / local .env, never commit)
`OPENROUTER_API_KEY`, `OPENROUTER_MODEL` (e.g. `google/gemini-2.0-flash`),
`OPENROUTER_BASE_URL` (default `https://openrouter.ai/api/v1`),
`OPENROUTER_ALLOWED_MODELS` (comma list; default `google/gemini-2.0-flash,anthropic/claude-3.5-sonnet`),
`OPENROUTER_TIMEOUT_MS`, `OPENROUTER_MAX_TOKENS`,
`OPENROUTER_MAX_COST_USD_PER_CALL`, `OPENROUTER_INPUT_USD_PER_1M`, `OPENROUTER_OUTPUT_USD_PER_1M`.

Model allowlist, timeout, max tokens and per-call cost budget are enforced.
Tests use a fake HTTP server — no real network in CI.

## Smoke test
`npm run smoke --workspace @aslam-studio/provider-openrouter` (needs a real key).
