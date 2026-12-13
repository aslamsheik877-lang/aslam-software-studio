/**
 * OpenRouter adapter. Same provider-neutral shape as the Ollama adapter in
 * draft PR #9: { provider, model, dataEgress, generateStructured }.
 * OpenRouter is external: prompts leave this machine. Callers must only
 * send data approved for an external provider (see agents package gate
 * `externalProviderDataApproved`).
 */
export const DEFAULT_OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
export const DEFAULT_APPROVED_MODELS = ["google/gemini-2.0-flash", "anthropic/claude-3.5-sonnet"] as const;

export interface OpenRouterConfig {
  apiKey: string;
  model: string;
  baseUrl?: string;
  allowedModels?: readonly string[];
  timeoutMs?: number | undefined;
  maxTokens?: number | undefined;
  /** USD price per 1M tokens. If set, estimated cost is checked before/after each call. */
  inputUsdPer1M?: number | undefined;
  outputUsdPer1M?: number | undefined;
  /** Fail if one call's estimated cost exceeds this. */
  maxCostUsdPerCall?: number | undefined;
}

export interface StructuredGenerationRequest { system: string; prompt: string; signal?: AbortSignal | undefined; maxTokens?: number | undefined }
export interface StructuredGenerationResult {
  provider: string; model: string; content: Record<string, unknown>;
  costUsd: number; usage: { promptTokens: number; completionTokens: number; totalTokens: number };
}
export interface ChatResult extends StructuredGenerationResult { text: string }

export type ModelFetch = (input: string | URL, init?: RequestInit) => Promise<Response>;
const MAX_RESPONSE_BYTES = 512_000;

export function parseAllowedModels(value: string | undefined, fallback: readonly string[] = DEFAULT_APPROVED_MODELS): string[] {
  if (!value?.trim()) return [...fallback];
  return value.split(",").map((v) => v.trim()).filter(Boolean);
}

export function validateOpenRouterUrl(value: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("OpenRouter baseUrl must be a valid URL."); }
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

