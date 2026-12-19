// apps/api/src/outreach-plan.ts
// After a demo is ready, the owner needs to know HOW to approach the lead.
// This module builds a short, ready-to-use outreach plan (channel order,
// WhatsApp message, email, call script, follow-up timing) from the lead's own
// details and saves it as an internal note on the enquiry, so it appears in the
// admin panel next to the lead. It never sends anything to the customer.

import type { DatabaseClient } from "@aslam-studio/database";

export interface OutreachInput {
  name: string;
  companyName?: string | null;
  city?: string;
  country?: string;
  category?: string;
  language?: string;
  rtl?: boolean;
  phone?: string | null;
  email?: string | null;
  demoUrl: string;
  hasWebsite?: boolean;
}

export interface OutreachPlan {
  channel: string;
  whatsappEnglish: string;
  whatsappLocal: string | null;
  emailSubject: string;
  emailBody: string;
  callScript: string;
  followUp: string;
  planText: string;
}

function digitsOnly(value: string | null | undefined): string {
  return (value || "").replace(/\D/g, "");
}

function isMobile(phone: string | null | undefined): boolean {
  const digits = digitsOnly(phone);
  if (!digits) return false;
  if (digits.startsWith("966")) return /^9665\d{8}$/.test(digits);
  if (digits.startsWith("971")) return /^9715\d{8}$/.test(digits);
  if (digits.startsWith("92")) return /^923\d{9}$/.test(digits);
  if (digits.startsWith("91")) return /^91[6-9]\d{9}$/.test(digits);
  return digits.length >= 11;
}

function categoryLabel(category: string | undefined, fallback = "business"): string {
  return (category || fallback).trim().toLowerCase() || fallback;
}

