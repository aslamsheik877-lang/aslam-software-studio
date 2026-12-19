// apps/api/src/curated-demos.ts
// Bespoke, owner-reviewed demos. A curated demo is researched and hand-built for
// one lead (real details, local currency/language, real images) and stored under
// apps/web/site/custom/. On boot it is published as a new demo revision for that
// lead and is NEVER sent to the customer automatically — the owner opens it in
// the admin panel and uses "Send Email" / "Send WhatsApp" after approval.

import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { DatabaseClient } from "@aslam-studio/database";

const WEB_DIR = process.env.WEB_DIR?.trim() || join(dirname(fileURLToPath(import.meta.url)), "../../../web");

export interface CuratedDemoEntry {
  key: string;
  enquiryName: string;
  sourcePrefix: string;
  htmlFile: string;
  demoName: string;
}

export const CURATED_DEMOS: CuratedDemoEntry[] = [
  {
    key: "crowne-plaza-riyadh-palace",
    enquiryName: "Crowne Plaza Riyadh Palace",
    sourcePrefix: "AUTO-MAPS:",
    htmlFile: "riyadh-palace.html",
    demoName: "Hotel Website Demo"
  }
];

function publicBaseUrl(): string {
  return (process.env.PUBLIC_BASE_URL || process.env.APP_URL || "https://aslam-software-studio-production.up.railway.app")
    .trim()
    .replace(/\/+$/, "");
}

export async function publishCuratedDemos(database: DatabaseClient): Promise<number> {
  let published = 0;
  for (const entry of CURATED_DEMOS) {
    try {
      const enquiry = await database.customerEnquiry.findFirst({
        where: { name: entry.enquiryName, source: { startsWith: entry.sourcePrefix } },
        orderBy: { createdAt: "desc" },
        select: {
          id: true, name: true, companyName: true, contactEmail: true, contactPhone: true,
          projectType: true, requirements: true, requestedFeatures: true
        }
      });
      if (!enquiry) continue;

      const latest = await database.demoWorkspace.findFirst({
        where: { enquiryId: enquiry.id },
        orderBy: { revision: "desc" },
        select: { id: true, revision: true }
      });
      // Read the curated page first so a changed file is always re-published.
      const html = await readFile(join(WEB_DIR, "site", "custom", entry.htmlFile), "utf8");
      if (!/<body[\s>]/i.test(html)) {
        console.error(`[demo] curated demo ${entry.htmlFile} is not a valid HTML page`);
        continue;
      }
      const contentHash = createHash("sha256").update(html).digest("hex").slice(0, 16);

      if (latest) {
        const already = await database.auditEvent.findFirst({
          where: { entityType: "demo_workspace", entityId: latest.id, action: "demo_workspace.curated_published" },
          orderBy: { createdAt: "desc" },
          select: { metadata: true }
        });
        const meta = (already?.metadata ?? null) as Record<string, unknown> | null;
        if (meta && meta.contentHash === contentHash) continue;
      }

      const owner = await database.user.findFirst({
        where: { status: "ACTIVE" },
        orderBy: { createdAt: "asc" },
        select: { id: true }
      });
      if (!owner) {
        console.log("[demo] curated publish skipped: no active user to own the demo workspace");
        continue;
      }

      let requirementId: string;
      const currentRequirement = await database.customerRequirement.findFirst({
        where: { enquiryId: enquiry.id, status: "CURRENT" },
        orderBy: { revision: "desc" },
        select: { id: true }
      });
      if (currentRequirement) {
        requirementId = currentRequirement.id;
      } else {
        const lastRequirement = await database.customerRequirement.findFirst({
          where: { enquiryId: enquiry.id },
          orderBy: { revision: "desc" },
          select: { revision: true }
        });
        const requirement = await database.customerRequirement.create({
          data: {
            enquiryId: enquiry.id,
            revision: (lastRequirement?.revision ?? 0) + 1,
            createdByUserId: owner.id,
            projectOverview: enquiry.requirements,
            functionalRequirements: Array.isArray(enquiry.requestedFeatures) ? (enquiry.requestedFeatures as string[]) : [],
            businessGoals: [],
            nonFunctionalRequirements: [],
            integrations: [],
            acceptanceCriteria: []
          },
          select: { id: true }
        });
        requirementId = requirement.id;
      }

      const environmentKey = `demo-${randomUUID()}`;
      const previewUrl = `${publicBaseUrl()}/demo/${environmentKey}`;
      const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);

      const created = await database.$transaction(async (tx) => {
        const demo = await tx.demoWorkspace.create({
          data: {
            enquiryId: enquiry.id,
            requirementId,
            createdByUserId: owner.id,
            revision: (latest?.revision ?? 0) + 1,
            status: "READY",
            name: entry.demoName,
            environmentKey,
            previewUrl,
            expiresAt,
            maxStorageMb: 250,
            maxRuntimeHours: 40,
            integrationManifest: [],
            dataPolicy: {
              isolatedWorkspace: true,
              syntheticDataOnly: false,
              productionCredentialsAllowed: false,
              outboundProductionIntegrationsAllowed: false,
              expiryDays: 14,
              autoGenerated: false,
              curated: true
            },
            demoHtml: html,
            previousDemoId: latest?.id ?? null
          },
          select: { id: true, revision: true }
        });
        await tx.auditEvent.create({
          data: {
            actorType: "SYSTEM",
            action: "demo_workspace.curated_published",
            entityType: "demo_workspace",
            entityId: demo.id,
            metadata: { curatedKey: entry.key, enquiryId: enquiry.id, revision: demo.revision, previewUrl, template: "custom", contentHash }
          }
        });
        await tx.outboxEvent.create({
          data: {
            eventKey: randomUUID(),
            eventType: "customer.demo.ready",
            aggregateType: "customer_enquiry",
            aggregateId: enquiry.id,
            payload: { enquiryId: enquiry.id, demoId: demo.id, previewUrl }
          }
        });
        await tx.customerEnquiry.update({ where: { id: enquiry.id }, data: { status: "DEMO_READY" } });
        return demo;
      });

      console.log(
        `[demo] curated demo published for "${enquiry.name}" revision=${created.revision} url=${previewUrl} ` +
        `(OWNER review first; not sent to the customer)`
      );
      published += 1;
    } catch (error) {
      console.error(`[demo] curated publish failed for ${entry.key}:`, error instanceof Error ? error.message : error);
    }
  }
  return published;
}
