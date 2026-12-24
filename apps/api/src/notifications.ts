// apps/api/src/notifications.ts
// Lightweight outbound notifications. No external SDK; uses fetch.
// Credentials come from environment variables. If a credential is missing,
// the corresponding channel is skipped (never throws).

function normalizePhone(value: string | null | undefined): string | null {
  if (!value) return null;
  const digits = value.replace(/\D/g, "");
  return digits.length >= 7 ? digits : null;
}

export interface EmailSendResult {
  status: "sent" | "failed" | "not_configured";
  detail?: string;
  provider?: "mailjet" | "resend";
}

const DEFAULT_MAILJET_FROM = "aslamsheik877@gmail.com";

async function sendViaMailjet(to: string, subject: string, text: string): Promise<EmailSendResult> {
  const apiKey = process.env.MAILJET_API_KEY?.trim();
  const secretKey = process.env.MAILJET_SECRET_KEY?.trim();
  const fromEmail = (process.env.MAILJET_FROM || DEFAULT_MAILJET_FROM).trim();
  if (!apiKey || !secretKey) {
    return { status: "not_configured", detail: "MAILJET_API_KEY/MAILJET_SECRET_KEY missing" };
  }
  try {
    const res = await fetch("https://api.mailjet.com/v3.1/send", {
      method: "POST",
      headers: {
        authorization: `Basic ${Buffer.from(`${apiKey}:${secretKey}`).toString("base64")}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        Messages: [
          {
            From: { Email: fromEmail, Name: "ASLAM Software Studio" },
            To: [{ Email: to }],
            Subject: subject,
            TextPart: text
          }
        ]
      })
    });
    const bodyText = await res.text().catch(() => "");
    if (!res.ok) {
      return { status: "failed", detail: `Mailjet ${res.status}: ${bodyText.slice(0, 200)}`, provider: "mailjet" };
    }
    // Mailjet can return HTTP 200 with a per-message error status.
    let msgStatus = "";
    let msgErrors = "";
    try {
      const parsed = JSON.parse(bodyText) as { Messages?: Array<{ Status?: string; Errors?: unknown }> };
      const msg = parsed.Messages?.[0];
      msgStatus = msg?.Status || "";
      if (msg?.Errors) msgErrors = JSON.stringify(msg.Errors).slice(0, 200);
    } catch {
      // ignore non-JSON response body
    }
    if (msgStatus && msgStatus !== "success") {
      return { status: "failed", detail: `Mailjet: ${msgStatus} ${msgErrors}`.trim(), provider: "mailjet" };
    }
    return { status: "sent", detail: to, provider: "mailjet" };
  } catch (error) {
    const message = error instanceof Error ? error.message : "network error";
    return { status: "failed", detail: message, provider: "mailjet" };
  }
}

async function sendViaResend(to: string, subject: string, text: string): Promise<EmailSendResult> {
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const fromEmail = (process.env.EMAIL_FROM || process.env.RESEND_FROM || "").trim();
  if (!resendKey) return { status: "not_configured", detail: "RESEND_API_KEY missing" };
  if (!fromEmail) return { status: "not_configured", detail: "EMAIL_FROM missing" };
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${resendKey}`, "content-type": "application/json" },
      body: JSON.stringify({ from: fromEmail, to: [to], subject, text })
    });
    const body = await res.text().catch(() => "");
    if (!res.ok) {
      return { status: "failed", detail: `Resend ${res.status}: ${body.slice(0, 200)}`, provider: "resend" };
    }
    return { status: "sent", detail: to, provider: "resend" };
  } catch (error) {
    const message = error instanceof Error ? error.message : "network error";
    return { status: "failed", detail: message, provider: "resend" };
  }
}

// Tries Mailjet first (its sender is verified, so it can reach any customer),
// then falls back to Resend. Never throws.
export async function sendEmail(to: string, subject: string, text: string): Promise<EmailSendResult> {
  const attempts: Array<() => Promise<EmailSendResult>> = [];
  if (process.env.MAILJET_API_KEY?.trim() && process.env.MAILJET_SECRET_KEY?.trim()) {
    attempts.push(() => sendViaMailjet(to, subject, text));
  }
  if (process.env.RESEND_API_KEY?.trim()) {
    attempts.push(() => sendViaResend(to, subject, text));
  }
  if (attempts.length === 0) {
    return { status: "not_configured", detail: "MAILJET_API_KEY/MAILJET_SECRET_KEY or RESEND_API_KEY missing" };
  }
  let last: EmailSendResult = { status: "not_configured" };
  for (const attempt of attempts) {
    last = await attempt();
    if (last.status === "sent") return last;
  }
  return last;
}

