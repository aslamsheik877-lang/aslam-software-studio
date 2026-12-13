/**
 * OpenRouter adapter (AI-compatible HTTP provider).
 *
 * - Base URL https://openrouter.ai/api/v1 by default (OpenAI-compatible
 *   /chat/completions). Overridable only via config/env for local tests.
 * - Key comes only from config (env OPENROUTER_API_KEY via createProviderFromEnv).
 * - Model name comes from config; no model is hard-coded in call logic.
 *   A default allowlist guards against typos/unauthorized models.
 * - 30s default timeout (AbortSignal.timeout + caller signal combined),
 *   output-token cap, per-call cost cap, 1 retry on 429/5xx.
 * - Key, full prompt and full response are never logged.
 * - Every chat/generateStructured call passes authorizeAgentToolCall()
 *   for tool "provider.generate" when an agent profile is bound; without
 *   a profile the adapter still enforces allowlist/budget/timeout gates.
 *
 * This is a port of packages/providers/openrouter with the Step 4 additions
 * (30s default timeout, single 429/5xx retry, agent-tool authorization gate).
 * The old package is kept untouched for compatibility.
 */
import {
  authorizeAgentToolCall,
  type CodingAgentProfile
} from "../index.js";
import type {
  ProviderAdapter,
  ProviderChatRequest,
  ProviderChatResult,
  ProviderFetch,
  ProviderStructuredRequest,
  ProviderStructuredResult
} from "./types.js";

export const DEFAULT_OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
/** Free model: zero cost, no owner approval needed. Default for all agents. */
export const DEFAULT_OPENROUTER_FREE_MODEL = "meta-llama/llama-3.1-8b-instruct:free";
export const DEFAULT_APPROVED_MODELS = [
  DEFAULT_OPENROUTER_FREE_MODEL,
  "google/gemini-2.0-flash",
  "anthropic/claude-3.5-sonnet"
] as const;
export const DEFAULT_TIMEOUT_MS = 30_000;
export const PROVIDER_TOOL_ID = "provider.generate";

export interface OpenRouterAdapterConfig {
  apiKey: string;
  model: string;
  baseUrl?: string;
  allowedModels?: readonly string[];
  timeoutMs?: number | undefined;
  maxTokens?: number | undefined;
  inputUsdPer1M?: number | undefined;
  outputUsdPer1M?: number | undefined;
  maxCostUsdPerCall?: number | undefined;
  /** Paid model: requires an explicit owner approval and a per-call cost cap. */
  premium?: boolean | undefined;
  /** Agent profile bound to this adapter; every call is authorized first. */
  agentProfile?: CodingAgentProfile | undefined;
  /** Path scope for authorizeAgentToolCall (empty = tool-only check). */
  taskAllowedPaths?: readonly string[] | undefined;
}

export function parseAllowedModels(
  value: string | undefined,
  fallback: readonly string[] = DEFAULT_APPROVED_MODELS
): string[] {
  if (!value?.trim()) return [...fallback];
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function validateOpenRouterUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("OpenRouter baseUrl must be a valid URL.");
  }
  const host = url.hostname.toLowerCase();
  const isLocal = ["localhost", "127.0.0.1", "[::1]"].includes(host);
  if (!(url.protocol === "https:" || (url.protocol === "http:" && isLocal))) {
    throw new Error("OpenRouter baseUrl must use https (http only for localhost tests).");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("OpenRouter baseUrl must not contain credentials, query parameters, or fragments.");
  }
  return url;
}

const MAX_RESPONSE_BYTES = 512_000;

