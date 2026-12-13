/**
 * Resend email sender (free tier: 3,000 emails/month).
 *
 * - Reads the key from config only (env RESEND_API_KEY in the worker).
 * - Uses the Resend HTTP API directly, so the package has no runtime dependency.
 * - Enforces a per-minute cap (default 10) inside the process.
 * - Never logs the key, the full message, or the provider response body.
 */
import {
  NotificationHttpError,
  type EmailMessage,
  type EmailSendResult,
  type EmailSender,
  type NotificationFetch
} from "./types.js";

export const DEFAULT_RESEND_BASE_URL = "https://api.resend.com";
export const DEFAULT_EMAILS_PER_MINUTE = 10;

export interface ResendEmailConfig {
  apiKey: string;
  fromEmail: string;
  baseUrl?: string | undefined;
  maxPerMinute?: number | undefined;
  fetcher?: NotificationFetch | undefined;
}

function validEmail(value: string): boolean {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function validateBaseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Resend baseUrl must be a valid URL.");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!(url.protocol === "https:" || (url.protocol === "http:" && local))) {
    throw new Error("Resend baseUrl must use https (http only for localhost tests).");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("Resend baseUrl must not contain credentials or query parameters.");
  }
  return url.toString().replace(/\/$/, "");
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  const raw = await response.text();
  if (raw.length > 64_000) throw new Error("Resend response exceeded the size limit.");
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function createResendEmailSender(config: ResendEmailConfig): EmailSender {
  if (!config.apiKey?.trim()) {
    throw new Error("RESEND_API_KEY is required (set it in env/secrets, never in code).");
  }
  if (!validEmail(config.fromEmail)) {
    throw new Error("RESEND_FROM_EMAIL must be a valid email address.");
  }
  const maxPerMinute = config.maxPerMinute ?? DEFAULT_EMAILS_PER_MINUTE;
  if (!Number.isInteger(maxPerMinute) || maxPerMinute < 1 || maxPerMinute > 100) {
    throw new Error("maxPerMinute must be an integer between 1 and 100.");
  }
  const baseUrl = validateBaseUrl(config.baseUrl ?? DEFAULT_RESEND_BASE_URL);
  const fetcher = config.fetcher ?? fetch;
  const sentAt: number[] = [];

  function takeSlot(now: number): void {
    while (sentAt.length > 0 && now - (sentAt[0] ?? now) >= 60_000) sentAt.shift();
    if (sentAt.length >= maxPerMinute) {
      throw new Error(`Email rate limit reached (${maxPerMinute}/minute).`);
    }
    sentAt.push(now);
  }

  return {
    async send(message: EmailMessage): Promise<EmailSendResult> {
      if (!validEmail(message.to)) throw new Error("A valid recipient email address is required.");
      if (!message.subject.trim() || message.subject.length > 200) {
        throw new Error("Email subject must contain 1-200 characters.");
      }
      if (!message.text.trim() || !message.html.trim()) {
        throw new Error("Email text and html bodies are required.");
      }
      takeSlot(Date.now());
      const response = await fetcher(`${baseUrl}/emails`, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
        headers: {
          authorization: `Bearer ${config.apiKey}`,
          "content-type": "application/json"
        },
        body: JSON.stringify({
          from: config.fromEmail,
          to: [message.to],
          subject: message.subject,
          html: message.html,
          text: message.text
        })
      });
      const body = await readJson(response);
      if (!response.ok) {
        throw new NotificationHttpError(
          `Resend request failed with HTTP ${response.status}.`,
          response.status
        );
      }
      const id = body.id;
      if (typeof id !== "string" || !id.trim()) {
        throw new Error("Resend response did not contain a message id.");
      }
      return { id };
    }
  };
}
