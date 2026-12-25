// Small Mailjet mailer for AtlasHire (fetch only, zero dependencies).
// Mailjet's sender domain is verified (SPF/DKIM/DMARC), so mail reaches customers' inbox.
const DEFAULT_FROM = 'hello@aslam-studio.cc.cd';
const TIMEOUT_MS = 20_000;

export function mailerConfigured(env = process.env) {
  return Boolean(String(env.MAILJET_API_KEY || '').trim() && String(env.MAILJET_SECRET_KEY || '').trim());
}

export async function sendMail({ to, subject, text, html, headers, fetchImpl = fetch, env = process.env }) {
  const apiKey = String(env.MAILJET_API_KEY || '').trim();
  const secretKey = String(env.MAILJET_SECRET_KEY || '').trim();
  const fromEmail = String(env.MAILJET_FROM || DEFAULT_FROM).trim();
  if (!apiKey || !secretKey) return { status: 'not_configured', detail: 'MAILJET_API_KEY/MAILJET_SECRET_KEY missing' };

  const message = {
    From: { Email: fromEmail, Name: 'AtlasHire' },
    To: [{ Email: to }],
    Subject: subject,
    TextPart: text,
    ...(html ? { HTMLPart: html } : {}),
    ...(headers && Object.keys(headers).length ? { Headers: headers } : {}),
  };

  try {
    const res = await fetchImpl('https://api.mailjet.com/v3.1/send', {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${apiKey}:${secretKey}`).toString('base64')}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ Messages: [message] }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const bodyText = await res.text().catch(() => '');
    if (!res.ok) return { status: 'failed', detail: `Mailjet ${res.status}: ${bodyText.slice(0, 200)}` };
    // Mailjet can return HTTP 200 with a per-message error status.
    let msgStatus = '';
    let msgErrors = '';
    try {
      const parsed = JSON.parse(bodyText);
      const msg = parsed.Messages?.[0];
      msgStatus = msg?.Status || '';
      if (msg?.Errors) msgErrors = JSON.stringify(msg.Errors).slice(0, 200);
    } catch {
      // ignore non-JSON response body
    }
    if (msgStatus && msgStatus !== 'success') {
      return { status: 'failed', detail: `Mailjet: ${msgStatus} ${msgErrors}`.trim() };
    }
    return { status: 'sent', detail: to };
  } catch (error) {
    return { status: 'failed', detail: error?.message || 'network error' };
  }
}
