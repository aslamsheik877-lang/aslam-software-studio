// apps/api/src/token-expiry.ts
// Warns the studio owner 4 days before a company API token expires.
// How it works:
// - Tokens with a known lifetime (FREELANCER_ACCESS_TOKEN: 30 days) are tracked
//   automatically. The first time a token value is seen, its fingerprint
//   (sha256 prefix, never the token) and expected expiry are saved in the audit
//   log. A rotated token gets a new fingerprint, so its clock resets.
// - Extra tokens can be declared with TOKEN_EXPIRY_WATCH="NAME=YYYY-MM-DD,...".
// - Each check logs the days left. When 4 days or fewer remain (or the token
//   already expired), the owner gets an email + WhatsApp message, at most once
//   per day per token.
// Alerts go to TOKEN_ALERT_EMAIL / TOKEN_ALERT_WHATSAPP, or the owner defaults.

import { createHash } from "node:crypto";
import type { DatabaseClient } from "@aslam-studio/database";

const DAY_MS = 24 * 60 * 60 * 1000;
export const TOKEN_WARN_DAYS = 4;
const FIRST_SEEN_ACTION = "token_watch.first_seen";
const REMINDER_ACTION = "token_expiry.reminder_sent";
const ENTITY_TYPE = "api_token";
const DEFAULT_ALERT_EMAIL = "aslamsheik877@gmail.com";
const DEFAULT_ALERT_WHATSAPP = "919880991294";

interface LifetimeToken {
  name: string;
  lifetimeDays: number;
  expiresAtEnv: string;
}

// Tokens we can track without any manual date, because we know how long they live.
const LIFETIME_TOKENS: LifetimeToken[] = [
  { name: "FREELANCER_ACCESS_TOKEN", lifetimeDays: 30, expiresAtEnv: "FREELANCER_TOKEN_EXPIRES_AT" }
];

export interface TrackedToken {
  name: string;
  expiresAt: Date;
  source: "lifetime" | "env" | "config";
}

export interface TokenExpiryStatus {
  name: string;
  expiresAt: string;
  daysLeft: number;
  source: TrackedToken["source"];
  warn: boolean;
}

function fingerprint(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

// Date-only values ("2027-01-16") mean the end of that day (UTC).
function parseExpiryDate(value: string | undefined): Date | null {
  const raw = (value || "").trim();
  if (!raw) return null;
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T23:59:59.000Z` : raw;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

function daysLeft(expiresAt: Date, now: Date): number {
  return Math.ceil((expiresAt.getTime() - now.getTime()) / DAY_MS);
}

async function ensureLifetimeToken(database: DatabaseClient, name: string, tokenValue: string, lifetimeDays: number): Promise<Date> {
  const fp = fingerprint(tokenValue);
  const latest = await database.auditEvent.findFirst({
    where: { action: FIRST_SEEN_ACTION, entityType: ENTITY_TYPE, entityId: name },
    orderBy: { createdAt: "desc" },
    select: { metadata: true }
  });
  const meta = (latest?.metadata ?? null) as Record<string, unknown> | null;
  if (meta && meta.fingerprint === fp && typeof meta.expiresAt === "string") {
    const saved = new Date(meta.expiresAt);
    if (!Number.isNaN(saved.getTime())) return saved;
  }
  const expiresAt = new Date(Date.now() + lifetimeDays * DAY_MS);
  await database.auditEvent.create({
    data: {
      actorType: "SYSTEM",
      action: FIRST_SEEN_ACTION,
      entityType: ENTITY_TYPE,
      entityId: name,
      metadata: { fingerprint: fp, lifetimeDays, expiresAt: expiresAt.toISOString() }
    }
  });
  console.log(`[token-watch] tracking ${name} until ${expiresAt.toISOString().slice(0, 10)} (${lifetimeDays} days)`);
  return expiresAt;
}

export async function collectTrackedTokens(database: DatabaseClient): Promise<TrackedToken[]> {
  const tokens: TrackedToken[] = [];

  for (const item of LIFETIME_TOKENS) {
    const value = process.env[item.name]?.trim();
    if (!value) continue;
    const override = parseExpiryDate(process.env[item.expiresAtEnv]);
    if (override) {
      tokens.push({ name: item.name, expiresAt: override, source: "env" });
    } else {
      tokens.push({ name: item.name, expiresAt: await ensureLifetimeToken(database, item.name, value, item.lifetimeDays), source: "lifetime" });
    }
  }

  const watch = process.env.TOKEN_EXPIRY_WATCH?.trim();
  if (watch) {
    for (const entry of watch.split(",")) {
      const [rawName, rawDate] = entry.split("=");
      const name = (rawName || "").trim();
      const expiresAt = parseExpiryDate(rawDate);
      if (!name || !expiresAt) continue;
      if (tokens.some((t) => t.name === name)) continue;
      tokens.push({ name, expiresAt, source: "config" });
    }
  }

  return tokens;
}

export async function getTokenExpiryStatus(database: DatabaseClient): Promise<TokenExpiryStatus[]> {
  const now = new Date();
  const tokens = await collectTrackedTokens(database);
  return tokens
    .map((token) => {
      const left = daysLeft(token.expiresAt, now);
      return {
        name: token.name,
        expiresAt: token.expiresAt.toISOString(),
        daysLeft: left,
        source: token.source,
        warn: left <= TOKEN_WARN_DAYS
      };
    })
    .sort((a, b) => a.daysLeft - b.daysLeft);
}

function normalizePhone(value: string | null | undefined): string | null {
  if (!value) return null;
  const digits = value.replace(/\D/g, "");
  return digits.length >= 7 ? digits : null;
}

async function sendTokenExpiryAlert(name: string, expiresOn: string, left: number): Promise<void> {
  const expired = left < 0;
  const when = expired ? `expired on ${expiresOn}` : `expires in ${left} day(s) on ${expiresOn}`;
  const fix = name === "FREELANCER_ACCESS_TOKEN"
    ? "Make a new token at https://accounts.freelancer.com/settings/develop and update FREELANCER_ACCESS_TOKEN in Railway (API service -> Variables)."
    : `Update ${name} in Railway (API service -> Variables).`;
  const text =
    `ASLAM Software Studio - token reminder\n\n` +
    `${name} ${when}.\n` +
    `${expired ? "Fix it now: " : "Do it now: "}${fix}`;
  const subject = expired ? `TOKEN EXPIRED: ${name}` : `Token expires in ${left} day(s): ${name}`;

  const tasks: Promise<void>[] = [];

  // --- Email via Resend ---
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const fromEmail = (process.env.EMAIL_FROM || process.env.RESEND_FROM || "").trim();
  const toEmail = (process.env.TOKEN_ALERT_EMAIL || DEFAULT_ALERT_EMAIL).trim();
  if (resendKey && fromEmail && toEmail) {
    tasks.push((async () => {
      try {
        const res = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { authorization: `Bearer ${resendKey}`, "content-type": "application/json" },
          body: JSON.stringify({ from: fromEmail, to: [toEmail], subject, text })
        });
        if (!res.ok) {
          const body = await res.text().catch(() => "");
          console.error(`[token-watch] resend failed ${res.status}: ${body.slice(0, 300)}`);
        } else {
          console.log(`[token-watch] email sent to ${toEmail}`);
        }
      } catch (error) {
        console.error("[token-watch] resend error:", error instanceof Error ? error.message : error);
      }
    })());
  }

  // --- WhatsApp via Meta Cloud API ---
  const waToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const waPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const waTo = normalizePhone(process.env.TOKEN_ALERT_WHATSAPP || DEFAULT_ALERT_WHATSAPP);
  if (waToken && waPhoneId && waTo) {
    const apiVersion = (process.env.WHATSAPP_API_VERSION || "v20.0").trim();
    tasks.push((async () => {
      try {
        const res = await fetch(`https://graph.facebook.com/${apiVersion}/${waPhoneId}/messages`, {
          method: "POST",
          headers: { authorization: `Bearer ${waToken}`, "content-type": "application/json" },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            to: waTo,
            type: "text",
            text: { body: text }
          })
        });
        if (!res.ok) {
          const body = await res.text().catch(() => "");
          console.error(`[token-watch] whatsapp failed ${res.status}: ${body.slice(0, 300)}`);
        } else {
          console.log(`[token-watch] whatsapp sent to ${waTo}`);
        }
      } catch (error) {
        console.error("[token-watch] whatsapp error:", error instanceof Error ? error.message : error);
      }
    })());
  }

  await Promise.allSettled(tasks);
}

