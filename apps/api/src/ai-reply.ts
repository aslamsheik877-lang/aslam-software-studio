// apps/api/src/ai-reply.ts
// AI auto-reply on new customer enquiry. Env-gated: skips if OPENROUTER_API_KEY is missing.
// Uses OpenRouter (OpenAI-compatible). Defaults to a free model so it works without credits.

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

const FREE_FALLBACK_MODEL = "meta-llama/llama-3.2-3b-instruct:free";

async function callOpenRouter(model: string, apiKey: string, systemPrompt: string, userPrompt: string): Promise<{ ok: boolean; status: number; text: string | null; body: string }> {
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
      "HTTP-Referer": "https://aslam-software-studio-production.up.railway.app",
      "X-Title": "ASLAM Software Studio"
    },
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
  if (!res.ok) return { ok: false, status: res.status, text: null, body };
  let text: string | null = null;
  try {
    const data = JSON.parse(body) as { choices?: Array<{ message?: { content?: string } }> };
    text = data.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    text = null;
  }
  return { ok: true, status: res.status, text: text && text.length > 0 ? text : null, body };
}

export async function generateAiReply(enquiry: EnquiryForAiReply): Promise<string | null> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) return null;

  const model = (process.env.OPENROUTER_MODEL || process.env.OPENAI_MODEL || "openai/gpt-4o-mini").trim();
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

  try {
    let result = await callOpenRouter(model, apiKey, systemPrompt, userPrompt);
    if (!result.ok) {
      console.error(`[ai-reply] openrouter failed ${result.status}: ${result.body.slice(0, 300)}`);
      // Fall back to a free model on payment/rate errors.
      if ([402, 429, 403].includes(result.status) && model !== FREE_FALLBACK_MODEL) {
        console.log(`[ai-reply] retrying with free model ${FREE_FALLBACK_MODEL}`);
        result = await callOpenRouter(FREE_FALLBACK_MODEL, apiKey, systemPrompt, userPrompt);
        if (!result.ok) {
          console.error(`[ai-reply] openrouter (free) failed ${result.status}: ${result.body.slice(0, 300)}`);
          return null;
        }
      } else {
        return null;
      }
    }
    return result.text;
  } catch (error) {
    console.error("[ai-reply] openrouter error:", error instanceof Error ? error.message : error);
    return null;
  }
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