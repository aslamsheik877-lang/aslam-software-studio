// apps/api/src/llm.ts
// Shared text generation with an ordered provider fallback chain.
// Order: Gemini (free tier) -> Groq (free tier) -> OpenRouter -> Anthropic -> OpenAI.
// A missing key skips that provider. A failed call falls through to the next provider,
// so one provider outage or quota limit does not stop the automation.

import { canUseAi, recordAiUse } from "./ai-budget.js";

export interface LlmRequest {
  systemPrompt: string;
  userPrompt: string;
  maxOutputTokens?: number;
  temperature?: number;
  // Budget bucket: "demo", "ai-reply", "proposal", "delivery" or "general".
  purpose?: string;
}

export interface LlmResult {
  text: string;
  provider: string;
}

type ProviderName = "gemini" | "groq" | "openrouter" | "anthropic" | "openai";

function modelFor(provider: ProviderName): string {
  const override = process.env.AI_MODEL?.trim();
  if (override) return override;
  switch (provider) {
    case "gemini":
      return (process.env.GEMINI_MODEL || "gemini-3.5-flash-lite").trim();
    case "groq":
      return (process.env.GROQ_MODEL || "qwen/qwen3.8-27b").trim();
    case "openrouter":
      return (process.env.OPENROUTER_MODEL || "openai/gpt-4o-mini").trim();
    case "anthropic":
      return (process.env.ANTHROPIC_MODEL || "claude-3-5-haiku-20241022").trim();
    default:
      return (process.env.OPENAI_MODEL || "gpt-4o-mini").trim();
  }
}

function configuredProviders(): Array<{ provider: ProviderName; apiKey: string }> {
  const list: Array<{ provider: ProviderName; apiKey: string }> = [];
  const gemini = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  if (gemini) list.push({ provider: "gemini", apiKey: gemini });
  const groq = (process.env.GROQ_API_KEY || "").trim();
  if (groq) list.push({ provider: "groq", apiKey: groq });
  const openrouter = (process.env.OPENROUTER_API_KEY || "").trim();
  if (openrouter) list.push({ provider: "openrouter", apiKey: openrouter });
  const anthropic = (process.env.ANTHROPIC_API_KEY || "").trim();
  if (anthropic) list.push({ provider: "anthropic", apiKey: anthropic });
  const openai = (process.env.OPENAI_API_KEY || "").trim();
  if (openai) list.push({ provider: "openai", apiKey: openai });
  return list;
}

async function callGemini(apiKey: string, model: string, req: LlmRequest): Promise<string | null> {
  // Gemini sometimes answers 503 "high demand" for a few seconds. Retry those
  // transient failures before giving up, so a demo keeps the full 65k-token
  // Gemini output instead of falling to a smaller-cap provider.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 5000 * attempt));
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          headers: { "x-goog-api-key": apiKey, "content-type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: req.systemPrompt }] },
            contents: [{ role: "user", parts: [{ text: req.userPrompt }] }],
            generationConfig: {
              temperature: req.temperature ?? 0.6,
              maxOutputTokens: req.maxOutputTokens ?? 1024
            }
          })
        }
      );
      const body = await res.text().catch(() => "");
      if (!res.ok) {
        console.error(`[llm] gemini failed ${res.status}: ${body.replace(/\s+/g, " ").slice(0, 300)}`);
        const transient = res.status >= 500 || /UNAVAILABLE|high demand|try again/i.test(body);
        if (transient && attempt < 2) continue;
        return null;
      }
      const data = JSON.parse(body) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
      const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("").trim();
      return text && text.length > 0 ? text : null;
    } catch (error) {
      console.error(`[llm] gemini error (attempt ${attempt + 1}):`, error instanceof Error ? error.message : error);
      if (attempt >= 2) return null;
    }
  }
  return null;
}

async function callAnthropic(apiKey: string, model: string, req: LlmRequest): Promise<string | null> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model,
      max_tokens: req.maxOutputTokens ?? 1024,
      system: req.systemPrompt,
      messages: [{ role: "user", content: req.userPrompt }],
      temperature: req.temperature ?? 0.6
    })
  });
  const body = await res.text().catch(() => "");
  if (!res.ok) {
    console.error(`[llm] anthropic failed ${res.status}: ${body.slice(0, 300)}`);
    return null;
  }
  const data = JSON.parse(body) as { content?: Array<{ type?: string; text?: string }> };
  const text = data.content?.find((c) => c.type === "text")?.text?.trim();
  return text && text.length > 0 ? text : null;
}

async function callOpenAiCompatible(
  provider: "groq" | "openrouter" | "openai",
  apiKey: string,
  model: string,
  req: LlmRequest
): Promise<string | null> {
  const url =
    provider === "groq"
      ? "https://api.groq.com/openai/v1/chat/completions"
      : provider === "openrouter"
        ? "https://openrouter.ai/api/v1/chat/completions"
        : "https://api.openai.com/v1/chat/completions";
  const headers: Record<string, string> = {
    authorization: `Bearer ${apiKey}`,
    "content-type": "application/json"
  };
  if (provider === "openrouter") {
    headers["HTTP-Referer"] = "https://aslam-software-studio-production.up.railway.app";
    headers["X-Title"] = "ASLAM Software Studio";
  }
  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: req.systemPrompt },
        { role: "user", content: req.userPrompt }
      ],
      temperature: req.temperature ?? 0.6,
      // OpenAI-compatible providers reject very high caps (Groq: 16384).
      max_tokens: Math.min(req.maxOutputTokens ?? 1024, 16384)
    })
  });
  const body = await res.text().catch(() => "");
  if (!res.ok) {
    console.error(`[llm] ${provider} failed ${res.status}: ${body.slice(0, 300)}`);
    return null;
  }
  const data = JSON.parse(body) as { choices?: Array<{ message?: { content?: string } }> };
  const text = data.choices?.[0]?.message?.content?.trim();
  return text && text.length > 0 ? text : null;
}

async function callProvider(provider: ProviderName, apiKey: string, req: LlmRequest): Promise<string | null> {
  const model = modelFor(provider);
  if (provider === "gemini") return callGemini(apiKey, model, req);
  if (provider === "anthropic") return callAnthropic(apiKey, model, req);
  return callOpenAiCompatible(provider, apiKey, model, req);
}

export async function generateText(req: LlmRequest): Promise<LlmResult | null> {
  const providers = configuredProviders();
  if (!providers.length) {
    console.log("[llm] no AI provider key configured");
    return null;
  }
  const purpose = req.purpose?.trim() || "general";
  const budget = await canUseAi(purpose);
  if (!budget.allowed) {
    console.log(`[llm] skipped (${purpose}): ${budget.reason} (used ${budget.used}/${budget.limit})`);
    return null;
  }
  for (let i = 0; i < providers.length; i += 1) {
    const { provider, apiKey } = providers[i]!;
    try {
      const text = await callProvider(provider, apiKey, req);
      if (text) {
        if (i > 0) console.log(`[llm] using fallback provider ${provider}`);
        await recordAiUse(purpose, provider);
        return { text, provider };
      }
    } catch (error) {
      console.error(`[llm] ${provider} error:`, error instanceof Error ? error.message : error);
    }
    if (i < providers.length - 1) {
      console.log(`[llm] ${provider} failed, trying next provider`);
    }
  }
  return null;
}
