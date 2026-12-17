// apps/api/src/freelancer.ts
// Freelancer.com integration. Env-gated on FREELANCER_ACCESS_TOKEN.
// Every sync: fetch active projects, keep ones matching studio keywords,
// create a customer enquiry per new project (source "FREELANCER:<projectId>"),
// and automatically generate a demo for each new enquiry.
// Does not place bids and does not spend any Freelancer credits.

import type { DatabaseClient } from "@aslam-studio/database";
import { runAutoDemo, type DemoEnquiry } from "./demo.js";
import { canUseAi, countLeadsToday, leadDailyLimit } from "./ai-budget.js";
import { randomUUID } from "node:crypto";

const API_BASE = "https://www.freelancer.com/api";

const DEFAULT_KEYWORDS = [
  "website", "web app", "web application", "software", "portal", "dashboard",
  "react", "next.js", "node", "python", "php", "wordpress", "shopify", "woocommerce",
  "laravel", "django", "api", "crm", "erp", "automation", "scraper", "bot",
  "ecommerce", "e-commerce", "landing page", "frontend", "backend", "full stack",
  "fullstack", "mobile app", "saas"
];

interface FreelancerProject {
  id: number;
  title?: string;
  description?: string;
  preview_description?: string;
  type?: string;
  jobs?: Array<{ name?: string }>;
  skills?: Array<{ name?: string }>;
  budget?: { minimum?: number | null; maximum?: number | null };
  currency?: { code?: string };
  seo_url?: string;
  owner_id?: number | null;
}

function keywords(): string[] {
  const raw = process.env.FREELANCER_KEYWORDS?.trim();
  if (raw === "*") return [];
  if (raw) {
    return raw.split(",").map((k) => k.trim().toLowerCase()).filter(Boolean);
  }
  return DEFAULT_KEYWORDS;
}

function matchesKeywords(project: FreelancerProject, words: string[]): boolean {
  if (!words.length) return true;
  const text = [
    project.title || "",
    project.description || "",
    project.preview_description || "",
    ...(project.jobs || []).map((j) => j.name || ""),
    ...(project.skills || []).map((s) => s.name || "")
  ].join(" \n ").toLowerCase();
  return words.some((word) => text.includes(word));
}

