// apps/api/src/delivery.ts
// Final product delivery after the customer approves the demo / accepts the quotation.
// Builds a complete single-file product app from the enquiry (Gemini when available,
// else the approved demo page), stores it on the latest DemoWorkspace, marks the
// enquiry CONVERTED and sends the product link to the customer.

import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "@aslam-studio/database";
import { extractHtml, buildFallbackDemoHtml, type DemoEnquiry } from "./demo.js";
import { sendProductDeliveredNotification } from "./notifications.js";

function publicBaseUrl(): string {
  return (process.env.PUBLIC_BASE_URL || process.env.APP_URL || "https://aslam-software-studio-production.up.railway.app")
    .trim()
    .replace(/\/+$/, "");
}

async function generateProductHtml(enquiry: DemoEnquiry): Promise<string | null> {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  if (!apiKey) return null;
  const model = (process.env.GEMINI_MODEL || "gemini-3.5-flash-lite").trim();
  const features = enquiry.requestedFeatures.length
    ? enquiry.requestedFeatures.join(", ")
    : "the main features implied by the requirements";

  const systemPrompt =
    "You are a senior full-stack engineer at ASLAM Software Studio. " +
    "Build the FINAL deliverable web app for a paying customer as a single self-contained HTML file. " +
    "Use inline CSS and inline JavaScript only. Do not use any external resources (no CDNs, fonts, images or scripts). " +
    "Make it complete, polished, mobile responsive and fully working with realistic sample data. " +
    "Use localStorage so data persists across reloads. Include navigation between all requested features, " +
    "working forms, filters, search, add/edit/delete where useful, and a clean dashboard. " +
    "Do not include any backend calls or real login credentials. " +
    "Add a small 'Delivered by ASLAM Software Studio' footer note. " +
    "Output ONLY raw HTML starting with <!DOCTYPE html>. No explanations, no markdown fences.";

  const userPrompt =
    `Customer: ${enquiry.name}${enquiry.companyName ? ` (${enquiry.companyName})` : ""}\n` +
    `Project type: ${enquiry.projectType}\n` +
    `Requirements: ${enquiry.requirements}\n` +
    `Requested features: ${features}\n` +
    `Build the complete final ${enquiry.projectType} product.`;

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: { "x-goog-api-key": apiKey, "content-type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: "user", parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.4, maxOutputTokens: 12288 }
        })
      }
    );
    const body = await res.text().catch(() => "");
    if (!res.ok) {
      console.error(`[delivery] gemini failed ${res.status}: ${body.slice(0, 300)}`);
      return null;
    }
    const data = JSON.parse(body) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("").trim() || "";
    return extractHtml(text);
  } catch (error) {
    console.error("[delivery] gemini error:", error instanceof Error ? error.message : error);
    return null;
  }
}

export async function runFinalDelivery(database: DatabaseClient, enquiryId: string): Promise<void> {
  try {
    // Idempotent: one final product per enquiry.
    const existing = await database.demoWorkspace.findFirst({
      where: { enquiryId, finalHtml: { not: null } },
      select: { id: true }
    });
    if (existing) {
      console.log(`[delivery] already delivered enquiry=${enquiryId}`);
      return;
    }

    const enquiry = await database.customerEnquiry.findUnique({
      where: { id: enquiryId },
      select: {
        id: true, name: true, companyName: true, contactEmail: true, contactPhone: true,
        projectType: true, requirements: true, requestedFeatures: true
      }
    });
    if (!enquiry) {
      console.log(`[delivery] skipped: enquiry not found ${enquiryId}`);
      return;
    }

    const latestDemo = await database.demoWorkspace.findFirst({
      where: { enquiryId },
      orderBy: { revision: "desc" },
      select: { id: true, environmentKey: true, demoHtml: true }
    });
    if (!latestDemo) {
      console.log(`[delivery] skipped: no demo workspace for enquiry=${enquiryId}`);
      return;
    }

    const enquiryData: DemoEnquiry = {
      id: enquiry.id,
      name: enquiry.name,
      companyName: enquiry.companyName,
      contactEmail: enquiry.contactEmail,
      contactPhone: enquiry.contactPhone,
      projectType: enquiry.projectType,
      requirements: enquiry.requirements,
      requestedFeatures: Array.isArray(enquiry.requestedFeatures) ? (enquiry.requestedFeatures as string[]) : []
    };

    console.log(`[delivery] building final product for enquiry=${enquiryId}`);
    const html =
      (await generateProductHtml(enquiryData)) ??
      latestDemo.demoHtml ??
      buildFallbackDemoHtml(enquiryData);

    const productUrl = `${publicBaseUrl()}/product/${latestDemo.environmentKey}`;
    const deliveredAt = new Date();

    await database.$transaction(async (tx) => {
      await tx.demoWorkspace.update({
        where: { id: latestDemo.id },
        data: { finalHtml: html, deliveredAt, status: "APPROVED", approvedAt: deliveredAt }
      });
      await tx.auditEvent.create({
        data: {
          actorType: "SYSTEM",
          action: "delivery.product_delivered",
          entityType: "demo_workspace",
          entityId: latestDemo.id,
          metadata: { enquiryId, productUrl }
        }
      });
      await tx.outboxEvent.create({
        data: {
          eventKey: randomUUID(),
          eventType: "customer.product.delivered",
          aggregateType: "customer_enquiry",
          aggregateId: enquiryId,
          payload: { enquiryId, demoId: latestDemo.id, productUrl }
        }
      });
      await tx.customerEnquiry.update({
        where: { id: enquiryId },
        data: { status: "CONVERTED" }
      });
    });

    console.log(`[delivery] product ready enquiry=${enquiryId} url=${productUrl}`);

    await sendProductDeliveredNotification({
      enquiry: {
        name: enquiry.name,
        companyName: enquiry.companyName,
        contactEmail: enquiry.contactEmail,
        contactPhone: enquiry.contactPhone,
        projectType: enquiry.projectType
      },
      productUrl
    });
  } catch (error) {
    console.error("[delivery] failed:", error instanceof Error ? error.message : error);
  }
}
