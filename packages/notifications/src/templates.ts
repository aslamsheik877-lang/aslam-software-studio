/**
 * Plain-text + simple HTML transactional templates.
 *
 * Every value is escaped for HTML. Templates never include secrets, internal
 * identifiers beyond the enquiry/quotation id, or provider names.
 */
import type { EmailMessage } from "./types.js";

type TemplateData = Record<string, string | number | null | undefined>;

const TEMPLATE_NAMES = [
  "enquiry_received",
  "quotation_sent",
  "demo_invite",
  "approval_requested"
] as const;

export type NotificationTemplate = (typeof TEMPLATE_NAMES)[number];

export function isNotificationTemplate(value: string): value is NotificationTemplate {
  return (TEMPLATE_NAMES as readonly string[]).includes(value);
}

function text(value: string | number | null | undefined): string {
  return value === null || value === undefined ? "" : String(value);
}

function escapeHtml(value: string | number | null | undefined): string {
  return text(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function requireValue(data: TemplateData, key: string): string {
  const value = text(data[key]).trim();
  if (!value) throw new Error(`Template field "${key}" is required.`);
  return value;
}

interface Rendered {
  subject: string;
  text: string;
  html: string;
}

function renderEnquiryReceived(data: TemplateData): Rendered {
  const name = requireValue(data, "name");
  const enquiryId = requireValue(data, "enquiryId");
  return {
    subject: "We received your enquiry",
    text: `Hello ${name},\n\nThank you for contacting ASLAM SOFTWARE STUDIO. We received your enquiry and will reply within one business day.\n\nReference: ${enquiryId}\n`,
    html: `<p>Hello ${escapeHtml(name)},</p><p>Thank you for contacting ASLAM SOFTWARE STUDIO. We received your enquiry and will reply within one business day.</p><p>Reference: <code>${escapeHtml(enquiryId)}</code></p>`
  };
}

function renderQuotationSent(data: TemplateData): Rendered {
  const name = requireValue(data, "name");
  const title = requireValue(data, "title");
  const total = requireValue(data, "total");
  const currency = requireValue(data, "currency");
  return {
    subject: `Your quotation: ${title}`,
    text: `Hello ${name},\n\nYour quotation "${title}" is ready.\nTotal: ${currency} ${total}\n\nReply to this email with any questions.\n`,
    html: `<p>Hello ${escapeHtml(name)},</p><p>Your quotation <strong>${escapeHtml(title)}</strong> is ready.</p><p>Total: <strong>${escapeHtml(currency)} ${escapeHtml(total)}</strong></p><p>Reply to this email with any questions.</p>`
  };
}

function renderDemoInvite(data: TemplateData): Rendered {
  const name = requireValue(data, "name");
  const previewUrl = requireValue(data, "previewUrl");
  const expiresAt = requireValue(data, "expiresAt");
  return {
    subject: "Your demo is ready",
    text: `Hello ${name},\n\nYour demo is ready:\n${previewUrl}\n\nThis link expires on ${expiresAt}.\n`,
    html: `<p>Hello ${escapeHtml(name)},</p><p>Your demo is ready: <a href="${escapeHtml(previewUrl)}">${escapeHtml(previewUrl)}</a></p><p>This link expires on ${escapeHtml(expiresAt)}.</p>`
  };
}

function renderApprovalRequested(data: TemplateData): Rendered {
  const name = requireValue(data, "name");
  const subject = requireValue(data, "subject");
  const link = text(data.link);
  return {
    subject: `Approval requested: ${subject}`,
    text: `Hello ${name},\n\nApproval is requested for: ${subject}.\n${link ? `Open it here: ${link}\n` : ""}`,
    html: `<p>Hello ${escapeHtml(name)},</p><p>Approval is requested for: <strong>${escapeHtml(subject)}</strong>.</p>${link ? `<p><a href="${escapeHtml(link)}">Open it here</a></p>` : ""}`
  };
}

const RENDERERS: Record<NotificationTemplate, (data: TemplateData) => Rendered> = {
  enquiry_received: renderEnquiryReceived,
  quotation_sent: renderQuotationSent,
  demo_invite: renderDemoInvite,
  approval_requested: renderApprovalRequested
};

export function renderTemplate(template: string, data: TemplateData): Rendered {
  if (!isNotificationTemplate(template)) {
    throw new Error(`Unknown notification template "${template}".`);
  }
  return RENDERERS[template](data);
}

export function renderEmail(
  to: string,
  template: string,
  data: TemplateData
): EmailMessage {
  const address = to.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) || address.length > 254) {
    throw new Error("A valid recipient email address is required.");
  }
  const rendered = renderTemplate(template, data);
  return { to: address, ...rendered };
}
