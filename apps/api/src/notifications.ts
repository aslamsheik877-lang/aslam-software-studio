// apps/api/src/notifications.ts
// Lightweight outbound notifications. No external SDK; uses fetch.
// Credentials come from environment variables. If a credential is missing,
// the corresponding channel is skipped (never throws).

function normalizePhone(value: string | null | undefined): string | null {
  if (!value) return null;
  const digits = value.replace(/\D/g, "");
  return digits.length >= 7 ? digits : null;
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

  // --- Email via Resend ---
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const fromEmail = (process.env.EMAIL_FROM || process.env.RESEND_FROM || "").trim();
  const toEmail = enquiry.contactEmail?.trim();
  if (resendKey && fromEmail && toEmail) {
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
        try {
          const res = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: {
              authorization: `Bearer ${resendKey}`,
              "content-type": "application/json"
            },
            body: JSON.stringify({ from: fromEmail, to: [toEmail], subject, text })
          });
          if (!res.ok) {
            const body = await res.text().catch(() => "");
            console.error(`[notify] resend failed ${res.status}: ${body.slice(0, 300)}`);
          } else {
            console.log(`[notify] quotation ${quotation.id} email sent to ${toEmail}`);
          }
        } catch (error) {
          console.error("[notify] resend error:", error instanceof Error ? error.message : error);
        }
      })()
    );
  } else if (!resendKey || !fromEmail) {
    // only log once-ish; keep quiet in tests
    if (toEmail) console.log("[notify] email skipped: RESEND_API_KEY/EMAIL_FROM not set");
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

export async function sendDemoReadyNotification(ctx: DemoReadyContext): Promise<void> {
  const { enquiry, demoName, previewUrl } = ctx;
  const tasks: Promise<void>[] = [];

  // --- Email via Resend ---
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const fromEmail = (process.env.EMAIL_FROM || process.env.RESEND_FROM || "").trim();
  const toEmail = enquiry.contactEmail?.trim();
  if (resendKey && fromEmail && toEmail) {
    const subject = `Your live demo is ready — ${enquiry.projectType}`;
    const text =
      `Hi ${enquiry.name},\n\n` +
      `Good news — your live demo (${demoName}) is ready to view:\n\n` +
      `${previewUrl}\n\n` +
      `Open the link on your phone or computer and try it out. Reply to this email with your feedback and the team will follow up.\n\n` +
      `Best regards,\nASLAM Software Studio`;
    tasks.push(
      (async () => {
        try {
          const res = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { authorization: `Bearer ${resendKey}`, "content-type": "application/json" },
            body: JSON.stringify({ from: fromEmail, to: [toEmail], subject, text })
          });
          if (!res.ok) {
            const body = await res.text().catch(() => "");
            console.error(`[notify] demo resend failed ${res.status}: ${body.slice(0, 300)}`);
          } else {
            console.log(`[notify] demo email sent to ${toEmail}`);
          }
        } catch (error) {
          console.error("[notify] demo resend error:", error instanceof Error ? error.message : error);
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
      `Hi ${enquiry.name}, your live demo (${demoName}) is ready: ${previewUrl} ` +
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
          } else {
            console.log(`[notify] demo whatsapp sent to ${waTo}`);
          }
        } catch (error) {
          console.error("[notify] demo whatsapp error:", error instanceof Error ? error.message : error);
        }
      })()
    );
  }

  await Promise.allSettled(tasks);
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
}

export async function sendProductDeliveredNotification(ctx: ProductDeliveredContext): Promise<void> {
  const { enquiry, productUrl } = ctx;
  const tasks: Promise<void>[] = [];

  // --- Email via Resend ---
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const fromEmail = (process.env.EMAIL_FROM || process.env.RESEND_FROM || "").trim();
  const toEmail = enquiry.contactEmail?.trim();
  if (resendKey && fromEmail && toEmail) {
    const subject = `Your product is ready — ${enquiry.projectType}`;
    const text =
      `Hi ${enquiry.name},\n\n` +
      `Thank you for approving the demo. Your final product (${enquiry.projectType}) is ready:\n\n` +
      `${productUrl}\n\n` +
      `Open the link on your phone or computer to use it. Reply to this email with any questions or feedback.\n\n` +
      `Best regards,\nASLAM Software Studio`;
    tasks.push(
      (async () => {
        try {
          const res = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { authorization: `Bearer ${resendKey}`, "content-type": "application/json" },
            body: JSON.stringify({ from: fromEmail, to: [toEmail], subject, text })
          });
          if (!res.ok) {
            const body = await res.text().catch(() => "");
            console.error(`[notify] product resend failed ${res.status}: ${body.slice(0, 300)}`);
          } else {
            console.log(`[notify] product email sent to ${toEmail}`);
          }
        } catch (error) {
          console.error("[notify] product resend error:", error instanceof Error ? error.message : error);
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