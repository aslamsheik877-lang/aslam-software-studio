/**
 * Provider-neutral adapter contract (Step 4).
 *
 * Every AI provider used by an agent implements this shape. Callers depend on
 * this interface only, never on a concrete provider. The old
 * packages/providers/openrouter adapter uses the same shape
 * ({ provider, model, dataEgress, generateStructured }); the new
 * packages/agents/src/providers/openrouter.ts implements it natively.
 *
 * Safety rules enforced by implementations:
 * - The API key comes from config/environment only, never from code.
 * - Key, full prompt and full response are never logged.
 * - Output-token cap, cost cap and a timeout bound every call.
 * - Every call must pass authorizeAgentToolCall() before any network use.
 */

export interface ProviderMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ProviderUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface ProviderChatRequest {
  messages: readonly ProviderMessage[];
  maxTokens?: number | undefined;
  signal?: AbortSignal | undefined;
}

export interface ProviderChatResult {
  provider: string;
  model: string;
  text: string;
  usage: ProviderUsage;
  costUsd: number;
}

export interface ProviderStructuredRequest {
  system: string;
  prompt: string;
  maxTokens?: number | undefined;
  signal?: AbortSignal | undefined;
}

export interface ProviderStructuredResult {
  provider: string;
  model: string;
  content: Record<string, unknown>;
  usage: ProviderUsage;
  costUsd: number;
}

export interface ProviderAdapter {
  readonly provider: string;
  readonly model: string;
  /** EXTERNAL = prompts leave this machine. Callers must only send approved data. */
  readonly dataEgress: "EXTERNAL" | "LOCAL";
  chat(request: ProviderChatRequest): Promise<ProviderChatResult>;
  generateStructured(request: ProviderStructuredRequest): Promise<ProviderStructuredResult>;
  spentUsd(): number;
}

/** Injectable fetch so tests can run a fake server with no real network. */
export type ProviderFetch = (
  input: string | URL,
  init?: RequestInit
) => Promise<Response>;
