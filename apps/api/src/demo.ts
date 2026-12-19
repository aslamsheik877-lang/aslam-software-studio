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

export async function generateDemoHtml(enquiry: DemoEnquiry, instructions?: string): Promise<string | null> {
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

  const systemPrompt = `
You are a world-class creative director and senior front-end engineer at ASLAM Software Studio.
Create ONE single self-contained HTML file for a live customer demo website.

SUCCESS TEST: the customer must be impressed in the first 3 seconds. The page must look like a premium, award-level brand website built by a top agency — never like a simple template.

TECHNICAL RULES
- Inline CSS, inline JavaScript and inline SVG only. No external resources at all (no CDN, no Google Fonts, no remote images, no remote scripts). The security policy blocks them.
- Use fonts through safe system font stacks: display serif such as Georgia, 'Times New Roman', 'Playfair Display', serif for headings; clean sans such as system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif for body; for Arabic use 'Noto Kufi Arabic', 'Tajawal', 'Segoe UI', Tahoma, sans-serif. Never load a font file.
- Start with <!DOCTYPE html>, include <html lang=".." dir="..">, <meta charset="utf-8">, <meta name="viewport" content="width=device-width, initial-scale=1">, a descriptive <title> and <meta name="description">.

FIRST-IMPRESSION HERO (must be exceptional)
- Full-height hero with a layered background: rich gradient, 2-3 soft animated colour blobs, subtle SVG pattern or grain overlay.
- Small uppercase eyebrow label, then a BOLD display headline (clamp 40px to 84px) that names the business and its biggest benefit, one short supporting line, two strong CTAs (primary gradient button + glass outline button).
- A floating glass card with 3 trust stats or opening hours, and a trust strip with rating, years in business and location. Add a tasteful image-style visual made with CSS/SVG (for example a layered plate, cup, building or geometric illustration).
- Sticky glass navbar that gets a shadow and shrinks slightly on scroll, with logo mark (inline SVG), links and a WhatsApp / call CTA. Mobile menu opens and closes.

DESIGN SYSTEM
- CSS variables for a cohesive palette chosen for this brand and industry: one deep base, one warm neutral, one vivid accent and one gradient. Alternate light and dark sections for rhythm. Never plain default white with black text.
- Strong typography scale with clamp(), generous section padding (80-110px), eyebrow labels, balanced line length, letter-spacing on uppercase labels.
- Rounded cards (18-28px), soft layered shadows, 1px subtle borders, gradient text highlights, glassmorphism on hero and nav.
- Decorative touches: angled or curved section dividers, dotted grids, small inline SVG icons for every card, numbered steps, badge ribbons.

MOTION (smooth and tasteful)
- At least 4 @keyframes animations: fadeUp, float, shimmer (button sheen or gradient shift) and pulse or marquee.
- Scroll reveal with IntersectionObserver: elements start slightly translated and fade in with staggered delays when they enter the viewport.
- Animated number counters that count up when visible, animated marquee strip with offers or keywords, hover lift on cards and buttons, image/card zoom on hover, FAQ accordion with smooth height transition, sticky-header change on scroll, back-to-top button, smooth scrolling.
- Wrap motion in @media (prefers-reduced-motion: reduce) to disable it. Transition timing 150-400ms; no slow or blocking animation.

WORKING FUNCTIONS (everything must work, no dead buttons or links)
- Category tabs with filter buttons AND live search input that filter menu / services / products with an empty-state message.
- Cart, booking or appointment flow: select items or slots, see a live total, fill a form with validation (required fields, phone pattern), submit shows a success state + toast notification, and the state is saved in localStorage.
- Booking form must place a real order message into a WhatsApp link (https://wa.me/<phone digits>?text=<encoded message>) using the lead's real phone number.
- FAQ accordion (6+ questions), gallery with lightbox, testimonials slider or grid, contact section with map-style card, tel: link, mailto: link, opening hours and address.
- For RTL / Arabic leads: default UI is Arabic-first with dir="rtl" and lang="ar". Include a visible AR/EN language toggle that switches the direction and every visible text block. All Arabic must be correct, natural and fully spelled; never mix Latin letters inside an Arabic word. For LTR leads: single English UI.

CONTENT
- Specific, realistic and local: real-sounding menu items / services / rooms / products with prices in the customer's REAL currency (for example SAR, never a default currency), 6-8 testimonials with local names, 6+ FAQs, team or owner story, offers and opening hours.
- No lorem ipsum, no 'Your text here', no placeholder-looking text, no login credentials, no backend calls, no fake payment processing.
- Include a small 'Demo preview by ASLAM Software Studio' note in the footer or a floating badge.

STRUCTURE
- Build AT LEAST 10 rich sections: sticky nav, hero, trust strip / stats, services or menu or rooms, interactive catalogue with filters and search, offers or packages, gallery, story / about, testimonials, FAQ, contact + WhatsApp, footer.
- Write 850+ lines of polished HTML/CSS/JS. Keep the CSS compact (short selectors, no long comments, no repeated rules) so the whole file fits. You MUST finish the complete document with the working <script> block and closing </body></html> tags; a cut-off page is rejected.

LOCAL ACCURACY
- Use the customer's REAL details from the Requirements and the Lead research section: name, city, country, address, phone, email, currency and local language. Match or beat the structure and quality of the competitor research and add our own polish. Never copy competitor text or images. Never invent a different country, currency or brand.
- Never invent a different country, currency or brand.
${instructions ? "This is a REVISED demo. Keep the full premium quality and apply every requested change from the owner / customer feedback.\n" : ""}Output ONLY raw HTML starting with <!DOCTYPE html>. No explanations, no markdown fences.`;

  const userPrompt =
    `Customer: ${enquiry.name}${enquiry.companyName ? ` (${enquiry.companyName})` : ""}\n` +
    `Project type: ${enquiry.projectType}\n` +
    `Requirements: ${enquiry.requirements}\n` +
    `Requested features: ${features}\n` +
    `Design direction to match the studio's premium quality bar — ${template.label}: ${template.summary}\n` +
    (instructions ? `Changes requested by the owner / customer (apply all of them):\n${instructions}\n` : "") +
    `Build a premium, complete, clickable demo for this ${enquiry.projectType} project.`;

  // 65k output tokens (the Gemini limit): the premium demo prompt asks for 850+
  // lines of HTML/CSS/JS and the CSS alone is large. 16k cut the output off
  // before the <script> block, so the page had no working interactions.
  // Up to 2 attempts: a trimmer "compact mode" retry runs when the first output
  // is incomplete (for example when a fallback provider with a 16k output cap
  // answered instead of Gemini).
  const compactRule =
    "\n\nCOMPACT MODE — the previous attempt was cut off. Keep the complete single-file demo under 700 lines: compact CSS (short selectors, no comments, no repeated rules), concise text, and a short but complete <script> block. You MUST include @keyframes animations and IntersectionObserver scroll reveal, all working functions listed above, and close with </body></html>.";
  let html: string | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const result = await generateText({
      systemPrompt: attempt === 0 ? systemPrompt : systemPrompt + compactRule,
      userPrompt,
      temperature: 0.5,
      maxOutputTokens: 65536,
      purpose: "demo"
    });
    if (!result) {
      if (attempt === 0) continue;
      break;
    }
    const candidate = extractHtml(result.text);
    if (!candidate) {
      if (attempt === 0) continue;
      break;
    }
    html = candidate;
    const complete = /<\/html>/i.test(candidate) && /IntersectionObserver/.test(candidate);
    if (complete) break;
    console.log(
      `[demo] demo output incomplete on attempt ${attempt + 1} (provider=${result.provider}, ${candidate.length} chars); ` +
      `${attempt === 0 ? "retrying in compact mode" : "giving up"}`
    );
  }
  return html;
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
function externalStylesheet(html: string): boolean {
  // <link rel="preconnect"> / canonical tags are harmless (CSP blocks them);
  // only a remote stylesheet or font file makes the page depend on the network.
  const links = html.match(/<link\b[^>]*>/gi) || [];
  return links.some((tag) => /href=["']https?:/i.test(tag) && /rel=["'](?:stylesheet|preload|prefetch)["']/i.test(tag));
}