export interface QuotationSentContext {
  quotation: {
    id: string;
    title: string;
    currency: string;
    totalAmount: string | number;
    revision?: number;
  };
  enquiry: {
    name: string;
    companyName: string | null;
    contactEmail: string | null;
    contactPhone: string | null;
  };
}

export async function sendQuotationSentNotification(ctx: QuotationSentContext): Promise<void> {
  const { quotation, enquiry } = ctx;
  const amount = Number(quotation.totalAmount);
  const money = Number.isFinite(amount)
    ? `${quotation.currency} ${amount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : String(quotation.totalAmount);

  const tasks: Promise<void>[] = [];

  // --- Email via Mailjet, then Resend as fallback ---
  const toEmail = enquiry.contactEmail?.trim();
  if (toEmail) {
    const subject = `Quotation: ${quotation.title}`;
    const text =
      `Hi ${enquiry.name},\n\n` +
      `Thank you for your enquiry${enquiry.companyName ? ` (${enquiry.companyName})` : ""}.\n` +
      `Please find your quotation below:\n\n` +
      `Title: ${quotation.title}\n` +
      `Amount: ${money}\n\n` +
      `Reply to this email if you have any questions. We will follow up shortly.\n\n` +
      `Best regards,\nASLAM Software Studio`;
    tasks.push(
      (async () => {
        const res = await sendEmail(toEmail, subject, text);
        if (res.status === "sent") {
          console.log(`[notify] quotation ${quotation.id} email sent to ${toEmail} via ${res.provider}`);
        } else {
          console.error(`[notify] quotation email ${res.status}: ${res.detail || ""}`);
        }
      })()
    );
  }

  // --- WhatsApp via Meta Cloud API ---
  const waToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const waPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const waTo = normalizePhone(enquiry.contactPhone);
  if (waToken && waPhoneId && waTo) {
    const waBody =
      `Hi ${enquiry.name}, your quotation "${quotation.title}" (${money}) has been sent. ` +
      `Reply here if you have questions. - ASLAM Software Studio`;
    const apiVersion = (process.env.WHATSAPP_API_VERSION || "v20.0").trim();
    tasks.push(
      (async () => {
        try {
          const res = await fetch(`https://graph.facebook.com/${apiVersion}/${waPhoneId}/messages`, {
            method: "POST",
            headers: {
              authorization: `Bearer ${waToken}`,
              "content-type": "application/json"
            },
            body: JSON.stringify({
              messaging_product: "whatsapp",
              to: waTo,
              type: "text",
              text: { body: waBody }
            })
          });
          if (!res.ok) {
            const body = await res.text().catch(() => "");
            console.error(`[notify] whatsapp failed ${res.status}: ${body.slice(0, 300)}`);
          } else {
            console.log(`[notify] quotation ${quotation.id} whatsapp sent to ${waTo}`);
          }
        } catch (error) {
          console.error("[notify] whatsapp error:", error instanceof Error ? error.message : error);
        }
      })()
    );
  } else if (waTo) {
    console.log("[notify] whatsapp skipped: WHATSAPP_ACCESS_TOKEN/WHATSAPP_PHONE_NUMBER_ID not set");
  }

  await Promise.allSettled(tasks);
}

export interface DemoReadyContext {
  enquiry: {
    name: string;
    companyName: string | null;
    contactEmail: string | null;
    contactPhone: string | null;
    projectType: string;
  };
  demoName: string;
  previewUrl: string;
}

export interface NotifyChannels {
  email?: boolean;
  whatsapp?: boolean;
}

export interface ChannelResult {
  status: "sent" | "failed" | "skipped" | "not_configured";
  detail?: string | undefined;
}

export interface DemoSendResult {
  email: ChannelResult;
  whatsapp: ChannelResult;
}

export type DemoNotificationVariant = "ready" | "followup";