async function readBounded(response: Response): Promise<string> {
  if (!response.body) throw new Error("OpenRouter returned an empty response body.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = []; let total = 0;
  try {
    for (;;) { const r = await reader.read(); if (r.done) break; total += r.value.byteLength;
      if (total > MAX_RESPONSE_BYTES) { void reader.cancel().catch(() => undefined); throw new Error("OpenRouter response exceeded the size limit."); }
      chunks.push(r.value); }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(total); let off = 0;
  for (const c of chunks) { bytes.set(c, off); off += c.byteLength; }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export function createOpenRouterProvider(config: OpenRouterConfig, fetcher: ModelFetch = fetch) {
  if (!config.apiKey?.trim()) throw new Error("OPENROUTER_API_KEY is required (set it in env/secrets, never in code).");
  const allowed = config.allowedModels?.length ? config.allowedModels : DEFAULT_APPROVED_MODELS;
  const model = config.model?.trim();
  if (!model || model.length > 200) throw new Error("A valid OPENROUTER_MODEL (provider/model) is required.");
  if (!allowed.includes(model)) throw new Error(`Model "${model}" is not in the approved allowlist: ${allowed.join(", ")}`);
  const baseUrl = validateOpenRouterUrl(config.baseUrl ?? DEFAULT_OPENROUTER_BASE_URL);
  const timeoutMs = config.timeoutMs ?? 60_000;
  const maxTokens = config.maxTokens ?? 1024;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 300_000) throw new Error("timeoutMs must be between 1000 and 300000.");
  if (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > 32_768) throw new Error("maxTokens must be between 1 and 32768.");
  const spent = { usd: 0 };

  async function chat(messages: Array<{ role: string; content: string }>, opts: { signal?: AbortSignal | undefined; maxTokens?: number | undefined; json?: boolean } = {}): Promise<ChatResult> {
    const callMax = opts.maxTokens ?? maxTokens;
    if (!Number.isInteger(callMax) || callMax < 1 || callMax > 32_768) throw new Error("maxTokens must be between 1 and 32768.");
    // Pre-flight budget estimate: worst case output tokens at configured price.
    if (config.maxCostUsdPerCall !== undefined && config.outputUsdPer1M !== undefined) {
      const worst = (callMax / 1_000_000) * config.outputUsdPer1M;
      if (worst > config.maxCostUsdPerCall) throw new Error(`Estimated worst-case cost $${worst.toFixed(4)} exceeds per-call budget $${config.maxCostUsdPerCall}.`);
    }
    const endpoint = new URL("/chat/completions", baseUrl.origin + (baseUrl.pathname === "/" ? "" : baseUrl.pathname.replace(/\/$/, "")) + "/");
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = opts.signal ? AbortSignal.any([timeoutSignal, opts.signal]) : timeoutSignal;
    const response = await fetcher(endpoint, {
      method: "POST", redirect: "error", signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({ model, messages, max_tokens: callMax, temperature: 0.2, ...(opts.json ? { response_format: { type: "json_object" } } : {}) }),
    });
    if (!response.ok) throw new Error(`OpenRouter request failed with HTTP ${response.status}.`);
    let payload: unknown;
    try { payload = JSON.parse(await readBounded(response)); } catch { throw new Error("OpenRouter returned an invalid JSON response."); }
    const p = payload as { choices?: Array<{ message?: { content?: unknown } }>; usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } };
    const text = p.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) throw new Error("OpenRouter returned missing content.");
    const usage = { promptTokens: p.usage?.prompt_tokens ?? 0, completionTokens: p.usage?.completion_tokens ?? 0, totalTokens: p.usage?.total_tokens ?? 0 };
    const costUsd = ((usage.promptTokens / 1_000_000) * (config.inputUsdPer1M ?? 0)) + ((usage.completionTokens / 1_000_000) * (config.outputUsdPer1M ?? 0));
    if (config.maxCostUsdPerCall !== undefined && costUsd > config.maxCostUsdPerCall) throw new Error(`OpenRouter call cost $${costUsd.toFixed(4)} exceeds per-call budget $${config.maxCostUsdPerCall}.`);
    spent.usd += costUsd;
    return { provider: "openrouter", model, text, content: {}, costUsd, usage };
  }

  return {
    provider: "openrouter" as const,
    model,
    dataEgress: "EXTERNAL" as const,
    spentUsd: () => spent.usd,
    chat,
    async generateStructured(request: StructuredGenerationRequest): Promise<StructuredGenerationResult> {
      if (!request.system.trim() || !request.prompt.trim()) throw new Error("Both system instructions and the generation prompt are required.");
      const r = await chat([{ role: "system", content: request.system }, { role: "user", content: request.prompt }], { signal: request.signal, maxTokens: request.maxTokens, json: true });
      let content: unknown;
      try { content = JSON.parse(r.text); } catch { throw new Error("OpenRouter did not return valid JSON."); }
      if (typeof content !== "object" || content === null || Array.isArray(content)) throw new Error("OpenRouter output must be a JSON object.");
      return { provider: r.provider, model: r.model, content: content as Record<string, unknown>, costUsd: r.costUsd, usage: r.usage };
    },
  };
}

export type OpenRouterProvider = ReturnType<typeof createOpenRouterProvider>;

/** Build from env: OPENROUTER_API_KEY, OPENROUTER_MODEL, OPENROUTER_BASE_URL, OPENROUTER_ALLOWED_MODELS, OPENROUTER_TIMEOUT_MS, OPENROUTER_MAX_TOKENS, OPENROUTER_MAX_COST_USD_PER_CALL, OPENROUTER_INPUT_USD_PER_1M, OPENROUTER_OUTPUT_USD_PER_1M */
export function createOpenRouterProviderFromEnv(env: NodeJS.ProcessEnv = process.env): OpenRouterProvider {
  const num = (v: string | undefined) => (v ? Number(v) : undefined);
  return createOpenRouterProvider({
    apiKey: env.OPENROUTER_API_KEY ?? "",
    model: env.OPENROUTER_MODEL ?? "",
    baseUrl: env.OPENROUTER_BASE_URL || DEFAULT_OPENROUTER_BASE_URL,
    allowedModels: parseAllowedModels(env.OPENROUTER_ALLOWED_MODELS),
    timeoutMs: num(env.OPENROUTER_TIMEOUT_MS),
    maxTokens: num(env.OPENROUTER_MAX_TOKENS),
    maxCostUsdPerCall: num(env.OPENROUTER_MAX_COST_USD_PER_CALL),
    inputUsdPer1M: num(env.OPENROUTER_INPUT_USD_PER_1M),
    outputUsdPer1M: num(env.OPENROUTER_OUTPUT_USD_PER_1M),
  });
}
