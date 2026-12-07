export interface FreeModelProviderConfig {
  /** Local Ollama server only. No hosted endpoint or API key is accepted. */
  baseUrl: string;
  model: string;
  timeoutMs?: number;
}

export interface StructuredGenerationRequest {
  system: string;
  prompt: string;
}

export interface StructuredGenerationResult {
  provider: "ollama-local";
  model: string;
  content: Record<string, unknown>;
}

export type ModelFetch = (input: string | URL, init?: RequestInit) => Promise<Response>;

function validateLocalOllamaUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Ollama baseUrl must be a valid local URL.");
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(host)) {
    throw new Error("Free Ollama mode only permits localhost; hosted model endpoints are disabled.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("Ollama baseUrl must not contain credentials, query parameters, or fragments.");
  }
  return url;
}

/**
 * Provider adapter for local Ollama inference. It is deliberately opt-in and
 * loopback-only: installing this adapter never creates a paid account,
 * contacts a hosted provider, or sends customer requirements over the public
 * internet. It returns structured planning output, not executable code.
 */
export function createLocalOllamaProvider(
  config: FreeModelProviderConfig,
  fetcher: ModelFetch = fetch
): {
  readonly provider: "ollama-local";
  readonly model: string;
  generateStructured: (request: StructuredGenerationRequest) => Promise<StructuredGenerationResult>;
} {
  const baseUrl = validateLocalOllamaUrl(config.baseUrl);
  const model = config.model.trim();
  const timeoutMs = config.timeoutMs ?? 60_000;
  if (!model || model.length > 128) throw new Error("A valid local Ollama model name is required.");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 180_000) {
    throw new Error("timeoutMs must be between 1000 and 180000.");
  }

  return {
    provider: "ollama-local",
    model,
    async generateStructured(request) {
      if (!request.system.trim() || !request.prompt.trim()) {
        throw new Error("Both system instructions and the generation prompt are required.");
      }
      const endpoint = new URL("/api/chat", baseUrl);
      const response = await fetcher(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          model,
          stream: false,
          format: "json",
          messages: [
            { role: "system", content: request.system },
            { role: "user", content: request.prompt }
          ],
          options: { temperature: 0.2 }
        })
      });
      if (!response.ok) {
        throw new Error(`Local Ollama request failed with HTTP ${response.status}.`);
      }
      const payload: unknown = await response.json();
      if (typeof payload !== "object" || payload === null || !("message" in payload)) {
        throw new Error("Local Ollama returned an invalid response envelope.");
      }
      const message = (payload as { message?: { content?: unknown } }).message;
      if (!message || typeof message.content !== "string" || message.content.length > 256_000) {
        throw new Error("Local Ollama returned missing or oversized structured content.");
      }
      let content: unknown;
      try {
        content = JSON.parse(message.content);
      } catch {
        throw new Error("Local Ollama did not return valid JSON.");
      }
      if (typeof content !== "object" || content === null || Array.isArray(content)) {
        throw new Error("Local Ollama output must be a JSON object.");
      }
      return { provider: "ollama-local", model, content: content as Record<string, unknown> };
    }
  };
}