// Turns provider errors into short Hinglish text the owner can act on.
export function friendlySendError(channel: "email" | "whatsapp", detail: string | undefined): string {
  const d = (detail || "").trim();
  if (channel === "whatsapp") {
    if (!d) return "WhatsApp nahi gaya.";
    if (/131030|allowed list/i.test(d)) {
      return "WhatsApp test number sirf allowed numbers ko bhej sakta hai. Meta dashboard ke recipient list me customer ka number add karo.";
    }
    if (/131047|re-engagement|24\s*hour|more than 24 hours/i.test(d)) {
      return "WhatsApp 24-hour rule: customer ne pichhle 24 ghante me message nahi kiya. Pehle customer ko message karna hoga ya approved template bhejna hoga.";
    }
    if (/not_configured|not configured|missing/i.test(d)) {
      return "WhatsApp setting missing hai (WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID).";
    }
    if (/No customer phone/i.test(d)) return "Customer ka phone number nahi hai.";
    return `WhatsApp nahi gaya: ${d}`;
  }
  if (!d) return "Email nahi gaya.";
  if (/testing emails|verify a domain|statusCode.*403|Resend 403/i.test(d)) {
    return "Email test mode me hai. Resend me domain verify karo aur EMAIL_FROM apne domain ka email set karo.";
  }
  if (/not_configured|not configured|missing/i.test(d)) {
    return "Email setting missing hai (MAILJET_API_KEY / MAILJET_SECRET_KEY / RESEND_API_KEY).";
  }
  if (/No customer email/i.test(d)) return "Customer ka email nahi hai.";
  return `Email nahi gaya: ${d}`;
}

export async function sendDemoReadyNotification(
  ctx: DemoReadyContext,
  channels: NotifyChannels = {},
  variant: DemoNotificationVariant = "ready"
): Promise<DemoSendResult> {
  const { enquiry, demoName, previewUrl } = ctx;
  const isFollowUp = variant === "followup";
  const wantEmail = channels.email !== false;
  const wantWhatsapp = channels.whatsapp !== false;
  const result: DemoSendResult = {
    email: { status: "skipped", detail: "Email channel not requested" },
    whatsapp: { status: "skipped", detail: "WhatsApp channel not requested" }
  };
  const tasks: Promise<void>[] = [];

  // --- Email via Mailjet, then Resend as fallback ---
  const toEmail = enquiry.contactEmail?.trim();
  if (wantEmail && !toEmail) {
    result.email = { status: "skipped", detail: "No customer email" };
  } else if (wantEmail && toEmail) {
    const subject = isFollowUp
      ? `Quick check-in: your free demo website is ready — ${enquiry.name}`
      : `Your free demo website is ready — ${enquiry.name}`;
    const text = isFollowUp
      ? `Hi ${enquiry.name},\n\n` +
        `Just checking in — did you get a chance to open the free demo website we prepared for you?\n\n` +
        `${previewUrl}\n\n` +
        `Tell us what you think. We can change the text, photos, colours or prices — just reply to this email.\n\n` +
        `Best regards,\nASLAM Software Studio`
      : `Hi ${enquiry.name},\n\n` +
        `We prepared a free live demo website for you (${demoName}). Open it here:\n\n` +
        `${previewUrl}\n\n` +
        `Open the link on your phone or computer and try it out. Reply to this email with your feedback and the team will follow up.\n\n` +
        `Best regards,\nASLAM Software Studio`;
    tasks.push(
      (async () => {
        const res = await sendEmail(toEmail, subject, text);
        if (res.status === "sent") {
          result.email = { status: "sent", detail: toEmail };
          console.log(`[notify] demo email sent to ${toEmail} via ${res.provider}`);
        } else if (res.status === "not_configured") {
          result.email = { status: "not_configured", detail: res.detail };
        } else {
          result.email = { status: "failed", detail: res.detail };
          console.error(`[notify] demo email failed: ${res.detail || ""}`);
        }
      })()
    );
  }

  // --- WhatsApp via Meta Cloud API ---
  const waToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const waPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const waTo = normalizePhone(enquiry.contactPhone);
  if (wantWhatsapp && (!waToken || !waPhoneId)) {
    result.whatsapp = { status: "not_configured", detail: "WhatsApp service not configured" };
  } else if (wantWhatsapp && !waTo) {
    result.whatsapp = { status: "skipped", detail: "No customer phone" };
  } else if (wantWhatsapp && waTo && waToken && waPhoneId) {
    const waBody = isFollowUp
      ? `Hi ${enquiry.name}, just checking in — did you open the free demo website we prepared for you? ${previewUrl} Tell us what you think, we can change anything. - ASLAM Software Studio`
      : `Hi ${enquiry.name}, we prepared a free live demo website for you (${demoName}): ${previewUrl} ` +
        `Open it and reply with your feedback. - ASLAM Software Studio`;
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
              text: { body: waBody }
            })
          });
          if (!res.ok) {
            const body = await res.text().catch(() => "");
            console.error(`[notify] demo whatsapp failed ${res.status}: ${body.slice(0, 300)}`);
            result.whatsapp = { status: "failed", detail: `WhatsApp ${res.status}: ${body.slice(0, 120)}` };
          } else {
            result.whatsapp = { status: "sent", detail: waTo };
            console.log(`[notify] demo whatsapp sent to ${waTo}`);
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : "network error";
          console.error("[notify] demo whatsapp error:", message);
          result.whatsapp = { status: "failed", detail: message };
        }
      })()
    );
  }

  await Promise.allSettled(tasks);
  return result;
}