export function buildOutreachPlan(input: OutreachInput): OutreachPlan {
  const brand = (input.companyName || input.name).trim();
  const label = categoryLabel(input.category);
  const city = (input.city || "").trim();
  const place = city || (input.country && input.country !== "Unknown" ? input.country : "");
  const local = Boolean(input.rtl || (input.language || "").toLowerCase() === "ar");
  const mobile = isMobile(input.phone);
  const hasPhone = Boolean(digitsOnly(input.phone));
  const hasEmail = Boolean(input.email && /.+@.+\..+/.test(input.email));
  const waLink = hasPhone ? `https://wa.me/${digitsOnly(input.phone)}` : "";

  const channel = mobile
    ? "WhatsApp first (mobile number on record). Send the message below, then call the same number after 24 hours if there is no reply."
    : hasPhone
      ? "Call first (landline on record). Introduce yourself, ask for the owner or manager, then send the demo link on WhatsApp. WhatsApp can still be tried if the business has a mobile."
      : hasEmail
        ? "Email first. Send the demo link by email, then call after 24 hours if there is no reply."
        : "No phone or email on record. Visit the business in person or find a contact number on their social page before sending the demo.";

  const intro = `Hello ${input.name} 👋`;
  const whatsappEnglish =
    `${intro}\n` +
    `I am Aslam from ASLAM Software Studio. We prepared a FREE live demo website for ${brand}${place ? ` in ${place}` : ""}:\n` +
    `${input.demoUrl}\n\n` +
    `Open it on your phone and try it. It has your ${label} details, ${local ? "Arabic + English language toggle, " : ""}photos, prices and a WhatsApp button.\n` +
    `Tell me what you think. We can change the text, photos, colours or prices — free, no obligation.\n` +
    `Thank you!`;

  const whatsappLocal = local
    ? `مرحباً ${input.name} 👋\n` +
      `أنا أسلم من ASLAM Software Studio. جهزنا لك موقع تجريبي مجاني بالكامل لـ ${brand}${place ? ` في ${place}` : ""}:\n` +
      `${input.demoUrl}\n\n` +
      `افتح الرابط من جوالك وجربه. الموقع يحتوي على تفاصيل ${brand}، ${label === "business" ? "والخدمات" : "والخدمات"} والأسعار وزر واتساب مباشر.\n` +
      `أخبرني برأيك. نعدل النصوص والصور والألوان والأسعار كما تحب — مجاناً وبدون أي التزام.\n` +
      `شكراً لك!`
    : null;

  const emailSubject = `Free demo website for ${brand}`;
  const emailBody =
    `Hello ${input.name},\n\n` +
    `We prepared a free live demo website for ${brand}${place ? ` in ${place}` : ""}.\n` +
    `Open it here: ${input.demoUrl}\n\n` +
    `It is a real, clickable preview built only for your business. Open it on your phone or computer.\n` +
    `Reply to this email with your feedback. We can change the text, photos, colours or prices.\n\n` +
    `Best regards,\nAslam — ASLAM Software Studio`;

  const callScript =
    `1. Greet: "Hello, am I speaking with the owner or manager of ${brand}?"\n` +
    `2. Reason: "I am Aslam from ASLAM Software Studio. We made a free demo website for ${brand}. May I send you the link on WhatsApp?"\n` +
    `3. Value in one line: "It shows your ${label} services, prices, photos${local ? ", Arabic and English" : ""} and a WhatsApp order button. Customers can find you on Google."\n` +
    `4. Ask: "Do you already have a website, or are customers finding you only on the map / Instagram?"\n` +
    `5. Close: "I will send the link now. Please open it and tell me which part you want changed. The demo is free."\n` +
    `6. If no answer: note the time and call again the next day. Do not call more than twice a day.`;

  const followUp =
    `Day 0: send the demo link (WhatsApp + email when both exist).\n` +
    `Day 2 (48 hours): the system sends reminder 1 automatically if there is no reply.\n` +
    `Day 5: the system sends reminder 2 automatically.\n` +
    `After that: call once, or visit the shop with the demo open on your phone.`;

  const planText = [
    "--- HOW TO APPROACH THIS LEAD (demo ready, not sent yet) ---",
    `Lead: ${input.name}${input.companyName && input.companyName !== input.name ? ` (${input.companyName})` : ""} | ${label}${place ? ` | ${place}` : ""}`,
    `Demo link: ${input.demoUrl}`,
    `Contact: ${input.phone ? `phone ${input.phone}` : "no phone"} | ${input.email ? `email ${input.email}` : "no email"}${waLink ? ` | WhatsApp ${waLink}` : ""}`,
    "",
    `1) Which channel first: ${channel}`,
    "",
    "2) WhatsApp message (copy and paste):",
    whatsappEnglish,
    ...(whatsappLocal ? ["", "Arabic version:", whatsappLocal] : []),
    "",
    `3) Email (to: ${hasEmail ? input.email : "add an email first"}):`,
    `Subject: ${emailSubject}`,
    emailBody,
    "",
    "4) Call script (30 seconds):",
    callScript,
    "",
    "5) Follow-up plan:",
    followUp,
    "",
    "Tip: open the demo yourself first on your phone and check it. Send only after owner approval."
  ].join("\n");

  return {
    channel,
    whatsappEnglish,
    whatsappLocal,
    emailSubject,
    emailBody,
    callScript,
    followUp,
    planText: planText.slice(0, 4900)
  };
}

// Saves the outreach plan as an internal note (admin panel shows it on the lead)
// and an audit event. Never throws; a failure never stops the lead hunt.
export async function saveOutreachPlan(
  database: DatabaseClient,
  enquiryId: string,
  input: OutreachInput
): Promise<boolean> {
  try {
    const plan = buildOutreachPlan(input);
    const owner = await database.user.findFirst({
      where: { status: "ACTIVE" },
      orderBy: { createdAt: "asc" },
      select: { id: true }
    });
    if (!owner) {
      console.log("[outreach] skipped: no active owner user");
      return false;
    }
    await database.customerEnquiryMessage.create({
      data: {
        enquiryId,
        authorUserId: owner.id,
        body: plan.planText,
        visibility: "INTERNAL"
      }
    });
    await database.auditEvent.create({
      data: {
        actorType: "SYSTEM",
        action: "lead.outreach_plan",
        entityType: "customer_enquiry",
        entityId: enquiryId,
        metadata: { channel: plan.channel, demoUrl: input.demoUrl }
      }
    });
    console.log(`[outreach] plan saved for enquiry ${enquiryId}: ${plan.channel.slice(0, 60)}`);
    return true;
  } catch (error) {
    console.error("[outreach] save failed:", error instanceof Error ? error.message : error);
    return false;
  }
}
