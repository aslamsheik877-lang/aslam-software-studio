// apps/api/src/ai-reply.ts
// AI auto-reply on new customer enquiry. Env-gated: skips if no API key is present.
// Provider is auto-detected from the API key prefix / env var name:
//   sk-ant-*  -> Anthropic (Claude)
//   sk-or-*   -> OpenRouter (OpenAI-compatible)
//   gsk_*     -> Groq (free tier, OpenAI-compatible)
//   AIza*     -> Google Gemini (free tier)
//   otherwise -> OpenAI

export interface EnquiryForAiReply {
  id: string;
  name: string;
  companyName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  projectType: string;
  requirements: string;
  requestedFeatures: string[];
}

function normalizePhone(value: string | null | undefined): string | null {
  if (!value) return null;
  const digits = value.replace(/\D/g, "");
  return digits.length >= 7 ? digits : null;
}

type Provider = "anthropic" | "openrouter" | "openai" | "groq" | "gemini";

function detectProvider(key: string): Provider {
  if (key.startsWith("sk-ant-")) return "anthropic";
  if (key.startsWith("sk-or-")) return "openrouter";
  if (key.startsWith("gsk_")) return "groq";
  if (key.startsWith("AIza") || key.startsWith("AQ.")) return "gemini";
  return "openai";
}

// Pick the API key and provider. The env var name wins; the key prefix is the fallback.
function getCredentials(): { apiKey: string; provider: Provider } | null {
  const named: Array<[string | undefined, Provider]> = [
    [process.env.GEMINI_API_KEY, "gemini"],
    [process.env.GOOGLE_API_KEY, "gemini"],
    [process.env.GROQ_API_KEY, "groq"],
    [process.env.ANTHROPIC_API_KEY, "anthropic"],
    [process.env.OPENROUTER_API_KEY, "openrouter"],
    [process.env.OPENAI_API_KEY, "openai"]
  ];
  for (const [value, provider] of named) {
    const key = value?.trim();
    if (key) return { apiKey: key, provider };
  }
  const fallback = process.env.AI_API_KEY?.trim();
  if (fallback) return { apiKey: fallback, provider: detectProvider(fallback) };
  return null;
}

function getModel(provider: Provider): string {
  const override = process.env.AI_MODEL?.trim();
  if (override) return override;
  switch (provider) {
    case "anthropic":
      return (process.env.ANTHROPIC_MODEL || "claude-3-5-haiku-20241022").trim();
    case "openrouter":
      return (process.env.OPENROUTER_MODEL || "openai/gpt-4o-mini").trim();
    case "groq":
      return (process.env.GROQ_MODEL || "llama-3.3-70b-versatile").trim();
    case "gemini":
      return (process.env.GEMINI_MODEL || "gemini-3.5-flash-lite").trim();
    default:
      return (process.env.OPENAI_MODEL || "gpt-4o-mini").trim();
  }
}

async function generateText(systemPrompt: string, userPrompt: string): Promise<string | null> {
  const creds = getCredentials();
  if (!creds) return null;
  const { apiKey, provider } = creds;
  const model = getModel(provider);

  try {
    if (provider === "gemini") {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          headers: { "x-goog-api-key": apiKey, "content-type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: "user", parts: [{ text: userPrompt }] }],
            generationConfig: { temperature: 0.6, maxOutputTokens: 400 }
          })
        }
      );
      const body = await res.text().catch(() => "");
      if (!res.ok) {
        console.error(`[ai-reply] gemini failed ${res.status}: ${body.slice(0, 300)}`);
        return null;
      }
      const data = JSON.parse(body) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
      const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("").trim();
      return text && text.length > 0 ? text : null;
    }

    if (provider === "anthropic") {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
          "content-type": "application/json"
        },
        body: JSON.stringify({
          model,
          max_tokens: 400,
          system: systemPrompt,
          messages: [{ role: "user", content: userPrompt }],
          temperature: 0.6
        })
      });
      const body = await res.text().catch(() => "");
      if (!res.ok) {
        console.error(`[ai-reply] anthropic failed ${res.status}: ${body.slice(0, 300)}`);
        return null;
      }
      const data = JSON.parse(body) as { content?: Array<{ type?: string; text?: string }> };
      const text = data.content?.find((c) => c.type === "text")?.text?.trim();
      return text && text.length > 0 ? text : null;
    }

    // OpenAI-compatible providers: OpenAI, OpenRouter, Groq
    const url =
      provider === "openrouter"
        ? "https://openrouter.ai/api/v1/chat/completions"
        : provider === "groq"
          ? "https://api.groq.com/openai/v1/chat/completions"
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
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt }
        ],
        temperature: 0.6,
        max_tokens: 400
      })
    });
    const body = await res.text().catch(() => "");
    if (!res.ok) {
      console.error(`[ai-reply] ${provider} failed ${res.status}: ${body.slice(0, 300)}`);
      return null;
    }
    const data = JSON.parse(body) as { choices?: Array<{ message?: { content?: string } }> };
    const text = data.choices?.[0]?.message?.content?.trim();
    return text && text.length > 0 ? text : null;
  } catch (error) {
    console.error("[ai-reply] error:", error instanceof Error ? error.message : error);
    return null;
  }
}

