/**
 * Provider factory (Step 4).
 *
 * createProviderFromEnv() reads OPENROUTER_API_KEY, OPENROUTER_MODEL,
 * OPENROUTER_BASE_URL, OPENROUTER_ALLOWED_MODELS, OPENROUTER_TIMEOUT_MS,
 * OPENROUTER_MAX_TOKENS, OPENROUTER_MAX_COST_USD_PER_CALL,
 * OPENROUTER_INPUT_USD_PER_1M, OPENROUTER_OUTPUT_USD_PER_1M from the given
 * env (process.env by default). Missing key/model fails closed with a clear
 * error — never invents a key. When no key is configured the factory throws,
 * so callers can run provider-neutral code paths until a key is added later.
 */
import type { CodingAgentProfile } from "../index.js";
import type { ProviderAdapter, ProviderFetch } from "./types.js";
import {
  createOpenRouterAdapter,
  parseAllowedModels,
  DEFAULT_OPENROUTER_BASE_URL,
  DEFAULT_OPENROUTER_FREE_MODEL
} from "./openrouter.js";

export * from "./types.js";
export {
  createOpenRouterAdapter,
  parseAllowedModels,
  validateOpenRouterUrl,
  DEFAULT_OPENROUTER_BASE_URL,
  DEFAULT_OPENROUTER_FREE_MODEL,
  DEFAULT_APPROVED_MODELS,
  DEFAULT_TIMEOUT_MS,
  PROVIDER_TOOL_ID,
  type OpenRouterAdapterConfig
} from "./openrouter.js";

export interface CreateProviderFromEnvOptions {
  agentProfile?: CodingAgentProfile | undefined;
  taskAllowedPaths?: readonly string[] | undefined;
  fetcher?: ProviderFetch | undefined;
  /** Required before a paid model may be used. Free models need no approval. */
  ownerApprovedPaidModel?: boolean | undefined;
}

export function createProviderFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  options: CreateProviderFromEnvOptions = {}
): ProviderAdapter {
  const num = (value: string | undefined) => (value ? Number(value) : undefined);
  const premium = env.OPENROUTER_PREMIUM === "true";
  if (premium) {
    if (options.ownerApprovedPaidModel !== true) {
      throw new Error("Paid OpenRouter models require explicit owner approval (ownerApprovedPaidModel).");
    }
    if (!env.OPENROUTER_PREMIUM_MODEL?.trim()) {
      throw new Error("OPENROUTER_PREMIUM_MODEL is required when OPENROUTER_PREMIUM=true.");
    }
  }
  const model =
    env.OPENROUTER_MODEL?.trim() ||
    (premium ? env.OPENROUTER_PREMIUM_MODEL! : env.OPENROUTER_DEFAULT_MODEL?.trim() || DEFAULT_OPENROUTER_FREE_MODEL);
  return createOpenRouterAdapter(
    {
      apiKey: env.OPENROUTER_API_KEY ?? "",
      model,
      premium,
      baseUrl: env.OPENROUTER_BASE_URL || DEFAULT_OPENROUTER_BASE_URL,
      allowedModels: parseAllowedModels(env.OPENROUTER_ALLOWED_MODELS),
      timeoutMs: num(env.OPENROUTER_TIMEOUT_MS),
      maxTokens: num(env.OPENROUTER_MAX_TOKENS),
      maxCostUsdPerCall: num(env.OPENROUTER_MAX_COST_USD_PER_CALL),
      inputUsdPer1M: num(env.OPENROUTER_INPUT_USD_PER_1M),
      outputUsdPer1M: num(env.OPENROUTER_OUTPUT_USD_PER_1M),
      agentProfile: options.agentProfile,
      taskAllowedPaths: options.taskAllowedPaths
    },
    options.fetcher
  );
}