export async function checkTokenExpiry(database: DatabaseClient): Promise<void> {
  const now = new Date();
  const tokens = await collectTrackedTokens(database);
  if (!tokens.length) {
    console.log("[token-watch] no tokens tracked");
    return;
  }
  const todayKey = now.toISOString().slice(0, 10);

  for (const token of tokens) {
    const left = daysLeft(token.expiresAt, now);
    const dateText = token.expiresAt.toISOString().slice(0, 10);
    console.log(`[token-watch] ${token.name} expires on ${dateText} (${left < 0 ? "expired" : `${left} day(s) left`})`);
    if (left > TOKEN_WARN_DAYS) continue;

    const last = await database.auditEvent.findFirst({
      where: { action: REMINDER_ACTION, entityType: ENTITY_TYPE, entityId: token.name },
      orderBy: { createdAt: "desc" },
      select: { metadata: true }
    });
    const lastMeta = (last?.metadata ?? {}) as Record<string, unknown>;
    if (lastMeta.dateKey === todayKey) continue;

    await sendTokenExpiryAlert(token.name, dateText, left);
    await database.auditEvent.create({
      data: {
        actorType: "SYSTEM",
        action: REMINDER_ACTION,
        entityType: ENTITY_TYPE,
        entityId: token.name,
        metadata: { dateKey: todayKey, daysLeft: left, expiresAt: token.expiresAt.toISOString() }
      }
    });
    console.log(`[token-watch] reminder sent for ${token.name} (${left} day(s) left)`);
  }
}

export function startTokenExpiryWatch(database: DatabaseClient): void {
  const intervalMs = Math.max(60_000, Number(process.env.TOKEN_WATCH_INTERVAL_MS || String(6 * 60 * 60 * 1000)) || 6 * 60 * 60 * 1000);
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    void (async () => {
      try {
        await checkTokenExpiry(database);
      } catch (error) {
        console.error("[token-watch] check failed:", error instanceof Error ? error.message : error);
      } finally {
        running = false;
      }
    })();
  };
  setTimeout(tick, 20_000).unref();
  setInterval(tick, intervalMs).unref();
  console.log(`[token-watch] started: reminders ${TOKEN_WARN_DAYS} days before expiry, checked every ${Math.round(intervalMs / 3_600_000)} h`);
}
