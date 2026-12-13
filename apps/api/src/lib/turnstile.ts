/**
 * Cloudflare Turnstile server-side verification (free, unlimited).
 *
 * The frontend widget returns a short-lived token. The API verifies it with
 * the secret key before it creates a customer enquiry. When the secret is not
 * configured the caller skips the check (local development); production must
 * set TURNSTILE_SECRET_KEY.
 *
 * The secret is never logged. A provider outage fails closed: callers get
 * { ok: false } and must return HTTP 400 "Verification failed".
 */

export const TURNSTILE_VERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const MAX_TOKEN_LENGTH = 2_048;

export interface TurnstileConfig {
  secretKey: string;
  verifyUrl?: string | undefined;
  timeoutMs?: number | undefined;
  /** Optional hostname check for the widget that issued the token. */
  expectedHostname?: string | undefined;
}

export type TurnstileResult =
  | { ok: true }
  | { ok: false; error: "missing_token" | "verification_failed" | "unavailable" };

export type TurnstileFetch = (
  input: string | URL,
  init?: RequestInit
) => Promise<Response>;

export async function verifyTurnstile(
  token: unknown,
  remoteIp: string | undefined,
  config: TurnstileConfig,
  fetcher: TurnstileFetch = fetch
): Promise<TurnstileResult> {
  if (!config.secretKey.trim()) {
    throw new Error("TURNSTILE_SECRET_KEY is required for verification.");
  }
  if (typeof token !== "string") return { ok: false, error: "missing_token" };
  const value = token.trim();
  if (!value || value.length > MAX_TOKEN_LENGTH) return { ok: false, error: "missing_token" };

  const body = new URLSearchParams({ secret: config.secretKey, response: value });
  if (remoteIp && remoteIp !== "unknown") body.set("remoteip", remoteIp);

  let response: Response;
  try {
    response = await fetcher(config.verifyUrl ?? TURNSTILE_VERIFY_URL, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(config.timeoutMs ?? 10_000),
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString()
    });
  } catch {
    return { ok: false, error: "unavailable" };
  }
  if (!response.ok) return { ok: false, error: "unavailable" };

  let payload: {
    success?: unknown;
    hostname?: unknown;
  };
  try {
    payload = (await response.json()) as typeof payload;
  } catch {
    return { ok: false, error: "unavailable" };
  }
  if (payload.success !== true) return { ok: false, error: "verification_failed" };
  if (
    config.expectedHostname &&
    (typeof payload.hostname !== "string" ||
      payload.hostname.toLowerCase() !== config.expectedHostname.toLowerCase())
  ) {
    return { ok: false, error: "verification_failed" };
  }
  return { ok: true };
}
