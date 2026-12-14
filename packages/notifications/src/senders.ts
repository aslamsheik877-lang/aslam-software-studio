/**
 * Notification sender factory.
 *
 * Reads provider configuration from env. A missing key keeps that channel off;
 * it never throws at startup. Routes never call providers directly: they write
 * outbox events and the scheduler drains them.
 */
import { createResendEmailSender } from "./email.js";
import { createWhatsAppSender } from "./whatsapp.js";
import type { NotificationSenders } from "./outbox.js";

export function createNotificationSenders(
  env: NodeJS.ProcessEnv = process.env
): NotificationSenders {
  const senders: NotificationSenders = {};
  if (env.RESEND_API_KEY && env.RESEND_FROM_EMAIL) {
    try {
      const maxPerMinute = env.RESEND_MAX_PER_MINUTE ? Number(env.RESEND_MAX_PER_MINUTE) : undefined;
      senders.email = createResendEmailSender({
        apiKey: env.RESEND_API_KEY,
        fromEmail: env.RESEND_FROM_EMAIL,
        maxPerMinute
      });
    } catch (error) {
      process.stderr.write(
        `Email sender disabled: ${error instanceof Error ? error.message : "invalid configuration"}\n`
      );
    }
  }
  if (env.WHATSAPP_ACCESS_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID) {
    try {
      senders.whatsapp = createWhatsAppSender({
        accessToken: env.WHATSAPP_ACCESS_TOKEN,
        phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID
      });
    } catch (error) {
      process.stderr.write(
        `WhatsApp sender disabled: ${error instanceof Error ? error.message : "invalid configuration"}\n`
      );
    }
  }
  return senders;
}
