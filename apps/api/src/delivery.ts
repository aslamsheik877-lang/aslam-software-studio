// apps/api/src/delivery.ts
// Final product delivery after the customer approves the demo / accepts the quotation.
// Builds a complete single-file product app from the enquiry (Gemini when available,
// else the approved demo page), stores it on the latest DemoWorkspace, marks the
// enquiry CONVERTED and sends the product link to the customer.

import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "@aslam-studio/database";
import { extractHtml, buildFallbackDemoHtml, type DemoEnquiry } from "./demo.js";
import { sendProductDeliveredNotification } from "./notifications.js";
import { generateText } from "./llm.js";
import { buildZip } from "./zip.js";

function publicBaseUrl(): string {
  return (process.env.PUBLIC_BASE_URL || process.env.APP_URL || "https://aslam-software-studio-production.up.railway.app")
    .trim()
    .replace(/\/+$/, "");
}

async function generateProductHtml(enquiry: DemoEnquiry): Promise<string | null> {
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

  const result = await generateText({ systemPrompt, userPrompt, temperature: 0.4, maxOutputTokens: 12288, purpose: "delivery" });
  if (!result) return null;
  return extractHtml(result.text);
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
    const zipUrl = `${productUrl}/download`;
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
          metadata: { enquiryId, productUrl, zipUrl }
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
      productUrl,
      zipUrl
    });
  } catch (error) {
    console.error("[delivery] failed:", error instanceof Error ? error.message : error);
  }
}

export interface ProductPackageInfo {
  name: string;
  companyName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  projectType: string;
  requirements: string;
  requestedFeatures: string[];
  source: string;
  productHtml: string;
  deliveredAt: Date | null;
}

function safeSlug(value: string): string {
  const slug = value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50);
  return slug || "aslam-studio-project";
}

// Builds the customer ZIP: final product + README + requirements + details JSON.
export function buildProductZip(info: ProductPackageInfo): { buffer: Buffer; filename: string } {
  const deliveredAt = (info.deliveredAt ?? new Date()).toISOString();
  const features = info.requestedFeatures.length
    ? info.requestedFeatures.map((f) => `- ${f}`).join("\n")
    : "- Main workflow\n- Dashboard\n- Reports";

  const readme = [
    `# ${info.projectType} — ${info.name}`,
    "",
    "Delivered by ASLAM Software Studio.",
    "",
    "## Files in this ZIP",
    "- `index.html` — complete final product. Open this file in any browser to use it. No server or install is needed.",
    "- `REQUIREMENTS.md` — customer requirements and delivered features.",
    "- `PROJECT-DETAILS.json` — project details in machine-readable form.",
    "",
    "## How to use",
    "1. Unzip this folder.",
    "2. Double-click `index.html` to open the product in your browser.",
    "3. To publish it online, upload `index.html` to any static hosting (Netlify, Vercel, GitHub Pages, cPanel, Hostinger).",
    "4. Data is stored in the browser (localStorage), so it works without a backend.",
    "",
    "## Customer details",
    `- Name: ${info.name}`,
    `- Company: ${info.companyName || "-"}`,
    `- Email: ${info.contactEmail || "-"}`,
    `- Phone: ${info.contactPhone || "-"}`,
    `- Project type: ${info.projectType}`,
    `- Lead source: ${info.source}`,
    `- Delivered at: ${deliveredAt}`,
    "",
    "## Requested features delivered",
    features,
    "",
    "## Questions or changes",
    "Reply to our email or WhatsApp message and the team will help.",
    "",
    "- ASLAM Software Studio"
  ].join("\n");

  const requirementsMd = [
    `# Requirements — ${info.name}`,
    "",
    "## Customer requirement (as received)",
    "",
    info.requirements || "-",
    "",
    "## Requested features",
    "",
    features,
    ""
  ].join("\n");

  const detailsJson = JSON.stringify(
    {
      project: {
        name: info.name,
        companyName: info.companyName,
        projectType: info.projectType,
        source: info.source,
        deliveredAt
      },
      customer: {
        name: info.name,
        companyName: info.companyName,
        email: info.contactEmail,
        phone: info.contactPhone
      },
      requirements: info.requirements,
      requestedFeatures: info.requestedFeatures,
      files: ["index.html", "README.md", "REQUIREMENTS.md", "PROJECT-DETAILS.json"],
      deliveredBy: "ASLAM Software Studio"
    },
    null,
    2
  );

  const buffer = buildZip([
    { name: "index.html", content: info.productHtml },
    { name: "README.md", content: readme },
    { name: "REQUIREMENTS.md", content: requirementsMd },
    { name: "PROJECT-DETAILS.json", content: detailsJson }
  ]);
  return { buffer, filename: `${safeSlug(info.name)}-${info.projectType.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.zip` };
}
