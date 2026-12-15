// apps/api/src/ai-reply.ts
// AI auto-reply on new customer enquiry. Env-gated: skips if OPENAI_API_KEY is missing.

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

export async function generateAiReply(enquiry: EnquiryForAiReply): Promise<string | null> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) return null;

  const model = (process.env.OPENAI_MODEL || "gpt-4o-mini").trim();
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
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json"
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
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.error(`[ai-reply] openai failed ${res.status}: ${body.slice(0, 300)}`);
      return null;
    }
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const text = data.choices?.[0]?.message?.content?.trim();
    return text && text.length > 0 ? text : null;
  } catch (error) {
    console.error("[ai-reply] openai error:", error instanceof Error ? error.message : error);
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