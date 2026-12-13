/**
 * WhatsApp Cloud API sender (free tier: 1,000 conversations/month).
 *
 * - Template messages only, as Meta requires outside the 24-hour window.
 * - Reads WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID from config/env.
 * - Caps sends at 80 per rolling day to stay inside the 1,000/month free tier.
 * - Never logs the access token or the message body.
 */
import {
  NotificationHttpError,
  type NotificationFetch,
  type WhatsAppSendResult,
  type WhatsAppSender,
  type WhatsAppTemplateMessage
} from "./types.js";

export const DEFAULT_WHATSAPP_BASE_URL = "https://graph.facebook.com/v21.0";
export const DEFAULT_WHATSAPP_DAILY_LIMIT = 80;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface WhatsAppConfig {
  accessToken: string;
  phoneNumberId: string;
  baseUrl?: string | undefined;
  dailyLimit?: number | undefined;
  fetcher?: NotificationFetch | undefined;
}

function normalizePhone(value: string): string {
  const digits = value.replace(/[^\d]/g, "");
  if (digits.length < 7 || digits.length > 20) {
    throw new Error("WhatsApp recipient must contain 7-20 digits in international format.");
  }
  return digits;
}

function validateBaseUrl(value: string): string {
  const url = new URL(value);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!(url.protocol === "https:" || (url.protocol === "http:" && local))) {
    throw new Error("WhatsApp baseUrl must use https (http only for localhost tests).");
  }
  return url.toString().replace(/\/$/, "");
}

export function createWhatsAppSender(config: WhatsAppConfig): WhatsAppSender {
  if (!config.accessToken?.trim()) {
    throw new Error("WHATSAPP_ACCESS_TOKEN is required (set it in env/secrets, never in code).");
  }
  if (!/^\d{5,32}$/.test(config.phoneNumberId)) {
    throw new Error("WHATSAPP_PHONE_NUMBER_ID must contain digits only.");
  }
  const dailyLimit = config.dailyLimit ?? DEFAULT_WHATSAPP_DAILY_LIMIT;
  if (!Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 1_000) {
    throw new Error("dailyLimit must be an integer between 1 and 1000.");
  }
  const baseUrl = validateBaseUrl(config.baseUrl ?? DEFAULT_WHATSAPP_BASE_URL);
  const fetcher = config.fetcher ?? fetch;
  const sentAt: number[] = [];

  function takeSlot(now: number): void {
    while (sentAt.length > 0 && now - (sentAt[0] ?? now) >= DAY_MS) sentAt.shift();
    if (sentAt.length >= dailyLimit) {
      throw new Error(`WhatsApp daily limit reached (${dailyLimit}/day).`);
    }
    sentAt.push(now);
  }

  return {
    async send(message: WhatsAppTemplateMessage): Promise<WhatsAppSendResult> {
      if (!/^[a-z0-9_]{1,512}$/.test(message.template)) {
        throw new Error("WhatsApp template name must be lowercase letters, digits or underscores.");
      }
      const to = normalizePhone(message.to);
      const languageCode = message.languageCode ?? "en_US";
      if (!/^[a-z]{2}_[A-Z]{2}$/.test(languageCode)) {
        throw new Error("WhatsApp languageCode must look like en_US.");
      }
      const params = message.params ?? [];
      if (params.length > 20 || params.some((param) => typeof param !== "string" || param.length > 1_000)) {
        throw new Error("WhatsApp template parameters must be up to 20 strings of 1000 characters.");
      }
      takeSlot(Date.now());
      const response = await fetcher(`${baseUrl}/${config.phoneNumberId}/messages`, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
        headers: {
          authorization: `Bearer ${config.accessToken}`,
          "content-type": "application/json"
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to,
          type: "template",
          template: {
            name: message.template,
            language: { code: languageCode },
            ...(params.length > 0
              ? {
                  components: [
                    {
                      type: "body",
                      parameters: params.map((param) => ({ type: "text", text: param }))
                    }
                  ]
                }
              : {})
          }
        })
      });
      const raw = await response.text();
      if (!response.ok) {
        throw new NotificationHttpError(
          `WhatsApp request failed with HTTP ${response.status}.`,
          response.status
        );
      }
      let parsed: { messages?: Array<{ id?: unknown }> } = {};
      try {
        parsed = JSON.parse(raw) as typeof parsed;
      } catch {
        throw new Error("WhatsApp returned an invalid JSON response.");
      }
      const messageId = parsed.messages?.[0]?.id;
      if (typeof messageId !== "string" || !messageId.trim()) {
        throw new Error("WhatsApp response did not contain a message id.");
      }
      return { messageId };
    }
  };
}
