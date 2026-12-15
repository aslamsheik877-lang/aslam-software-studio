// apps/api/src/ai-reply.ts
// AI auto-reply on new customer enquiry. Env-gated: skips if no API key is present.
// Provider is auto-detected from the key prefix / env var name:
//   sk-ant-*  -> Anthropic (Claude)
//   sk-or-*   -> OpenRouter (OpenAI-compatible)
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

function getApiKey(): string | null {
  return (
    process.env.ANTHROPIC_API_KEY?.trim() ||
    process.env.OPENROUTER_API_KEY?.trim() ||
    process.env.OPENAI_API_KEY?.trim() ||
    process.env.AI_API_KEY?.trim() ||
    null
  );
}

type Provider = "anthropic" | "openrouter" | "openai";

function detectProvider(key: string): Provider {
  if (key.startsWith("sk-ant-")) return "anthropic";
  if (key.startsWith("sk-or-")) return "openrouter";
  return "openai";
}

function getModel(provider: Provider): string {
  const override = process.env.AI_MODEL?.trim();
  if (override) return override;
  if (provider === "anthropic") {
    return (process.env.ANTHROPIC_MODEL || "claude-3-5-haiku-20241022").trim();
  }
  if (provider === "openrouter") {
    return (process.env.OPENROUTER_MODEL || "openai/gpt-4o-mini").trim();
  }
  return (process.env.OPENAI_MODEL || "gpt-4o-mini").trim();
}

async function generateText(systemPrompt: string, userPrompt: string): Promise<string | null> {
  const apiKey = getApiKey();
  if (!apiKey) return null;
  const provider = detectProvider(apiKey);
  const model = getModel(provider);

  try {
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
          max_tokens: 320,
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

    // OpenAI / OpenRouter (OpenAI-compatible)
    const url = provider === "openrouter"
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
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt }
        ],
        temperature: 0.6,
        max_tokens: 320
      })
    });
    const body = await res.text().catch(() => "");
    if (!res.ok) {
      console.error(`[ai-reply] ${provider} failed ${res.status}: ${body.slice(0, 300)}`);
      // OpenRouter: retry with a free model on payment/rate errors
      if (provider === "openrouter" && [402, 429, 403].includes(res.status) && !model.endsWith(":free")) {
        console.log("[ai-reply] retrying with free model meta-llama/llama-3.2-3b-instruct:free");
        const r2 = await fetch(url, {
          method: "POST",
          headers,
          body: JSON.stringify({
            model: "meta-llama/llama-3.2-3b-instruct:free",
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: userPrompt }
            ],
            temperature: 0.6,
            max_tokens: 320
          })
        });
        const b2 = await r2.text().catch(() => "");
        if (!r2.ok) {
          console.error(`[ai-reply] openrouter (free) failed ${r2.status}: ${b2.slice(0, 300)}`);
          return null;
        }
        const d2 = JSON.parse(b2) as { choices?: Array<{ message?: { content?: string } }> };
        const t2 = d2.choices?.[0]?.message?.content?.trim();
        return t2 && t2.length > 0 ? t2 : null;
      }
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