export async function verifyFreelancerToken(token: string): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE}/users/0.1/self/`, {
      headers: { "Freelancer-OAuth-V1": token, "content-type": "application/json" }
    });
    const body = await res.text().catch(() => "");
    if (!res.ok) {
      console.error(`[freelancer] token check failed ${res.status}: ${body.slice(0, 200)}`);
      return false;
    }
    try {
      const data = JSON.parse(body) as { result?: { username?: string; display_name?: string } };
      console.log(`[freelancer] connected as ${data.result?.username || data.result?.display_name || "account"}`);
    } catch {
      console.log("[freelancer] token valid");
    }
    return true;
  } catch (error) {
    console.error("[freelancer] token check error:", error instanceof Error ? error.message : error);
    return false;
  }
}

async function fetchActiveProjects(token: string, limit: number): Promise<FreelancerProject[]> {
  const url =
    `${API_BASE}/projects/0.1/projects/active/?limit=${encodeURIComponent(String(limit))}` +
    `&full_description=true&job_details=true&sort_field=time_updated&reverse_sort=true`;
  const res = await fetch(url, {
    headers: { "Freelancer-OAuth-V1": token, "content-type": "application/json" }
  });
  const body = await res.text().catch(() => "");
  if (!res.ok) {
    console.error(`[freelancer] projects fetch failed ${res.status}: ${body.slice(0, 200)}`);
    return [];
  }
  const data = JSON.parse(body) as { result?: { projects?: FreelancerProject[] } };
  return Array.isArray(data.result?.projects) ? data.result!.projects! : [];
}

function toEnquiryInput(project: FreelancerProject): {
  name: string;
  companyName: null;
  contactEmail: null;
  contactPhone: null;
  projectType: string;
  requirements: string;
  requestedFeatures: string[];
  source: string;
} {
  const title = (project.title || "").trim();
  const name = (title || `Freelancer project ${project.id}`).slice(0, 120);
  const jobs = (project.jobs || []).map((j) => (j.name || "").trim()).filter(Boolean);
  const skillNames = (project.skills || []).map((s) => (s.name || "").trim()).filter(Boolean);
  const projectType = (jobs[0] || "Project").slice(0, 80);

  const desc = (project.description || project.preview_description || title || "").trim();
  const currency = project.currency?.code || "USD";
  const min = project.budget?.minimum;
  const max = project.budget?.maximum;
  let budgetLine = "";
  if (typeof min === "number" || typeof max === "number") {
    const amount = typeof min === "number" && typeof max === "number" && max > min
      ? `${min} - ${max}`
      : String(typeof min === "number" ? min : max);
    budgetLine = `Budget: ${currency} ${amount} (${project.type || "fixed"})`;
  }
  const requirements = [desc, budgetLine].filter(Boolean).join("\n\n").slice(0, 5000);

  const features: string[] = [];
  const seen = new Set<string>();
  for (const item of [...jobs, ...skillNames]) {
    const value = item.slice(0, 200);
    const key = value.toLowerCase();
    if (!value || seen.has(key)) continue;
    seen.add(key);
    features.push(value);
    if (features.length >= 30) break;
  }

  return {
    name: name.length >= 2 ? name : `Freelancer project ${project.id}`,
    companyName: null,
    contactEmail: null,
    contactPhone: null,
    projectType,
    requirements,
    requestedFeatures: features,
    source: `FREELANCER:${project.id}`
  };
}

export async function syncFreelancerProjects(database: DatabaseClient): Promise<void> {
  const token = process.env.FREELANCER_ACCESS_TOKEN?.trim();
  if (!token) {
    console.log("[freelancer] sync skipped: FREELANCER_ACCESS_TOKEN not set");
    return;
  }
  try {
    const fetchLimit = Math.min(50, Math.max(1, Number(process.env.FREELANCER_PROJECT_LIMIT || "20") || 20));
    const configuredMaxNew = Math.min(20, Math.max(1, Number(process.env.FREELANCER_MAX_NEW || "5") || 5));

    // Daily lead cap across all auto sources, so AI quota stays free for demos
    // and for the final product of approved customers.
    const leadLimit = leadDailyLimit();
    const leadsToday = await countLeadsToday();
    const remainingToday = Math.max(0, leadLimit - leadsToday);
    if (remainingToday <= 0) {
      console.log(`[freelancer] sync skipped: daily lead limit reached (${leadsToday}/${leadLimit})`);
      return;
    }
    const maxNew = Math.min(configuredMaxNew, remainingToday);
    const words = keywords();

    const projects = await fetchActiveProjects(token, fetchLimit);
    const matched = projects.filter((p) => matchesKeywords(p, words));
    console.log(`[freelancer] fetched ${projects.length} projects, ${matched.length} matched keywords`);

    let created = 0;
    for (const project of matched) {
      if (created >= maxNew) break;
      // Keep AI budget for the demo of each new lead; stop when only reserve is left.
      const budget = await canUseAi("demo");
      if (!budget.allowed) {
        console.log(`[freelancer] sync stopped: ${budget.reason} (used ${budget.used}/${budget.limit})`);
        break;
      }
      const input = toEnquiryInput(project);
      const existing = await database.customerEnquiry.findFirst({
        where: { source: input.source },
        select: { id: true }
      });
      if (existing) continue;

      const enquiry = await database.$transaction(async (tx) => {
        const record = await tx.customerEnquiry.create({
          data: {
            ...input,
            requestedFeatures: input.requestedFeatures,
            status: "NEW"
          },
          select: { id: true, status: true, createdAt: true }
        });
        await tx.auditEvent.create({
          data: {
            actorType: "SYSTEM",
            action: "customer_enquiry.freelancer_imported",
            entityType: "customer_enquiry",
            entityId: record.id,
            metadata: { source: input.source, title: input.name, projectType: input.projectType }
          }
        });
        await tx.outboxEvent.create({
          data: {
            eventKey: randomUUID(),
            eventType: "customer.enquiry.received",
            aggregateType: "customer_enquiry",
            aggregateId: record.id,
            payload: { enquiryId: record.id, source: "FREELANCER" }
          }
        });
        return record;
      });
      created += 1;
      console.log(`[freelancer] imported enquiry=${enquiry.id} source=${input.source} title=${input.name.slice(0, 60)}`);

      // Auto-generate a demo for the new lead (same pipeline as website enquiries).
      const demoEnquiry: DemoEnquiry = {
        id: enquiry.id,
        name: input.name,
        companyName: input.companyName,
        contactEmail: input.contactEmail,
        contactPhone: input.contactPhone,
        projectType: input.projectType,
        requirements: input.requirements,
        requestedFeatures: input.requestedFeatures,
        source: input.source
      };
      await runAutoDemo(database, demoEnquiry);
    }
    console.log(`[freelancer] sync complete: created ${created} new enquiries`);
  } catch (error) {
    console.error("[freelancer] sync failed:", error instanceof Error ? error.message : error);
  }
}

export function startFreelancerSync(database: DatabaseClient): void {
  const token = process.env.FREELANCER_ACCESS_TOKEN?.trim();
  if (!token) {
    console.log("[freelancer] auto-sync disabled: FREELANCER_ACCESS_TOKEN not set");
    return;
  }
  const intervalMs = Math.max(60_000, Number(process.env.FREELANCER_SYNC_INTERVAL_MS || "1800000") || 1800000);
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    void (async () => {
      try {
        await verifyFreelancerToken(token);
        await syncFreelancerProjects(database);
      } finally {
        running = false;
      }
    })();
  };
  setTimeout(tick, 15_000).unref();
  setInterval(tick, intervalMs).unref();
  console.log(`[freelancer] auto-sync scheduled every ${Math.round(intervalMs / 60_000)} min`);
}