async function readBounded(response: Response): Promise<string> {
  if (!response.body) throw new Error("OpenRouter returned an empty response body.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) break;
      total += result.value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        void reader.cancel().catch(() => undefined);
        throw new Error("OpenRouter response exceeded the size limit.");
      }
      chunks.push(result.value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

export function createOpenRouterAdapter(
  config: OpenRouterAdapterConfig,
  fetcher: ProviderFetch = fetch
): ProviderAdapter {
  if (!config.apiKey?.trim()) {
    throw new Error("OPENROUTER_API_KEY is required (set it in env/secrets, never in code).");
  }
  const allowed = config.allowedModels?.length ? config.allowedModels : DEFAULT_APPROVED_MODELS;
  const model = config.model?.trim();
  if (!model || model.length > 200) {
    throw new Error("A valid OPENROUTER_MODEL (provider/model) is required.");
  }
  if (!allowed.includes(model)) {
    throw new Error(`Model "${model}" is not in the approved allowlist: ${allowed.join(", ")}`);
  }
  const baseUrl = validateOpenRouterUrl(config.baseUrl ?? DEFAULT_OPENROUTER_BASE_URL);
  if (config.premium && config.maxCostUsdPerCall === undefined) {
    throw new Error("A paid OpenRouter model requires OPENROUTER_MAX_COST_USD_PER_CALL.");
  }
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxTokens = config.maxTokens ?? 1024;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 300_000) {
    throw new Error("timeoutMs must be between 1000 and 300000.");
  }
  if (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > 32_768) {
    throw new Error("maxTokens must be between 1 and 32768.");
  }
  const spent = { usd: 0 };

  function authorize(): void {
    if (!config.agentProfile) return;
    const allowedPaths = config.taskAllowedPaths ?? [];
    // Tool-only profiles (no path) are checked without a path argument.
    const ok =
      authorizeAgentToolCall(config.agentProfile, PROVIDER_TOOL_ID) ||
      (allowedPaths.length > 0 &&
        authorizeAgentToolCall(config.agentProfile, PROVIDER_TOOL_ID, allowedPaths[0], allowedPaths));
    if (!ok) {
      throw new Error(
        `Agent tool call not authorized for ${PROVIDER_TOOL_ID} (role ${config.agentProfile.role}).`
      );
    }
  }

  async function chatOnce(
    messages: readonly { role: string; content: string }[],
    opts: { signal?: AbortSignal | undefined; maxTokens?: number | undefined; json?: boolean }
  ): Promise<ProviderChatResult> {
    const callMax = opts.maxTokens ?? maxTokens;
    if (!Number.isInteger(callMax) || callMax < 1 || callMax > 32_768) {
      throw new Error("maxTokens must be between 1 and 32768.");
    }
    if (config.maxCostUsdPerCall !== undefined && config.outputUsdPer1M !== undefined) {
      const worst = (callMax / 1_000_000) * config.outputUsdPer1M;
      if (worst > config.maxCostUsdPerCall) {
        throw new Error(
          `Estimated worst-case cost $${worst.toFixed(4)} exceeds per-call budget $${config.maxCostUsdPerCall}.`
        );
      }
    }
    const endpoint = new URL(
      "/chat/completions",
      baseUrl.origin + (baseUrl.pathname === "/" ? "" : baseUrl.pathname.replace(/\/$/, "")) + "/"
    );
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = opts.signal ? AbortSignal.any([timeoutSignal, opts.signal]) : timeoutSignal;
    const response = await fetcher(endpoint, {
      method: "POST",
      redirect: "error",
      signal,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.apiKey}`
      },
      body: JSON.stringify({
        model,
        messages,
        max_tokens: callMax,
        temperature: 0.2,
        ...(opts.json ? { response_format: { type: "json_object" } } : {})
      })
    });
    if (!response.ok) {
      const error = new Error(`OpenRouter request failed with HTTP ${response.status}.`);
      (error as Error & { status?: number }).status = response.status;
      throw error;
    }
    let payload: unknown;
    try {
      payload = JSON.parse(await readBounded(response));
    } catch {
      throw new Error("OpenRouter returned an invalid JSON response.");
    }
    const parsed = payload as {
      choices?: Array<{ message?: { content?: unknown } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    };
    const text = parsed.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) {
      throw new Error("OpenRouter returned missing content.");
    }
    const usage = {
      promptTokens: parsed.usage?.prompt_tokens ?? 0,
      completionTokens: parsed.usage?.completion_tokens ?? 0,
      totalTokens: parsed.usage?.total_tokens ?? 0
    };
    const costUsd =
      (usage.promptTokens / 1_000_000) * (config.inputUsdPer1M ?? 0) +
      (usage.completionTokens / 1_000_000) * (config.outputUsdPer1M ?? 0);
    if (config.maxCostUsdPerCall !== undefined && costUsd > config.maxCostUsdPerCall) {
      throw new Error(
        `OpenRouter call cost $${costUsd.toFixed(4)} exceeds per-call budget $${config.maxCostUsdPerCall}.`
      );
    }
    spent.usd += costUsd;
    return { provider: "openrouter", model, text, usage, costUsd };
  }

  async function chatWithRetry(
    request: ProviderChatRequest,
    json: boolean
  ): Promise<ProviderChatResult> {
    authorize();
    try {
      return await chatOnce(request.messages, {
        signal: request.signal,
        maxTokens: request.maxTokens,
        json
      });
    } catch (error) {
      const status = (error as Error & { status?: number } | undefined)?.status;
      if (status !== undefined && isRetryableStatus(status)) {
        // Exactly one retry for 429/5xx. No sleep loop, no key/prompt logging.
        return await chatOnce(request.messages, {
          signal: request.signal,
          maxTokens: request.maxTokens,
          json
        });
      }
      throw error;
    }
  }

  return {
    provider: "openrouter",
    model,
    dataEgress: "EXTERNAL",
    spentUsd: () => spent.usd,
    async chat(request: ProviderChatRequest): Promise<ProviderChatResult> {
      return chatWithRetry(request, false);
    },
    async generateStructured(
      request: ProviderStructuredRequest
    ): Promise<ProviderStructuredResult> {
      if (!request.system.trim() || !request.prompt.trim()) {
        throw new Error("Both system instructions and the generation prompt are required.");
      }
      const result = await chatWithRetry(
        {
          messages: [
            { role: "system", content: request.system },
            { role: "user", content: request.prompt }
          ],
          maxTokens: request.maxTokens,
          signal: request.signal
        },
        true
      );
      let content: unknown;
      try {
        content = JSON.parse(result.text);
      } catch {
        throw new Error("OpenRouter did not return valid JSON.");
      }
      if (typeof content !== "object" || content === null || Array.isArray(content)) {
        throw new Error("OpenRouter output must be a JSON object.");
      }
      return {
        provider: result.provider,
        model: result.model,
        content: content as Record<string, unknown>,
        usage: result.usage,
        costUsd: result.costUsd
      };
    }
  };
}