export async function generateAiReply(enquiry: EnquiryForAiReply): Promise<string | null> {
  const features = enquiry.requestedFeatures.length
    ? enquiry.requestedFeatures.join(", ")
    : "none specified";

  const systemPrompt =
    "You are the client-facing assistant for ASLAM Software Studio, a software studio. " +
    "A new customer enquiry just arrived. Write a warm, professional reply email body (no subject line). " +
    "Acknowledge their enquiry, briefly restate what you understood (project type, needs), " +
    "ask 2-3 short clarifying questions, and state next steps (a team member will follow up within one business day). " +
    "Keep it under 180 words. Do not quote prices. Sign off as 'ASLAM Software Studio'. " +
    "Output only the reply text.";

  const userPrompt =
    `Customer name: ${enquiry.name}\n` +
    `Company: ${enquiry.companyName || "not provided"}\n` +
    `Project type: ${enquiry.projectType}\n` +
    `Requirements: ${enquiry.requirements}\n` +
    `Requested features: ${features}`;

  return generateText(systemPrompt, userPrompt);
}

export async function sendAiAutoReply(enquiry: EnquiryForAiReply): Promise<void> {
  const reply = await generateAiReply(enquiry);
  if (!reply) {
    console.log("[ai-reply] skipped: no reply generated (missing key or API error)");
    return;
  }

  const tasks: Promise<void>[] = [];

  // Email via Resend
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const fromEmail = (process.env.EMAIL_FROM || process.env.RESEND_FROM || "").trim();
  const toEmail = enquiry.contactEmail?.trim();
  if (resendKey && fromEmail && toEmail) {
    tasks.push(
      (async () => {
        try {
          const subject = `Re: Your enquiry — ${enquiry.projectType}`;
          const res = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { authorization: `Bearer ${resendKey}`, "content-type": "application/json" },
            body: JSON.stringify({ from: fromEmail, to: [toEmail], subject, text: reply })
          });
          if (!res.ok) {
            const body = await res.text().catch(() => "");
            console.error(`[ai-reply] resend failed ${res.status}: ${body.slice(0, 300)}`);
          } else {
            console.log(`[ai-reply] email sent to ${toEmail}`);
          }
        } catch (error) {
          console.error("[ai-reply] resend error:", error instanceof Error ? error.message : error);
        }
      })()
    );
  }

  // WhatsApp via Meta Cloud API
  const waToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const waPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const waTo = normalizePhone(enquiry.contactPhone);
  if (waToken && waPhoneId && waTo) {
    const apiVersion = (process.env.WHATSAPP_API_VERSION || "v20.0").trim();
    tasks.push(
      (async () => {
        try {
          const res = await fetch(`https://graph.facebook.com/${apiVersion}/${waPhoneId}/messages`, {
            method: "POST",
            headers: { authorization: `Bearer ${waToken}`, "content-type": "application/json" },
            body: JSON.stringify({
              messaging_product: "whatsapp",
              to: waTo,
              type: "text",
              text: { body: reply }
            })
          });
          if (!res.ok) {
            const body = await res.text().catch(() => "");
            console.error(`[ai-reply] whatsapp failed ${res.status}: ${body.slice(0, 300)}`);
          } else {
            console.log(`[ai-reply] whatsapp sent to ${waTo}`);
          }
        } catch (error) {
          console.error("[ai-reply] whatsapp error:", error instanceof Error ? error.message : error);
        }
      })()
    );
  }

  await Promise.allSettled(tasks);
}