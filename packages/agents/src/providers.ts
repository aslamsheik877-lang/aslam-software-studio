export interface FreeModelProviderConfig {
  /** Local Ollama server only. No hosted endpoint or API key is accepted. */
  baseUrl: string;
  model: string;
  timeoutMs?: number;
  /** Maximum tokens Ollama may generate for each structured response. */
  numPredict?: number;
}

export interface StructuredGenerationRequest {
  system: string;
  prompt: string;
  /** Optional caller cancellation; the configured timeout still applies. */
  signal?: AbortSignal;
}

export interface StructuredGenerationResult {
  provider: string;
  model: string;
  content: Record<string, unknown>;
  /** Provider-reported cost; local Ollama reports zero. */
  costUsd?: number;
}

export type ModelFetch = (input: string | URL, init?: RequestInit) => Promise<Response>;

const MAX_RESPONSE_BYTES = 256_000;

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
 * Read a response with a hard byte limit before JSON parsing. Content-Length
 * is only an early rejection hint; the streamed byte count is authoritative.
 */
async function readBoundedResponseText(response: Response): Promise<string> {
  const declaredLength = response.headers.get("content-length");
  if (declaredLength && /^\d+$/.test(declaredLength) && Number(declaredLength) > MAX_RESPONSE_BYTES) {
    throw new Error("Local Ollama response exceeded the 256000-byte limit.");
  }
  if (!response.body) {
    throw new Error("Local Ollama returned an empty response body.");
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      totalBytes += result.value.byteLength;
      if (totalBytes > MAX_RESPONSE_BYTES) {
        void reader.cancel().catch(() => undefined);
        throw new Error("Local Ollama response exceeded the 256000-byte limit.");
      }
      chunks.push(result.value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("Local Ollama response was not valid UTF-8.");
  }
}

/**
 * Provider adapter for local Ollama inference. It is deliberately opt-in and
 * loopback-only: installing this adapter never creates a paid account,
 * contacts a hosted provider, or sends customer requirements over the public
 * internet. It returns bounded structured JSON. Downstream workflows validate any generated source files before they can be used.
 */
export function createLocalOllamaProvider(
  config: FreeModelProviderConfig,
  fetcher: ModelFetch = fetch
): {
  readonly provider: "ollama-local";
  readonly model: string;
  readonly dataEgress: "LOCAL_ONLY";
  generateStructured: (request: StructuredGenerationRequest) => Promise<StructuredGenerationResult>;
} {
  const baseUrl = validateLocalOllamaUrl(config.baseUrl);
  const model = config.model.trim();
  const timeoutMs = config.timeoutMs ?? 60_000;
  const numPredict = config.numPredict ?? 1_024;
  if (!Number.isInteger(numPredict) || numPredict < 64 || numPredict > 4_096) {
    throw new Error("numPredict must be an integer between 64 and 4096.");
  }
  if (!model || model.length > 128) throw new Error("A valid local Ollama model name is required.");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 180_000) {
    throw new Error("timeoutMs must be between 1000 and 180000.");
  }

  return {
    provider: "ollama-local",
    model,
    dataEgress: "LOCAL_ONLY",
    async generateStructured(request) {
      if (!request.system.trim() || !request.prompt.trim()) {
        throw new Error("Both system instructions and the generation prompt are required.");
      }
      const endpoint = new URL("/api/chat", baseUrl);
      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const signal = request.signal
        ? AbortSignal.any([timeoutSignal, request.signal])
        : timeoutSignal;
      const response = await fetcher(endpoint, {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/json" },
        signal,
        body: JSON.stringify({
          model,
          stream: false,
          format: "json",
          messages: [
            { role: "system", content: request.system },
            { role: "user", content: request.prompt }
          ],
          options: { temperature: 0.2, num_predict: numPredict }
        })
      });
      if (!response.ok) {
        throw new Error("Local Ollama request failed with HTTP " + response.status + ".");
      }

      const responseText = await readBoundedResponseText(response);
      let payload: unknown;
      try {
        payload = JSON.parse(responseText);
      } catch {
        throw new Error("Local Ollama returned an invalid JSON response envelope.");
      }
      if (typeof payload !== "object" || payload === null || !("message" in payload)) {
        throw new Error("Local Ollama returned an invalid response envelope.");
      }
      const message = (payload as { message?: { content?: unknown } }).message;
      if (!message || typeof message.content !== "string") {
        throw new Error("Local Ollama returned missing structured content.");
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
      return { provider: "ollama-local", model, content: content as Record<string, unknown>, costUsd: 0 };
    }
  };
}
