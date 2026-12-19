// apps/api/src/follow-up.ts
// Automatic demo follow-up: when a demo was sent to a customer and there is no
// reply after a while, send one or two short, polite reminders (email + WhatsApp)
// so the lead answers. Stops at once when the customer replies (WhatsApp chat,
// demo feedback) or the demo is approved / delivered.
//
// Env:
//   DEMO_FOLLOWUP_ENABLED=on|off (default on)
//   DEMO_FOLLOWUP_FIRST_HOURS=48
//   DEMO_FOLLOWUP_SECOND_HOURS=120
//   DEMO_FOLLOWUP_CHECK_INTERVAL_MINUTES=30

import type { DatabaseClient } from "@aslam-studio/database";
import { sendDemoReadyNotification } from "./notifications.js";

const SENT_ACTION = "demo_workspace.sent_to_customer";
const FOLLOWUP_ACTION = "demo_workspace.follow_up_sent";
const CHAT_ACTION = "whatsapp.chat_message";
const STOP_STATUSES = new Set(["APPROVED", "CONVERTED", "CLOSED", "DECLINED"]);

function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name]?.trim() ? Number(process.env[name]) : NaN;
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(raw)));
}

export function followUpEnabled(): boolean {
  const raw = (process.env.DEMO_FOLLOWUP_ENABLED ?? "on").trim().toLowerCase();
  return !["off", "0", "false", "no"].includes(raw);
}

// Hours after the demo was sent for follow-up #1 and #2.
export function followUpHours(): number[] {
  const first = envInt("DEMO_FOLLOWUP_FIRST_HOURS", 48, 1, 720);
  const second = envInt("DEMO_FOLLOWUP_SECOND_HOURS", 120, 1, 1440);
  return second > first ? [first, second] : [first];
}

// Returns 1 or 2 when the next follow-up is due, otherwise null.
export function followUpStage(sentAt: Date, followUpsSent: number, now: Date, hours: number[]): number | null {
  if (followUpsSent < 0 || followUpsSent >= hours.length) return null;
  const dueAt = sentAt.getTime() + hours[followUpsSent]! * 3_600_000;
  return now.getTime() >= dueAt ? followUpsSent + 1 : null;
}

interface SentRecord {
  enquiryId: string;
  sentAt: Date;
}

async function recentSentRecords(database: DatabaseClient): Promise<SentRecord[]> {
  const events = await database.auditEvent.findMany({
    where: { action: SENT_ACTION },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { metadata: true, createdAt: true }
  });
  const latest = new Map<string, Date>();
  for (const event of events) {
    const meta = event.metadata as { enquiryId?: unknown } | null;
    if (meta && typeof meta.enquiryId === "string" && meta.enquiryId && !latest.has(meta.enquiryId)) {
      latest.set(meta.enquiryId, event.createdAt);
    }
  }
  return Array.from(latest.entries()).map(([enquiryId, sentAt]) => ({ enquiryId, sentAt }));
}

async function hasCustomerReply(database: DatabaseClient, enquiryId: string, since: Date): Promise<boolean> {
  try {
    const chats = await database.auditEvent.findMany({
      where: { action: CHAT_ACTION, entityId: enquiryId, createdAt: { gt: since } },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { metadata: true }
    });
    return chats.some((event) => (event.metadata as { direction?: unknown } | null)?.direction === "IN");
  } catch {
    return false;
  }
}

export async function runDemoFollowUps(database: DatabaseClient, now: Date = new Date()): Promise<number> {
  const hours = followUpHours();
  const records = await recentSentRecords(database);
  let sentCount = 0;
  for (const record of records.slice(0, 25)) {
    try {
      const enquiry = await database.customerEnquiry.findUnique({
        where: { id: record.enquiryId },
        select: { id: true, name: true, companyName: true, contactEmail: true, contactPhone: true, projectType: true, status: true }
      });
      if (!enquiry || STOP_STATUSES.has(enquiry.status)) continue;
      const demo = await database.demoWorkspace.findFirst({
        where: { enquiryId: enquiry.id },
        orderBy: { revision: "desc" },
        select: { id: true, name: true, previewUrl: true, deliveredAt: true, status: true, feedbackEntries: true }
      });
      if (!demo || !demo.previewUrl || demo.deliveredAt || demo.status === "APPROVED") continue;
      // Customer already wrote feedback on the demo page?
      const feedback = Array.isArray(demo.feedbackEntries)
        ? (demo.feedbackEntries as Array<{ source?: unknown; createdAt?: unknown }>)
        : [];
      const repliedOnDemo = feedback.some(
        (entry) => entry.source === "CUSTOMER" && Date.parse(String(entry.createdAt || "")) > record.sentAt.getTime()
      );
      if (repliedOnDemo) continue;
      const followUpsSent = await database.auditEvent.count({
        where: { action: FOLLOWUP_ACTION, entityType: "customer_enquiry", entityId: enquiry.id }
      });
      const stage = followUpStage(record.sentAt, followUpsSent, now, hours);
      if (stage === null) continue;
      if (await hasCustomerReply(database, enquiry.id, record.sentAt)) continue;
      const result = await sendDemoReadyNotification(
        {
          enquiry: {
            name: enquiry.name,
            companyName: enquiry.companyName,
            contactEmail: enquiry.contactEmail,
            contactPhone: enquiry.contactPhone,
            projectType: enquiry.projectType
          },
          demoName: demo.name,
          previewUrl: demo.previewUrl
        },
        { email: true, whatsapp: true },
        "followup"
      );
      if (result.email.status !== "sent" && result.whatsapp.status !== "sent") {
        console.log(
          `[follow-up] not sent for enquiry ${enquiry.id} (${enquiry.name}): ` +
          `email=${result.email.status} whatsapp=${result.whatsapp.status}`
        );
        continue;
      }
      await database.auditEvent.create({
        data: {
          actorType: "SYSTEM",
          action: FOLLOWUP_ACTION,
          entityType: "customer_enquiry",
          entityId: enquiry.id,
          metadata: {
            enquiryId: enquiry.id,
            demoId: demo.id,
            followUpNumber: stage,
            result: { email: result.email.status, whatsapp: result.whatsapp.status }
          } as never
        }
      });
      sentCount += 1;
      console.log(
        `[follow-up] #${stage} sent for enquiry ${enquiry.id} (${enquiry.name}): ` +
        `email=${result.email.status} whatsapp=${result.whatsapp.status}`
      );
    } catch (error) {
      console.error("[follow-up] enquiry failed:", error instanceof Error ? error.message : error);
    }
  }
  return sentCount;
}

export function startDemoFollowUps(database: DatabaseClient): void {
  if (!followUpEnabled()) {
    console.log("[follow-up] disabled (DEMO_FOLLOWUP_ENABLED=off)");
    return;
  }
  const hours = followUpHours();
  const minutes = envInt("DEMO_FOLLOWUP_CHECK_INTERVAL_MINUTES", 30, 1, 720);
  const intervalMs = minutes * 60_000;
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    void (async () => {
      try {
        await runDemoFollowUps(database);
      } catch (error) {
        console.error("[follow-up] tick failed:", error instanceof Error ? error.message : error);
      } finally {
        running = false;
      }
    })();
  };
  setTimeout(tick, 120_000).unref();
  setInterval(tick, intervalMs).unref();
  console.log(`[follow-up] started: reminders ${hours.join("h, ")}h after demo sent (max ${hours.length}), checks every ${minutes} min`);
}
