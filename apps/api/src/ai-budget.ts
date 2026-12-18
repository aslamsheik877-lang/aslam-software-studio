// apps/api/src/ai-budget.ts
// Daily AI budget so free-tier Gemini / Groq limits are never burned in a few hours.
// - Every successful AI call is recorded as an audit event ("ai.generate").
// - Non-delivery work (demos, replies, proposals) can use up to AI_DAILY_LIMIT -
//   AI_DELIVERY_RESERVE calls. The reserved calls stay free so an approved customer
//   always gets a final product.
// - Auto-found leads (Freelancer, Maps and any future platform) are capped per UTC
//   day with LEAD_DAILY_LIMIT so there is always AI budget for the next customer.

import type { DatabaseClient } from "@aslam-studio/database";

const AI_ACTION = "ai.generate";

let database: DatabaseClient | null = null;
const memoryUsage = new Map<string, number>();

export function setAiBudgetDatabase(db: DatabaseClient): void {
  database = db;
}

export function startOfUtcDay(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function envInt(name: string, fallback: number, min: number, max: number): number {
  // An empty string must use the default, not become 0.
  const raw = process.env[name]?.trim() ? Number(process.env[name]) : NaN;
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(raw)));
}

// Raised defaults: free Gemini + Groq quota easily covers this, and the
// delivery reserve still keeps AI calls free for approved customers.
export function aiDailyLimit(): number {
  return envInt("AI_DAILY_LIMIT", 120, 1, 1000);
}

export function aiDeliveryReserve(): number {
  return envInt("AI_DELIVERY_RESERVE", 15, 0, 500);
}

export function leadDailyLimit(): number {
  return envInt("LEAD_DAILY_LIMIT", 20, 1, 100);
}

export async function getAiUsedToday(now: Date = new Date()): Promise<number> {
  const dayStart = startOfUtcDay(now);
  if (database) {
    try {
      return await database.auditEvent.count({
        where: { action: AI_ACTION, createdAt: { gte: dayStart } }
      });
    } catch (error) {
      console.error("[ai-budget] usage count failed:", error instanceof Error ? error.message : error);
    }
  }
  return memoryUsage.get(dayStart.toISOString()) ?? 0;
}

export interface AiBudgetCheck {
  allowed: boolean;
  used: number;
  limit: number;
  reason?: string;
}

export async function canUseAi(purpose: string, now: Date = new Date()): Promise<AiBudgetCheck> {
  const limit = aiDailyLimit();
  const used = await getAiUsedToday(now);
  const reserve = purpose === "delivery" ? 0 : Math.min(aiDeliveryReserve(), Math.max(0, limit - 1));
  const allowedUpTo = limit - reserve;
  if (used >= allowedUpTo) {
    return {
      allowed: false,
      used,
      limit,
      reason: purpose === "delivery"
        ? "AI daily limit reached"
        : `AI daily limit reached (${reserve} call(s) reserved for final delivery)`
    };
  }
  return { allowed: true, used, limit };
}

export async function recordAiUse(purpose: string, provider: string, now: Date = new Date()): Promise<void> {
  const dayKey = startOfUtcDay(now).toISOString();
  memoryUsage.set(dayKey, (memoryUsage.get(dayKey) ?? 0) + 1);
  if (!database) return;
  try {
    await database.auditEvent.create({
      data: {
        actorType: "SYSTEM",
        action: AI_ACTION,
        entityType: "ai_usage",
        entityId: purpose,
        metadata: { purpose, provider, dateKey: dayKey.slice(0, 10) }
      }
    });
  } catch (error) {
    console.error("[ai-budget] record failed:", error instanceof Error ? error.message : error);
  }
}

// Auto-found leads from every platform (Freelancer, Maps, future sources), not
// website enquiries or manually added ones.
export async function countLeadsToday(now: Date = new Date()): Promise<number> {
  if (!database) return 0;
  try {
    return await database.customerEnquiry.count({
      where: {
        createdAt: { gte: startOfUtcDay(now) },
        NOT: { source: { in: ["WEBSITE", "ADMIN"] } }
      }
    });
  } catch (error) {
    console.error("[ai-budget] lead count failed:", error instanceof Error ? error.message : error);
    return 0;
  }
}

export interface AiBudgetStatus {
  date: string;
  limit: number;
  reserve: number;
  used: number;
  remaining: number;
  autoRemaining: number;
  leadsToday: number;
  leadLimit: number;
}

export async function getAiBudgetStatus(now: Date = new Date()): Promise<AiBudgetStatus> {
  const limit = aiDailyLimit();
  const reserve = Math.min(aiDeliveryReserve(), Math.max(0, limit - 1));
  const used = await getAiUsedToday(now);
  return {
    date: startOfUtcDay(now).toISOString().slice(0, 10),
    limit,
    reserve,
    used,
    remaining: Math.max(0, limit - used),
    autoRemaining: Math.max(0, limit - reserve - used),
    leadsToday: await countLeadsToday(now),
    leadLimit: leadDailyLimit()
  };
}
