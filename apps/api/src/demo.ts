// apps/api/src/demo.ts
// Automatic demo generation for website enquiries.
// Builds a single-file HTML demo from the enquiry (Gemini when available, else a
// deterministic template), stores it on a DemoWorkspace, and sends the live link.

import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "@aslam-studio/database";
import { sendDemoReadyNotification } from "./notifications.js";
import { generateText } from "./llm.js";
import { buildTemplateDemoHtml, pickTemplate } from "./demo-templates.js";
import { injectDemoImages, type DemoImage } from "./demo-images.js";

export interface DemoEnquiry {
  id: string;
  name: string;
  companyName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  projectType: string;
  requirements: string;
  requestedFeatures: string[];
  source?: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function publicBaseUrl(): string {
  return (process.env.PUBLIC_BASE_URL || process.env.APP_URL || "https://aslam-software-studio-production.up.railway.app")
    .trim()
    .replace(/\/+$/, "");
}

export function extractHtml(raw: string): string | null {
  let text = raw.trim();
  // Strip markdown code fences if the model wrapped the HTML.
  const fence = text.match(/```(?:html)?\s*([\s\S]*?)```/i);
  if (fence && fence[1]) text = fence[1].trim();
  const startMatch = text.match(/<!DOCTYPE html|<html[\s>]/i);
  if (!startMatch || startMatch.index === undefined) return null;
  text = text.slice(startMatch.index);
  const endIdx = text.toLowerCase().lastIndexOf("</html>");
  if (endIdx !== -1) text = text.slice(0, endIdx + 7);
  if (text.length < 200 || text.length > 400_000) return null;
  if (!/<body[\s>]/i.test(text)) return null;
  return text;
}

async function generateDemoHtml(enquiry: DemoEnquiry, instructions?: string): Promise<string | null> {
  const features = enquiry.requestedFeatures.length
    ? enquiry.requestedFeatures.join(", ")
    : "the main features implied by the requirements";

  const template = pickTemplate({
    name: enquiry.name,
    companyName: enquiry.companyName,
    projectType: enquiry.projectType,
    requirements: enquiry.requirements,
    requestedFeatures: enquiry.requestedFeatures,
    ...(enquiry.source ? { source: enquiry.source } : {})
  });

  const systemPrompt =
    "You are a senior front-end engineer at ASLAM Software Studio. " +
    "Create a single self-contained HTML file for a live customer demo. " +
    "Quality bar: this must look like a premium, agency-built production website — NOT a simple template. " +
    "Use inline CSS and inline JavaScript only. Do not use any external resources (no CDNs, fonts, images or scripts). " +
    "Design system: CSS variables for the palette, strong typography scale, generous spacing, gradients, soft shadows, rounded cards, hover and reveal animations, sticky navbar with mobile menu. " +
    "Build AT LEAST 10 rich sections: sticky nav, hero with headline + CTA + stats, featured services/features cards, interactive catalogue/menu/tabs with filters and search, working cart or booking or enquiry flow with validation and localStorage, testimonials/reviews, gallery or showcase, FAQ accordion, contact section with WhatsApp button, and footer. " +
    "Include realistic sample data (real-sounding names, prices, photos via CSS gradients/emoji/SVG only), working tabs, filters, add-to-cart/booking, forms with success states and toast notifications. " +
    "Write 700+ lines of polished HTML/CSS/JS. No lorem ipsum, no placeholder-looking text, no login credentials, no backend calls. " +
    "Include a small 'Demo preview by ASLAM Software Studio' note. " +
    "Use the customer's REAL local details from the Requirements and the Lead research section: their city, country, address, phone, email, currency (for example SAR for Saudi Arabia, never a default currency), and their local language (for example Arabic + English with RTL support for Saudi Arabia). Match the structure and quality of leading competitor websites in that market and add our own polish. Never invent a different country, currency or brand. " +
    (instructions
      ? "This is a REVISED demo. You MUST keep the full premium quality and apply every requested change from the owner / customer feedback. "
      : "") +
    "Output ONLY raw HTML starting with <!DOCTYPE html>. No explanations, no markdown fences.";

  const userPrompt =
    `Customer: ${enquiry.name}${enquiry.companyName ? ` (${enquiry.companyName})` : ""}\n` +
    `Project type: ${enquiry.projectType}\n` +
    `Requirements: ${enquiry.requirements}\n` +
    `Requested features: ${features}\n` +
    `Design direction to match the studio's premium quality bar — ${template.label}: ${template.summary}\n` +
    (instructions ? `Changes requested by the owner / customer (apply all of them):\n${instructions}\n` : "") +
    `Build a premium, complete, clickable demo for this ${enquiry.projectType} project.`;

  const result = await generateText({ systemPrompt, userPrompt, temperature: 0.5, maxOutputTokens: 16384, purpose: "demo" });
  if (!result) return null;
  return extractHtml(result.text);
}

export function buildFallbackDemoHtml(enquiry: DemoEnquiry): string {
  const name = escapeHtml(enquiry.name);
  const company = enquiry.companyName ? escapeHtml(enquiry.companyName) : "";
  const type = escapeHtml(enquiry.projectType);
  const requirements = escapeHtml(enquiry.requirements);
  const features = enquiry.requestedFeatures.length
    ? enquiry.requestedFeatures.map((f) => `<li>${escapeHtml(f)}</li>`).join("")
    : "<li>Core workflow</li><li>Dashboard</li><li>Reports</li>";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${type} Demo - ASLAM Software Studio</title>
<style>
  :root { --bg:#0b1220; --panel:#111c31; --line:#21324f; --text:#e6edf7; --muted:#9db0cc; --accent:#4f9cf9; }
  * { box-sizing:border-box; }
  body { margin:0; font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif; background:var(--bg); color:var(--text); }
  header { padding:20px 24px; border-bottom:1px solid var(--line); display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; }
  .brand { font-weight:700; letter-spacing:.2px; }
  .badge { font-size:12px; color:var(--muted); border:1px solid var(--line); padding:4px 10px; border-radius:999px; }
  main { max-width:960px; margin:0 auto; padding:28px 20px 60px; }
  h1 { margin:0 0 8px; font-size:clamp(24px,4vw,38px); }
  p.lead { color:var(--muted); margin:0 0 24px; line-height:1.5; }
  .grid { display:grid; gap:16px; grid-template-columns:repeat(auto-fit,minmax(220px,1fr)); margin:24px 0; }
  .card { background:var(--panel); border:1px solid var(--line); border-radius:14px; padding:18px; }
  .card h3 { margin:0 0 8px; font-size:16px; }
  .card p { margin:0; color:var(--muted); font-size:14px; line-height:1.5; }
  ul.features { list-style:none; padding:0; display:grid; gap:10px; grid-template-columns:repeat(auto-fit,minmax(200px,1fr)); }
  ul.features li { background:var(--panel); border:1px solid var(--line); border-radius:10px; padding:12px 14px; }
  .btn { display:inline-block; margin-top:8px; background:var(--accent); color:#04101f; font-weight:600; border:0; border-radius:10px; padding:10px 16px; cursor:pointer; }
  .note { margin-top:36px; font-size:12px; color:var(--muted); }
  footer { border-top:1px solid var(--line); padding:18px 24px; color:var(--muted); font-size:13px; text-align:center; }
</style>
</head>
<body>
<header>
  <div class="brand">ASLAM Software Studio</div>
  <div class="badge">Live demo preview</div>
</header>
<main>
  <h1>${type} Demo</h1>
  <p class="lead">Prepared for ${name}${company ? ` from ${company}` : ""}. This is a preview of the requested solution.</p>
  <div class="grid">
    <div class="card"><h3>Overview</h3><p>${requirements}</p></div>
    <div class="card"><h3>Status</h3><p id="status">Ready for review</p><button class="btn" id="approveBtn">Approve demo</button></div>
  </div>
  <h2>Requested features</h2>
  <ul class="features">${features}</ul>
  <p class="note">Demo preview by ASLAM Software Studio</p>
</main>
<footer>Questions? Reply to our email or WhatsApp message and the team will follow up.</footer>
<script>
  var btn = document.getElementById('approveBtn');
  if (btn) btn.addEventListener('click', function () {
    document.getElementById('status').textContent = 'Thanks! Your feedback was recorded for the demo.';
    btn.textContent = 'Approved';
    btn.disabled = true;
  });
</script>
</body>
</html>`;
}

export interface AutoDemoOptions {
  // Owner / customer change requests for a revised demo.
  instructions?: string;
  // Send the ready notification to the customer. Default true.
  notify?: boolean;
  // If true, keep the old demo when AI cannot generate a new one (manual rebuild).
  requireAi?: boolean;
  // Reject an AI rebuild that is smaller than this many characters (thin output).
  minAiHtmlChars?: number;
  // Photos collected by the automatic lead research step (embedded as data URIs).
  images?: DemoImage[];
  // Build a bespoke AI demo for this lead (using its research + competitor brief).
  // Falls back to the premium template when AI is unavailable or output is weak.
  bespoke?: boolean;
}

// Quality gate for a bespoke AI demo. A weak, thin, broken or off-brand page is
// rejected so the lead gets the premium template demo instead.
export function isBespokeDemoUsable(html: string, enquiry: Pick<DemoEnquiry, "name" | "companyName">): boolean {
  if (html.length < 20_000) return false;
  if (/lorem ipsum/i.test(html)) return false;
  // The demo must be self-contained: external scripts / stylesheets are blocked
  // by the demo page security policy, so reject pages that depend on them.
  if (/<script[^>]+src=["']https?:/i.test(html)) return false;
  if (/<link[^>]+href=["']https?:[^"']*["'][^>]*>/i.test(html)) return false;
  const h2Count = html.match(/<h2[\s>]/gi)?.length ?? 0;
  const sectionCount = html.match(/<section[\s>]/gi)?.length ?? 0;
  if (h2Count < 5 || sectionCount < 3) return false;
  // The page must name the lead (or its company), not a generic sample brand.
  const lower = html.toLowerCase();
  const names = [enquiry.name, enquiry.companyName || ""].map((v) => v.trim().toLowerCase()).filter((v) => v.length >= 3);
  const nameHit = names.some((name) => {
    if (lower.includes(name)) return true;
    // First brand word (for example "crowne") catches short-name variants.
    const firstWord = name.split(/[^a-z0-9\u0600-\u06ff]+/i).find((w) => w.length >= 4) || "";
    return firstWord.length >= 4 && lower.includes(firstWord);
  });
  if (!nameHit) return false;
  return true;
}

function autoBespokeDemoEnabled(): boolean {
  const raw = (process.env.AUTO_BESPOKE_DEMO ?? "on").trim().toLowerCase();
  return !["off", "0", "false", "no"].includes(raw);
}

export interface AutoDemoResult {
  demoId: string;
  revision: number;
  previewUrl: string;
  usedAi: boolean;
}

export async function runAutoDemo(
  database: DatabaseClient,
  enquiry: DemoEnquiry,
  options: AutoDemoOptions = {}
): Promise<AutoDemoResult | null> {
  try {
    console.log(`[demo] generating demo for enquiry ${enquiry.id}`);
    const owner = await database.user.findFirst({
      where: { status: "ACTIVE" },
      orderBy: { createdAt: "asc" },
      select: { id: true }
    });
    if (!owner) {
      console.log("[demo] skipped: no active user to own the demo workspace");
      return null;
    }

    const instructions = options.instructions?.trim() || undefined;
    let html: string | null = null;
    let usedAi = false;
    let bespoke = false;
    let templateId: string | null = null;

    if (!instructions) {
      // Bespoke path (auto lead hunt): AI writes a custom demo from the lead's own
      // research + competitor brief. Only used when it passes the quality gate.
      if (options.bespoke && autoBespokeDemoEnabled()) {
        const aiHtml = await generateDemoHtml(enquiry);
        if (aiHtml && isBespokeDemoUsable(aiHtml, enquiry)) {
          html = aiHtml;
          usedAi = true;
          bespoke = true;
          console.log(`[demo] bespoke AI demo used for enquiry ${enquiry.id} (${aiHtml.length} chars)`);
        } else {
          console.log(
            `[demo] bespoke AI demo skipped for enquiry ${enquiry.id}: ` +
            `${aiHtml ? `output failed quality gate (${aiHtml.length} chars)` : "AI unavailable"}; using premium template`
          );
        }
      }
      if (!bespoke) {
        // Premium handcrafted template from the public site, personalized for this
        // customer. This keeps the demo quality high and uses zero AI quota.
        const templateDemo = await buildTemplateDemoHtml(enquiry);
        if (templateDemo) {
          html = templateDemo.html;
          templateId = templateDemo.template.id;
          console.log(`[demo] premium template "${templateId}" used for enquiry ${enquiry.id}`);
        } else {
          const aiHtml = await generateDemoHtml(enquiry);
          html = aiHtml ?? buildFallbackDemoHtml(enquiry);
          usedAi = Boolean(aiHtml);
        }
      }
    } else {
      // Rebuild with change requests: AI rewrites the full premium demo.
      const aiHtml = await generateDemoHtml(enquiry, instructions);
      const tooSmall = Boolean(aiHtml && options.minAiHtmlChars && aiHtml.length < options.minAiHtmlChars);
      if (!aiHtml || tooSmall) {
        console.log(`[demo] rebuild skipped for enquiry ${enquiry.id}: AI unavailable or output too small${aiHtml ? ` (${aiHtml.length} chars)` : ""}`);
        if (options.requireAi) return null;
        const templateDemo = await buildTemplateDemoHtml(enquiry);
        html = templateDemo?.html ?? buildFallbackDemoHtml(enquiry);
        templateId = templateDemo?.template.id ?? null;
      } else {
        html = aiHtml;
        usedAi = true;
      }
    }

    if (html === null) html = buildFallbackDemoHtml(enquiry);

    // Add the auto-collected photos (lead website + free licensed photos) as a
    // gallery section before the footer. The template itself stays unchanged.
    const galleryImages = (options.images || []).filter((image) => image && image.dataUri && image.dataUri.startsWith("data:image/"));
    if (galleryImages.length) {
      const label = enquiry.companyName || enquiry.name;
      html = injectDemoImages(html, galleryImages, `Photo gallery — ${label}`);
    }

    // Reuse the current requirements revision, or create a minimal one from the enquiry.
    let requirementId: string;
    const currentRequirement = await database.customerRequirement.findFirst({
      where: { enquiryId: enquiry.id, status: "CURRENT" },
      orderBy: { revision: "desc" },
      select: { id: true }
    });
    if (currentRequirement) {
      requirementId = currentRequirement.id;
    } else {
      const latestRequirement = await database.customerRequirement.findFirst({
        where: { enquiryId: enquiry.id },
        orderBy: { revision: "desc" },
        select: { revision: true }
      });
      const requirement = await database.customerRequirement.create({
        data: {
          enquiryId: enquiry.id,
          revision: (latestRequirement?.revision ?? 0) + 1,
          createdByUserId: owner.id,
          projectOverview: enquiry.requirements,
          functionalRequirements: enquiry.requestedFeatures,
          businessGoals: [],
          nonFunctionalRequirements: [],
          integrations: [],
          acceptanceCriteria: []
        },
        select: { id: true }
      });
      requirementId = requirement.id;
    }

    const latestDemo = await database.demoWorkspace.findFirst({
      where: { enquiryId: enquiry.id },
      orderBy: { revision: "desc" },
      select: { revision: true, id: true }
    });
    const environmentKey = `demo-${randomUUID()}`;
    const previewUrl = `${publicBaseUrl()}/demo/${environmentKey}`;
    const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
    const demoName = `${enquiry.projectType} Demo`.slice(0, 160);

    const demo = await database.$transaction(async (tx) => {
      const created = await tx.demoWorkspace.create({
        data: {
          enquiryId: enquiry.id,
          requirementId,
          createdByUserId: owner.id,
          revision: (latestDemo?.revision ?? 0) + 1,
          status: "READY",
          name: demoName,
          environmentKey,
          previewUrl,
          expiresAt,
          maxStorageMb: 250,
          maxRuntimeHours: 40,
          integrationManifest: [],
          dataPolicy: {
            isolatedWorkspace: true,
            syntheticDataOnly: true,
            productionCredentialsAllowed: false,
            outboundProductionIntegrationsAllowed: false,
            expiryDays: 14,
            autoGenerated: true
          },
          demoHtml: html,
          previousDemoId: latestDemo?.id ?? null
        },
        select: { id: true, revision: true }
      });
      await tx.auditEvent.create({
        data: {
          actorType: "SYSTEM",
          action: instructions ? "demo_workspace.rebuilt" : "demo_workspace.auto_generated",
          entityType: "demo_workspace",
          entityId: created.id,
          metadata: {
            enquiryId: enquiry.id,
            revision: created.revision,
            previewUrl,
            usedAi,
            ...(templateId ? { template: templateId } : {}),
            ...(bespoke ? { bespoke: true } : {}),
            ...(galleryImages.length ? { images: galleryImages.length } : {}),
            ...(instructions ? { instructions: instructions.slice(0, 500) } : {})
          }
        }
      });
      await tx.outboxEvent.create({
        data: {
          eventKey: randomUUID(),
          eventType: "customer.demo.ready",
          aggregateType: "customer_enquiry",
          aggregateId: enquiry.id,
          payload: { enquiryId: enquiry.id, demoId: created.id, previewUrl }
        }
      });
      await tx.customerEnquiry.update({
        where: { id: enquiry.id },
        data: { status: "DEMO_READY" }
      });
      return created;
    });

    console.log(`[demo] ready enquiry=${enquiry.id} demo=${demo.id} url=${previewUrl}`);

    if (options.notify !== false) {
      await sendDemoReadyNotification({
        enquiry: {
          name: enquiry.name,
          companyName: enquiry.companyName,
          contactEmail: enquiry.contactEmail,
          contactPhone: enquiry.contactPhone,
          projectType: enquiry.projectType
        },
        demoName,
        previewUrl
      });
    }
    return { demoId: demo.id, revision: demo.revision, previewUrl, usedAi };
  } catch (error) {
    console.error("[demo] auto generation failed:", error instanceof Error ? error.message : error);
    return null;
  }
}

// One-time (idempotent) upgrade: earlier Freelancer / Maps lead demos were built
// with the plain AI/fallback output. Replace them with the premium template demo,
// personalized for the lead, without touching website customer demos.
export async function upgradeLegacyDemos(database: DatabaseClient, limit = 40): Promise<number> {
  try {
    const enquiries = await database.customerEnquiry.findMany({
      where: {
        status: { in: ["NEW", "QUALIFYING", "DEMO_IN_PROGRESS", "DEMO_READY", "QUOTED"] },
        OR: [{ source: { startsWith: "FREELANCER" } }, { source: { startsWith: "MAPS" } }],
        demoWorkspaces: { some: {} }
      },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: {
        id: true, name: true, companyName: true, contactEmail: true, contactPhone: true,
        projectType: true, requirements: true, requestedFeatures: true, source: true,
        demoWorkspaces: { orderBy: { revision: "desc" }, take: 1, select: { id: true } }
      }
    });
    let upgraded = 0;
    for (const enquiry of enquiries) {
      const latest = enquiry.demoWorkspaces[0];
      if (!latest) continue;
      const audit = await database.auditEvent.findFirst({
        where: {
          entityType: "demo_workspace", entityId: latest.id,
          action: { in: ["demo_workspace.auto_generated", "demo_workspace.rebuilt"] }
        },
        orderBy: { createdAt: "desc" },
        select: { metadata: true }
      });
      const meta = (audit?.metadata ?? null) as Record<string, unknown> | null;
      if (meta && (meta.template || meta.instructions || meta.usedAi)) continue;
      const result = await runAutoDemo(
        database,
        {
          id: enquiry.id,
          name: enquiry.name,
          companyName: enquiry.companyName,
          contactEmail: enquiry.contactEmail,
          contactPhone: enquiry.contactPhone,
          projectType: enquiry.projectType,
          requirements: enquiry.requirements,
          requestedFeatures: Array.isArray(enquiry.requestedFeatures) ? (enquiry.requestedFeatures as string[]) : [],
          source: enquiry.source
        },
        { notify: false }
      );
      if (result) upgraded += 1;
    }
    return upgraded;
  } catch (error) {
    console.error("[demo] legacy upgrade failed:", error instanceof Error ? error.message : error);
    return 0;
  }
}

export interface RebuildDemoResult {
  ok: boolean;
  error?: string;
  demo?: AutoDemoResult;
}

// Dashboard: rebuild the demo with owner / customer change requests.
// Creates a new revision and does NOT send it to the customer automatically.
export async function rebuildDemo(
  database: DatabaseClient,
  enquiryId: string,
  instructions?: string
): Promise<RebuildDemoResult> {
  const enquiry = await database.customerEnquiry.findUnique({
    where: { id: enquiryId },
    select: {
      id: true, name: true, companyName: true, contactEmail: true, contactPhone: true,
      projectType: true, requirements: true, requestedFeatures: true, source: true
    }
  });
  if (!enquiry) return { ok: false, error: "Enquiry not found." };

  const latest = await database.demoWorkspace.findFirst({
    where: { enquiryId },
    orderBy: { revision: "desc" },
    select: { id: true, demoHtml: true }
  });

  const demoEnquiry: DemoEnquiry = {
    id: enquiry.id,
    name: enquiry.name,
    companyName: enquiry.companyName,
    contactEmail: enquiry.contactEmail,
    contactPhone: enquiry.contactPhone,
    projectType: enquiry.projectType,
    requirements: enquiry.requirements,
    requestedFeatures: Array.isArray(enquiry.requestedFeatures) ? (enquiry.requestedFeatures as string[]) : [],
    source: enquiry.source
  };
  const clean = instructions?.trim() || undefined;
  const minAiHtmlChars = Math.max(12000, Math.floor((latest?.demoHtml?.length ?? 0) * 0.6));
  const result = await runAutoDemo(database, demoEnquiry, {
    ...(clean ? { instructions: clean } : {}),
    notify: false,
    requireAi: Boolean(latest),
    minAiHtmlChars
  });
  if (!result) {
    return {
      ok: false,
      error: latest
        ? "AI se naya demo nahi bana (daily AI limit ya provider busy). Purana demo safe hai, thodi der baad try karo."
        : "Demo nahi bana. Thodi der baad try karo."
    };
  }
  return { ok: true, demo: result };
}
