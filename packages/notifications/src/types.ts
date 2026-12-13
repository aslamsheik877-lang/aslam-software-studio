/**
 * Provider-neutral notification contracts.
 *
 * Business code (routes, outbox handlers) depends on these interfaces only.
 * A provider name never appears in business logic: the worker picks a sender
 * from environment configuration.
 */

export type NotificationFetch = (
  input: string | URL,
  init?: RequestInit
) => Promise<Response>;

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface EmailSendResult {
  id: string;
}

export interface EmailSender {
  send(message: EmailMessage): Promise<EmailSendResult>;
}

export interface WhatsAppTemplateMessage {
  to: string;
  template: string;
  languageCode?: string | undefined;
  /** Body parameters, in order. Text-only templates for the free tier. */
  params?: readonly string[] | undefined;
}

export interface WhatsAppSendResult {
  messageId: string;
}

export interface WhatsAppSender {
  send(message: WhatsAppTemplateMessage): Promise<WhatsAppSendResult>;
}

/** Error carrying the HTTP status so the outbox can decide on a retry. */
export class NotificationHttpError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "NotificationHttpError";
    this.status = status;
  }
}