export interface OwnerAlertResult {
  status: "sent" | "failed" | "not_configured";
  detail?: string | undefined;
}

// Sends an email alert to the studio owner (checklist received, demo ready, etc.).
// Never throws; returns the status so callers can log it.
export async function sendOwnerAlert(subject: string, text: string): Promise<OwnerAlertResult> {
  const toEmail = (
    process.env.OWNER_ALERT_EMAIL ||
    process.env.TOKEN_ALERT_EMAIL ||
    process.env.BOOTSTRAP_ADMIN_EMAIL ||
    "aslamsheik877@gmail.com"
  ).trim();
  const res = await sendEmail(toEmail, subject, text);
  if (res.status !== "sent") {
    if (res.status === "not_configured") {
      console.log("[notify] owner alert skipped: email provider not set");
      return { status: "not_configured", detail: res.detail };
    }
    console.error(`[notify] owner alert failed: ${res.detail || ""}`);
    return { status: "failed", detail: res.detail };
  }
  console.log(`[notify] owner alert sent to ${toEmail} via ${res.provider}: ${subject}`);
  return { status: "sent", detail: toEmail };
}

export interface ProductDeliveredContext {
  enquiry: {
    name: string;
    companyName: string | null;
    contactEmail: string | null;
    contactPhone: string | null;
    projectType: string;
  };
  productUrl: string;
  // Direct ZIP download (final product + README + requirements files).
  zipUrl?: string;
}

export async function sendProductDeliveredNotification(ctx: ProductDeliveredContext): Promise<void> {
  const { enquiry, productUrl } = ctx;
  const zipUrl = ctx.zipUrl || `${productUrl}/download`;
  const tasks: Promise<void>[] = [];

  // --- Email via Mailjet, then Resend as fallback ---
  const toEmail = enquiry.contactEmail?.trim();
  if (toEmail) {
    const subject = `Your product is ready — ${enquiry.projectType}`;
    const text =
      `Hi ${enquiry.name},\n\n` +
      `Thank you for approving the demo. Your final product (${enquiry.projectType}) is ready:\n\n` +
      `Live product: ${productUrl}\n` +
      `Download full project ZIP (code + README + requirements + details): ${zipUrl}\n\n` +
      `Open the link on your phone or computer to use it. Reply to this email with any questions or feedback.\n\n` +
      `Best regards,\nASLAM Software Studio`;
    tasks.push(
      (async () => {
        const res = await sendEmail(toEmail, subject, text);
        if (res.status === "sent") {
          console.log(`[notify] product email sent to ${toEmail} via ${res.provider}`);
        } else {
          console.error(`[notify] product email ${res.status}: ${res.detail || ""}`);
        }
      })()
    );
  }

  // --- WhatsApp via Meta Cloud API ---
  const waToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const waPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const waTo = normalizePhone(enquiry.contactPhone);
  if (waToken && waPhoneId && waTo) {
    const waBody =
      `Hi ${enquiry.name}, your final product (${enquiry.projectType}) is ready: ${productUrl} ` +
      `Full project ZIP (code + README + details): ${zipUrl} ` +
      `Open it to use. Reply here for any help. - ASLAM Software Studio`;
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
              text: { body: waBody }
            })
          });
          if (!res.ok) {
            const body = await res.text().catch(() => "");
            console.error(`[notify] product whatsapp failed ${res.status}: ${body.slice(0, 300)}`);
          } else {
            console.log(`[notify] product whatsapp sent to ${waTo}`);
          }
        } catch (error) {
          console.error("[notify] product whatsapp error:", error instanceof Error ? error.message : error);
        }
      })()
    );
  }

  await Promise.allSettled(tasks);
}