// Returns the reason a bespoke AI demo fails the quality gate, or null when it
// passes. The reason is logged so a rejection can be diagnosed quickly.
export function bespokeDemoGateFailure(
  html: string,
  enquiry: Pick<DemoEnquiry, "name" | "companyName">
): string | null {
  if (html.length < 20_000) return `too small (${html.length} chars)`;
  // A page without its closing </html> was cut off (usually the output limit),
  // so its scripts and footer are missing.
  if (!/<\/html>/i.test(html)) return `incomplete html (${html.length} chars, no closing /html)`;
  if (/lorem ipsum/i.test(html)) return "lorem ipsum placeholder text";
  // The demo must be self-contained: external scripts / stylesheets are blocked
  // by the demo page security policy, so reject pages that depend on them.
  if (/<script[^>]+src=["']https?:/i.test(html)) return "external script";
  if (externalStylesheet(html)) return "external stylesheet or font file";
  if (!/<meta[^>]+name=["']viewport["']/i.test(html)) return "missing viewport meta";
  // A demo without motion fails the "first look must impress" bar.
  if (!/@keyframes/i.test(html)) return "missing @keyframes animation";
  if (!/IntersectionObserver/.test(html)) return "missing IntersectionObserver scroll reveal";
  const h2Count = html.match(/<h2[\s>]/gi)?.length ?? 0;
  const sectionCount = html.match(/<section[\s>]/gi)?.length ?? 0;
  if (h2Count < 5 || sectionCount < 3) return `too few sections (h2=${h2Count}, section=${sectionCount})`;
  // The page must name the lead (or its company), not a generic sample brand.
  const lower = html.toLowerCase();
  const names = [enquiry.name, enquiry.companyName || ""].map((v) => v.trim().toLowerCase()).filter((v) => v.length >= 3);
  const nameHit = names.some((name) => {
    if (lower.includes(name)) return true;
    // First brand word (for example "crowne") catches short-name variants.
    const firstWord = name.split(/[^a-z0-9\u0600-\u06ff]+/i).find((w) => w.length >= 4) || "";
    return firstWord.length >= 4 && lower.includes(firstWord);
  });
  if (!nameHit) return "brand name not found";
  return null;
}

export function isBespokeDemoUsable(html: string, enquiry: Pick<DemoEnquiry, "name" | "companyName">): boolean {
  return bespokeDemoGateFailure(html, enquiry) === null;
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
            `${aiHtml ? `output failed quality gate (${aiHtml.length} chars: ${bespokeDemoGateFailure(aiHtml, enquiry)})` : "AI unavailable"}; using premium template`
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
