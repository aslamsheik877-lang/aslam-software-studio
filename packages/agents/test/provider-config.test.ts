import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_OPENROUTER_FREE_MODEL,
  createProviderFromEnv
} from "../src/providers/index.js";

test("default provider model is the free OpenRouter model (no cost, no approval)", () => {
  const adapter = createProviderFromEnv({ OPENROUTER_API_KEY: "env-key-for-test" });
  assert.equal(adapter.model, DEFAULT_OPENROUTER_FREE_MODEL);
});

test("a paid model is refused without explicit owner approval", () => {
  assert.throws(
    () =>
      createProviderFromEnv({
        OPENROUTER_API_KEY: "env-key-for-test",
        OPENROUTER_PREMIUM: "true",
        OPENROUTER_PREMIUM_MODEL: "anthropic/claude-3.5-sonnet",
        OPENROUTER_MAX_COST_USD_PER_CALL: "0.5"
      }),
    /explicit owner approval/
  );
});

test("an approved paid model still requires a per-call cost cap", () => {
  assert.throws(
    () =>
      createProviderFromEnv(
        {
          OPENROUTER_API_KEY: "env-key-for-test",
          OPENROUTER_PREMIUM: "true",
          OPENROUTER_PREMIUM_MODEL: "anthropic/claude-3.5-sonnet"
        },
        { ownerApprovedPaidModel: true }
      ),
    /OPENROUTER_MAX_COST_USD_PER_CALL/
  );
});

test("an approved paid model with a cost cap is allowed", () => {
  const adapter = createProviderFromEnv(
    {
      OPENROUTER_API_KEY: "env-key-for-test",
      OPENROUTER_PREMIUM: "true",
      OPENROUTER_PREMIUM_MODEL: "anthropic/claude-3.5-sonnet",
      OPENROUTER_MAX_COST_USD_PER_CALL: "0.5",
      OPENROUTER_OUTPUT_USD_PER_1M: "15"
    },
    { ownerApprovedPaidModel: true }
  );
  assert.equal(adapter.model, "anthropic/claude-3.5-sonnet");
});
