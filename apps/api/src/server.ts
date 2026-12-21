import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createDatabaseClient, type DatabaseClient } from "@aslam-studio/database";
import { createSessionToken, digestSessionToken, hashPassword, parseCookies, verifyPassword } from "./security.js";
import { validateCustomerEnquiry } from "./customer-enquiries.js";
import { friendlySendError, sendDemoReadyNotification, sendQuotationSentNotification } from "./notifications.js";
import { sendAiAutoReply } from "./ai-reply.js";
import { rebuildDemo, runAutoDemo, upgradeLegacyDemos } from "./demo.js";
import { publishCuratedDemos } from "./curated-demos.js";
import { buildProductZip, runFinalDelivery } from "./delivery.js";
import { startFreelancerDemoSender, startFreelancerSync } from "./freelancer.js";
import { getAiBudgetStatus, setAiBudgetDatabase } from "./ai-budget.js";
import { huntLocalBusinesses, MAP_CATEGORIES } from "./maps-hunt.js";
import { buildChecklistSendTarget, huntPlatformLeads } from "./platform-hunt.js";
import { buildDemoAfterChecklist, notifyOwnerChecklistSubmitted, startAutoLeadHunt } from "./lead-hunt-auto.js";
import { buildChecklistOutreach, checklistSummaryText, ensureChecklistLink, saveChecklistOutreachPlan, submitChecklist, validateChecklistSubmission } from "./client-checklist.js";
import { startDemoFollowUps } from "./follow-up.js";
import { runOwnerActions } from "./owner-actions.js";
import { ensureWhatsAppWabaSubscribed, handleWhatsAppWebhook, verifyWhatsAppSignature, whatsAppVerifyToken } from "./whatsapp-chat.js";
import { getTokenExpiryStatus, startTokenExpiryWatch } from "./token-expiry.js";
import { createRazorpayPaymentLink, handleRazorpayWebhook, isRazorpayConfigured, verifyRazorpayWebhook } from "./payments.js";
import { generateProposal } from "./proposal.js";

const SESSION_COOKIE = "aslam_session";
const WEB_DIR = process.env.WEB_DIR?.trim() || join(dirname(fileURLToPath(import.meta.url)), "../../../web");
const WEB_FILES: Record<string, { file: string; type: string }> = {
  "/": { file: "site/index.html", type: "text/html; charset=utf-8" },
  "/index.html": { file: "index.html", type: "text/html; charset=utf-8" },
  "/privacy": { file: "site/privacy.html", type: "text/html; charset=utf-8" },
  "/privacy-policy": { file: "site/privacy.html", type: "text/html; charset=utf-8" },
  "/data-deletion": { file: "site/data-deletion.html", type: "text/html; charset=utf-8" },
  "/terms": { file: "site/privacy.html", type: "text/html; charset=utf-8" },
  "/admin": { file: "index.html", type: "text/html; charset=utf-8" },
  "/admin/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/admin/index.html": { file: "index.html", type: "text/html; charset=utf-8" },
  "/styles.css": { file: "styles.css", type: "text/css; charset=utf-8" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
  "/config.js": { file: "config.js", type: "text/javascript; charset=utf-8" },
  "/admin/styles.css": { file: "styles.css", type: "text/css; charset=utf-8" },
  "/admin/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
  "/admin/config.js": { file: "config.js", type: "text/javascript; charset=utf-8" }
};
const DEMO_TEMPLATE_IDS = new Set([
  "nova", "spice", "dental", "fitzone", "verma", "myshop", "school", "salon",
  "wanderly", "royal", "alex", "launchpad", "cafe", "urban", "quickfix", "hope"
]);
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 16 * 1024;
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const enquiryAttempts = new Map<string, { count: number; resetAt: number }>();
const checklistAttempts = new Map<string, { count: number; resetAt: number }>();
const CUSTOMER_ENQUIRY_STATUSES = new Set([
  "NEW", "QUALIFYING", "DEMO_IN_PROGRESS", "DEMO_READY", "QUOTED",
  "AWAITING_ADVANCE", "APPROVED", "DECLINED", "CONVERTED", "CLOSED"
]);

type AuthContext = {
  userId: string;
  email: string | null;
  displayName: string;
  roles: string[];
  permissions: string[];
  employee: { id: string; employeeCode: string; kind: string; agentRole: string | null } | null;
};

function send(response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", ...headers });
  response.end(JSON.stringify(body));
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = "";
  for await (const chunk of request) {
    raw += chunk.toString();
    if (Buffer.byteLength(raw) > MAX_BODY_BYTES) throw new Error("Request body too large.");
  }
  if (!raw) return {};
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("JSON object required.");
  return value as Record<string, unknown>;
}

async function readRawBody(request: IncomingMessage, maxBytes: number): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) throw new Error("Request body too large.");
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function clientIp(request: IncomingMessage): string {
  return request.socket.remoteAddress ?? "unknown";
}

function sessionCookieHeader(value: string, maxAgeSeconds: number): string {
  const crossSite = Boolean(process.env.WEB_ORIGIN?.trim());
  return `${SESSION_COOKIE}=${encodeURIComponent(value)}; HttpOnly; SameSite=${crossSite ? "None" : "Strict"}${crossSite ? "; Secure" : ""}; Path=/; Max-Age=${maxAgeSeconds}`;
}

function allowCustomerEnquiry(ip: string): boolean {
  const now = Date.now();
  const current = enquiryAttempts.get(ip);
  if (!current || current.resetAt <= now) {
    enquiryAttempts.set(ip, { count: 1, resetAt: now + 10 * 60_000 });
    return true;
  }
  current.count += 1;
  return current.count <= 5;
}

function allowChecklistSubmit(ip: string): boolean {
  const now = Date.now();
  const current = checklistAttempts.get(ip);
  if (!current || current.resetAt <= now) {
    checklistAttempts.set(ip, { count: 1, resetAt: now + 10 * 60_000 });
    return true;
  }
  current.count += 1;
  return current.count <= 8;
}

function allowLogin(ip: string): boolean {
  const now = Date.now();
  const current = loginAttempts.get(ip);
  if (!current || current.resetAt <= now) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  current.count += 1;
  return current.count <= 10;
}

async function authenticate(database: DatabaseClient, request: IncomingMessage): Promise<AuthContext | null> {
  const token = parseCookies(request.headers.cookie)[SESSION_COOKIE];
  if (!token || token.length > 128) return null;
  const session = await database.authSession.findUnique({
    where: { tokenHash: digestSessionToken(token) },
    include: {
      user: {
        include: {
          roles: {
            include: {
              role: { include: { permissions: { include: { permission: true } } } }
            }
          },
          employeeProfile: true
        }
      }
    }
  });
  if (!session || session.revokedAt || session.expiresAt <= new Date() || session.user.status !== "ACTIVE") return null;
  return {
    userId: session.user.id,
    email: session.user.email,
    displayName: session.user.displayName,
    roles: session.user.roles.map((entry) => entry.role.key),
    permissions: session.user.roles.flatMap((entry) => entry.role.permissions.map((item) => item.permission.key)),
    employee: session.user.employeeProfile ? {
      id: session.user.employeeProfile.id,
      employeeCode: session.user.employeeProfile.employeeCode,
      kind: session.user.employeeProfile.kind,
      agentRole: session.user.employeeProfile.agentRole
    } : null
  };
}

function requirePermission(auth: AuthContext | null, permission: string): boolean {
  return Boolean(auth && auth.permissions.includes(permission));
}


function boundedText(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null;
  const result = value.trim();
  return result.length >= min && result.length <= max ? result : null;
}

function optionalBoundedText(value: unknown, max: number): string | null | undefined {
  if (value === undefined || value === null || value === "") return null;
  return boundedText(value, 1, max) ?? undefined;
}

function stringList(value: unknown, maxItems = 40, maxLength = 500): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maxItems) return null;
  const result: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") return null;
    const item = entry.trim();
    if (!item || item.length > maxLength) return null;
    result.push(item);
  }
  return result;
}

function moneyCents(value: unknown): number | null {
  if (!(typeof value === "number" || typeof value === "string")) return null;
  const raw = String(value).trim();
  if (!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(raw)) return null;
  const [whole = "0", fraction = ""] = raw.split(".");
  const cents = Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
  return Number.isSafeInteger(cents) ? cents : null;
}

function moneyString(cents: number): string {
  return (cents / 100).toFixed(2);
}

function injectDemoApprovalBar(html: string, environmentKey: string): string {
  const bar = `<div id="aslam-feedback-bar" style="position:fixed;left:0;right:0;bottom:0;z-index:2147483647;display:flex;flex-direction:column;gap:10px;padding:14px 16px;background:#0f1b2f;color:#e6edf7;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;border-top:1px solid #2a3d5c;box-shadow:0 -6px 24px rgba(0,0,0,.35)">
  <div style="display:flex;gap:10px;align-items:flex-start;justify-content:center;flex-wrap:wrap">
    <textarea id="aslam-feedback-text" placeholder="Write your feedback..." maxlength="5000" rows="2" style="flex:1 1 280px;max-width:560px;min-height:44px;padding:10px 12px;border-radius:10px;border:1px solid #2a3d5c;background:#0b1220;color:#e6edf7;font:14px system-ui,sans-serif;resize:vertical"></textarea>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button id="aslam-feedback-btn" style="background:transparent;color:#cfe0f7;border:1px solid #2a3d5c;border-radius:10px;padding:10px 16px;cursor:pointer;font-size:14px;font-weight:600">Send feedback</button>
      <button id="aslam-approve-btn" style="background:#4f9cf9;color:#04101f;font-weight:700;border:0;border-radius:10px;padding:10px 18px;cursor:pointer;font-size:14px">Approve &amp; get final product</button>
    </div>
  </div>
  <div id="aslam-feedback-msg" style="text-align:center;font-size:13px;color:#9db0cc"></div>
</div>
<script>(function(){
  var t=document.getElementById('aslam-feedback-text');
  var a=document.getElementById('aslam-approve-btn');
  var f=document.getElementById('aslam-feedback-btn');
  var m=document.getElementById('aslam-feedback-msg');
  if(!a||!f) return;
  function post(payload, done){
    fetch('/public/demos/${environmentKey}/feedback',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)})
      .then(function(r){return r.json();})
      .then(done)
      .catch(function(){ if(m) m.textContent='Network error. Please try again.'; a.disabled=false; f.disabled=false; });
  }
  f.addEventListener('click', function(){
    var v=t?t.value.trim():'';
    if(!v){ if(m) m.textContent='Please write your feedback first.'; return; }
    f.disabled=true; if(m) m.textContent='Sending feedback...';
    post({feedback:v}, function(d){
      if(d && d.status!=='error'){
        if(m) m.textContent='Thank you! Your feedback was sent to our team.';
        f.disabled=false; if(t) t.value='';
      } else {
        if(m) m.textContent='Something went wrong. Please try again.';
        f.disabled=false;
      }
    });
  });
  a.addEventListener('click', function(){
    a.disabled=true; f.disabled=true; if(m) m.textContent='Approving...';
    var v=t?t.value.trim():'';
    post({approve:true, feedback:v||undefined}, function(d){
      if(d && (d.status==='approved'||d.status==='already_approved')){
        if(m) m.textContent='Approved! The final product is on its way to your email and WhatsApp.';
        a.textContent='Approved';
      } else {
        if(m) m.textContent='Something went wrong. Please try again.';
        a.disabled=false; f.disabled=false;
      }
    });
  });
})();</script>`;
  const lower = html.toLowerCase();
  const idx = lower.lastIndexOf("</body>");
  if (idx === -1) return html + bar;
  return html.slice(0, idx) + bar + html.slice(idx);
}

export function createApiServer(database: DatabaseClient) {
  return createServer(async (request, response) => {
    const requestId = randomUUID();
    response.setHeader("x-request-id", requestId);
    const url = new URL(request.url ?? "/", "http://localhost");
    try {
      const allowedOrigin = process.env.WEB_ORIGIN?.trim();
      const requestOrigin = request.headers.origin;
      if (allowedOrigin && requestOrigin && requestOrigin === allowedOrigin) {
        response.setHeader("access-control-allow-origin", requestOrigin);
        response.setHeader("vary", "Origin");
        response.setHeader("access-control-allow-credentials", "true");
        response.setHeader("access-control-allow-headers", "content-type");
        response.setHeader("access-control-allow-methods", "GET, POST, PATCH, OPTIONS");
      }
      if (request.method === "OPTIONS") {
        response.writeHead(204);
        response.end();
        return;
      }

      if (request.method === "GET" && url.pathname === "/health") {
        await database.$queryRaw`SELECT 1`;
        send(response, 200, { status: "ok", service: "aslam-api", requestId });
        return;
      }

      const webFile = WEB_FILES[url.pathname];
      if (request.method === "GET" && webFile) {
        try {
          const body = await readFile(join(WEB_DIR, webFile.file));
          response.writeHead(200, {
            "content-type": webFile.type,
            "cache-control": "no-cache",
            "x-content-type-options": "nosniff",
            "referrer-policy": "no-referrer"
          });
          response.end(body);
        } catch {
          send(response, 404, { error: "Dashboard file not found." });
        }
        return;
      }

      // Public: client checklist page opened from the link sent to a lead.
      const checklistPageMatch = url.pathname.match(/^\/checklist\/([A-Za-z0-9_-]{16,80})$/);
      if (request.method === "GET" && checklistPageMatch) {
        try {
          const body = await readFile(join(WEB_DIR, "site", "checklist.html"));
          response.writeHead(200, {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
            "referrer-policy": "no-referrer",
            "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'"
          });
          response.end(body);
        } catch {
          send(response, 404, { error: "Checklist page not found." });
        }
        return;
      }

      // Public: checklist info + submission (one link per lead, one submit).
      const publicChecklistMatch = url.pathname.match(/^\/public\/checklists\/([A-Za-z0-9_-]{16,80})$/);
      if (publicChecklistMatch) {
        const token = publicChecklistMatch[1]!;
        const checklist = await database.clientChecklist.findUnique({
          where: { token },
          select: {
            id: true, status: true, submittedAt: true, businessName: true,
            enquiry: { select: { name: true, companyName: true, projectType: true } }
          }
        });
        if (!checklist) {
          send(response, 404, { error: "This checklist link is not valid." });
          return;
        }
        if (request.method === "GET") {
          send(response, 200, {
            checklist: {
              status: checklist.status,
              submittedAt: checklist.submittedAt,
              businessName: checklist.businessName,
              business: checklist.enquiry.companyName || checklist.enquiry.name,
              projectType: checklist.enquiry.projectType
            }
          });
          return;
        }
        if (request.method === "POST") {
          if (checklist.status === "SUBMITTED") {
            send(response, 200, { status: "already_submitted" });
            return;
          }
          if (checklist.status === "ARCHIVED") {
            send(response, 410, { error: "This checklist link is closed. Contact ASLAM Software Studio for a new link." });
            return;
          }
          if (!allowChecklistSubmit(clientIp(request))) {
            send(response, 429, { error: "Too many attempts. Please try again in a few minutes." });
            return;
          }
          let raw: string;
          try {
            raw = await readRawBody(request, 10 * 1024 * 1024);
          } catch {
            send(response, 413, { error: "Uploads are too large. Use up to 6 files, 1.5 MB each." });
            return;
          }
          let body: Record<string, unknown>;
          try {
            const parsed: unknown = JSON.parse(raw || "{}");
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("JSON object required.");
            body = parsed as Record<string, unknown>;
          } catch {
            send(response, 400, { error: "Invalid request body." });
            return;
          }
          // Honeypot: pretend success without saving bot submissions.
          if (typeof body.website === "string" && body.website.trim().length > 0) {
            send(response, 200, { status: "received" });
            return;
          }
          const validation = validateChecklistSubmission(body);
          if (!validation.ok) {
            send(response, 400, { error: validation.error });
            return;
          }
          const submitted = await submitChecklist(database, checklist.id, validation.value);
          send(response, 200, { status: "received" });
          // Email the owner as soon as the client fills the checklist.
          void notifyOwnerChecklistSubmitted(database, submitted.enquiryId).catch((error) => {
            console.error("[checklist] owner alert failed:", error instanceof Error ? error.message : error);
          });
          // Checklist filled = real interest: build the demo in the background.
          // For Freelancer leads the demo is sent to the client automatically.
          void buildDemoAfterChecklist(database, submitted.enquiryId).catch((error) => {
            console.error("[checklist] background demo build failed:", error instanceof Error ? error.message : error);
          });
          return;
        }
        send(response, 405, { error: "Method not allowed." });
        return;
      }

      // Real screenshots of the demo pages, shown as gallery thumbnails on the public site.
      const demoThumbMatch = url.pathname.match(/^\/thumbs\/([a-z0-9-]+)\.jpg$/);
      if (request.method === "GET" && demoThumbMatch) {
        const templateId = demoThumbMatch[1]!;
        if (!DEMO_TEMPLATE_IDS.has(templateId)) {
          send(response, 404, { error: "Thumbnail not found." });
          return;
        }
        try {
          const body = await readFile(join(WEB_DIR, "site", "thumbs", `${templateId}.jpg`));
          response.writeHead(200, {
            "content-type": "image/jpeg",
            "cache-control": "public, max-age=86400",
            "x-content-type-options": "nosniff"
          });
          response.end(body);
        } catch {
          send(response, 404, { error: "Thumbnail not found." });
        }
        return;
      }

      // Images for bespoke (curated) demos, stored under apps/web/site/custom/<folder>/.
      const demoAssetMatch = url.pathname.match(/^\/demo-assets\/([a-z0-9-]+)\/([a-z0-9-]+\.(?:jpg|jpeg|png|webp))$/);
      if (request.method === "GET" && demoAssetMatch) {
        const folder = demoAssetMatch[1]!;
        const file = demoAssetMatch[2]!;
        try {
          const body = await readFile(join(WEB_DIR, "site", "custom", folder, file));
          const type = file.endsWith(".png") ? "image/png" : file.endsWith(".webp") ? "image/webp" : "image/jpeg";
          response.writeHead(200, {
            "content-type": type,
            "cache-control": "public, max-age=86400",
            "x-content-type-options": "nosniff"
          });
          response.end(body);
        } catch {
          send(response, 404, { error: "Asset not found." });
        }
        return;
      }

      // Full-size starter demo pages (one per template, opened in a new tab from the gallery preview).
      const demoPageMatch = url.pathname.match(/^\/demos\/([a-z0-9-]+)\/?$/);
      if (request.method === "GET" && demoPageMatch) {
        const templateId = demoPageMatch[1]!;
        if (!DEMO_TEMPLATE_IDS.has(templateId)) {
          send(response, 404, { error: "Demo page not found." });
          return;
        }
        try {
          const body = await readFile(join(WEB_DIR, "site", "demos", `${templateId}.html`));
          response.writeHead(200, {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-cache",
            "x-content-type-options": "nosniff",
            "referrer-policy": "no-referrer"
          });
          response.end(body);
        } catch {
          send(response, 404, { error: "Demo page not found." });
        }
        return;
      }

      if (request.method === "POST" && url.pathname === "/auth/login") {
        if (!allowLogin(clientIp(request))) {
          send(response, 429, { error: "Too many login attempts." });
          return;
        }
        const body = await readJson(request);
        const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
        const password = typeof body.password === "string" ? body.password : "";
        if (!email || !password || email.length > 254 || password.length > 256) {
          send(response, 400, { error: "Valid email and password are required." });
          return;
        }
        const user = await database.user.findUnique({ where: { email } });
        const valid = Boolean(user?.passwordHash && user.status === "ACTIVE" && await verifyPassword(password, user.passwordHash));
        if (!valid || !user) {
          send(response, 401, { error: "Invalid email or password." });
          return;
        }
        const token = createSessionToken();
        const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
        await database.authSession.create({ data: { tokenHash: digestSessionToken(token), userId: user.id, expiresAt } });
        await database.auditEvent.create({ data: { actorType: "USER", actorUserId: user.id, action: "auth.login", entityType: "user", entityId: user.id, requestId } });
        send(response, 200, { user: { id: user.id, email: user.email, displayName: user.displayName }, expiresAt: expiresAt.toISOString() }, {
          "set-cookie": sessionCookieHeader(token, 28800)
        });
        return;
      }

      if (request.method === "POST" && url.pathname === "/auth/logout") {
        const token = parseCookies(request.headers.cookie)[SESSION_COOKIE];
        if (token) {
          const session = await database.authSession.findUnique({ where: { tokenHash: digestSessionToken(token) } });
          if (session && !session.revokedAt) {
            await database.authSession.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
            await database.auditEvent.create({ data: { actorType: "USER", actorUserId: session.userId, action: "auth.logout", entityType: "user", entityId: session.userId, requestId } });
          }
        }
        send(response, 200, { status: "logged_out" }, { "set-cookie": sessionCookieHeader("", 0) });
        return;
      }

      if (request.method === "GET" && url.pathname === "/payment-success") {
        response.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          "referrer-policy": "no-referrer",
          "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
        });
        response.end("<!DOCTYPE html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width, initial-scale=1'><title>Payment successful</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,Segoe UI,sans-serif;background:#060913;color:#eef2ff;padding:24px;text-align:center}.card{max-width:460px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.12);border-radius:24px;padding:38px 28px}.tick{width:66px;height:66px;border-radius:50%;margin:0 auto 18px;display:grid;place-items:center;background:linear-gradient(135deg,#22c55e,#16a34a);font-size:30px}h1{font-size:26px;margin:0 0 10px}p{color:#9aa4c7;line-height:1.55;margin:0 0 8px}a{display:inline-block;margin-top:18px;color:#22d3ee;text-decoration:none;font-weight:700}</style></head><body><div class='card'><div class='tick'>✓</div><h1>Payment received. Thank you!</h1><p>We got your payment. Your final product delivery is being prepared and will reach you on email and WhatsApp shortly.</p><a href='/'>Back to website</a></div></body></html>");
        return;
      }

      // Public: WhatsApp webhook verification (Meta dashboard -> WhatsApp -> Configuration).
      if (request.method === "GET" && url.pathname === "/public/whatsapp/webhook") {
        const mode = url.searchParams.get("hub.mode");
        const token = url.searchParams.get("hub.verify_token");
        const challenge = url.searchParams.get("hub.challenge") || "";
        if (mode === "subscribe" && token && token === whatsAppVerifyToken()) {
          response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
          response.end(challenge);
        } else {
          send(response, 403, { error: "Invalid verify token." });
        }
        return;
      }

      // Public: incoming WhatsApp customer messages -> AI chat reply.
      if (request.method === "POST" && url.pathname === "/public/whatsapp/webhook") {
        const rawBody = await readRawBody(request, 512 * 1024);
        const sigHeader = request.headers["x-hub-signature-256"];
        if (!verifyWhatsAppSignature(rawBody, typeof sigHeader === "string" ? sigHeader : undefined)) {
          send(response, 401, { error: "Invalid signature." });
          return;
        }
        let payload: unknown;
        try {
          payload = JSON.parse(rawBody);
        } catch {
          send(response, 400, { error: "Invalid JSON." });
          return;
        }
        // Acknowledge fast (Meta retries slow webhooks); reply runs in background.
        send(response, 200, { status: "ok" });
        void handleWhatsAppWebhook(database, payload).catch((error) => {
          console.error("[wa-chat] webhook failed:", error instanceof Error ? error.message : error);
        });
        return;
      }

      // Public: Razorpay webhook. Checks the signature, marks the payment PAID, then delivers the final product.
      if (request.method === "POST" && url.pathname === "/public/payments/razorpay/webhook") {
        const rawBody = await readRawBody(request, 512 * 1024);
        if (!process.env.RAZORPAY_WEBHOOK_SECRET?.trim()) {
          send(response, 503, { error: "Razorpay webhook secret is not configured." });
          return;
        }
        const signatureHeader = request.headers["x-razorpay-signature"];
        const signature = typeof signatureHeader === "string" ? signatureHeader : undefined;
        if (!verifyRazorpayWebhook(rawBody, signature)) {
          send(response, 400, { error: "Invalid webhook signature." });
          return;
        }
        let payload: Record<string, unknown>;
        try {
          payload = JSON.parse(rawBody) as Record<string, unknown>;
        } catch {
          send(response, 400, { error: "Invalid JSON." });
          return;
        }
        const result = await handleRazorpayWebhook(database, payload);
        send(response, 200, { status: "ok", handled: result.handled });
        return;
      }

      if (request.method === "POST" && url.pathname === "/public/customer-enquiries") {
        const ip = clientIp(request);
        if (!allowCustomerEnquiry(ip)) {
          send(response, 429, { error: "Too many enquiries. Please try again later." });
          return;
        }
        const body = await readJson(request);
        // Honeypot: return the same generic acknowledgement without persisting bot submissions.
        if (typeof body.website === "string" && body.website.trim().length > 0) {
          send(response, 202, { status: "received" });
          return;
        }
        const validation = validateCustomerEnquiry(body);
        if (!validation.ok) {
          send(response, 400, { error: validation.error });
          return;
        }
        const enquiry = await database.$transaction(async (tx) => {
          const created = await tx.customerEnquiry.create({
            data: {
              ...validation.value,
              requestedFeatures: validation.value.requestedFeatures,
              source: "WEBSITE"
            },
            select: { id: true, status: true, createdAt: true }
          });
          await tx.auditEvent.create({
            data: {
              actorType: "SYSTEM",
              action: "customer_enquiry.created",
              entityType: "customer_enquiry",
              entityId: created.id,
              requestId
            }
          });
          await tx.outboxEvent.create({
            data: {
              eventKey: randomUUID(),
              eventType: "customer.enquiry.received",
              aggregateType: "customer_enquiry",
              aggregateId: created.id,
              payload: { enquiryId: created.id }
            }
          });
          return created;
        });
        send(response, 201, { enquiry: { id: enquiry.id, status: enquiry.status, createdAt: enquiry.createdAt } });
        // AI auto-reply on new website enquiry (background; never blocks response).
        void (async () => {
          try {
            const full = await database.customerEnquiry.findUnique({
              where: { id: enquiry.id },
              select: {
                id: true, name: true, companyName: true, contactEmail: true,
                contactPhone: true, projectType: true, requirements: true,
                requestedFeatures: true
              }
            });
            if (full) {
              const demoEnquiry = {
                id: full.id,
                name: full.name,
                companyName: full.companyName,
                contactEmail: full.contactEmail,
                contactPhone: full.contactPhone,
                projectType: full.projectType,
                requirements: full.requirements,
                requestedFeatures: Array.isArray(full.requestedFeatures) ? (full.requestedFeatures as string[]) : []
              };
              await sendAiAutoReply(demoEnquiry);
              await runAutoDemo(database, demoEnquiry);
            }
          } catch (error) {
            console.error("[ai-reply] failed:", error instanceof Error ? error.message : error);
          }
        })();
        return;
      }

      // Public live demo preview: single-file HTML stored on the demo workspace.
      const demoPreviewMatch = url.pathname.match(/^\/demo\/([A-Za-z0-9_-]{10,80})$/);
      if (request.method === "GET" && demoPreviewMatch) {
        const environmentKey = demoPreviewMatch[1]!;
        const demo = await database.demoWorkspace.findUnique({
          where: { environmentKey },
          select: { status: true, expiresAt: true, demoHtml: true, deliveredAt: true }
        });
        const htmlPage = (status: number, body: string) => {
          response.writeHead(status, {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
            "referrer-policy": "no-referrer"
          });
          response.end(body);
        };
        if (!demo || !demo.demoHtml) {
          htmlPage(404, "<!DOCTYPE html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width, initial-scale=1'><title>Demo not found</title></head><body style='font-family:system-ui,sans-serif;padding:40px;background:#0b1220;color:#e6edf7'><h1>Demo not found</h1><p>This demo link is not valid or has been removed.</p></body></html>");
          return;
        }
        const unavailable = demo.expiresAt <= new Date() || ["EXPIRED", "ARCHIVED", "FAILED"].includes(demo.status);
        if (unavailable && !demo.deliveredAt) {
          htmlPage(410, "<!DOCTYPE html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width, initial-scale=1'><title>Demo expired</title></head><body style='font-family:system-ui,sans-serif;padding:40px;background:#0b1220;color:#e6edf7'><h1>Demo expired</h1><p>This demo link has expired. Contact ASLAM Software Studio for a fresh demo.</p></body></html>");
          return;
        }
        const approved = demo.status === "APPROVED" || Boolean(demo.deliveredAt);
        response.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          "referrer-policy": "no-referrer",
          "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: https:; font-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'"
        });
        response.end(approved ? demo.demoHtml : injectDemoApprovalBar(demo.demoHtml, environmentKey));
        return;
      }

      // Public: customer approves the demo -> triggers automatic final product delivery.
      const demoApproveMatch = url.pathname.match(/^\/public\/demos\/([A-Za-z0-9_-]{10,80})\/approve$/);
      if (request.method === "POST" && demoApproveMatch) {
        const environmentKey = demoApproveMatch[1]!;
        const demo = await database.demoWorkspace.findUnique({
          where: { environmentKey },
          select: { id: true, enquiryId: true, status: true, expiresAt: true, deliveredAt: true }
        });
        if (!demo) {
          send(response, 404, { error: "Demo not found." });
          return;
        }
        if (demo.expiresAt <= new Date() || ["EXPIRED", "ARCHIVED", "FAILED"].includes(demo.status)) {
          send(response, 410, { error: "Demo has expired." });
          return;
        }
        if (demo.status === "APPROVED" || demo.deliveredAt) {
          send(response, 200, { status: "already_approved" });
          return;
        }
        await database.$transaction(async (tx) => {
          await tx.demoWorkspace.update({
            where: { id: demo.id },
            data: { status: "APPROVED", approvedAt: new Date() }
          });
          await tx.auditEvent.create({
            data: {
              actorType: "SYSTEM",
              action: "demo_workspace.customer_approved",
              entityType: "demo_workspace",
              entityId: demo.id,
              metadata: { enquiryId: demo.enquiryId, via: "public_demo_link" }
            }
          });
          await tx.outboxEvent.create({
            data: {
              eventKey: randomUUID(),
              eventType: "customer.demo.approved",
              aggregateType: "customer_enquiry",
              aggregateId: demo.enquiryId,
              payload: { enquiryId: demo.enquiryId, demoId: demo.id }
            }
          });
        });
        send(response, 200, { status: "approved" });
        void (async () => {
          try {
            await runFinalDelivery(database, demo.enquiryId);
          } catch (error) {
            console.error("[delivery] demo approve failed:", error instanceof Error ? error.message : error);
          }
        })();
        return;
      }

      // Public: delivered final product page (with a ZIP download bar).
      const productMatch = url.pathname.match(/^\/product\/([A-Za-z0-9_-]{10,80})$/);
      if (request.method === "GET" && productMatch) {
        const environmentKey = productMatch[1]!;
        const product = await database.demoWorkspace.findUnique({
          where: { environmentKey },
          select: { finalHtml: true }
        });
        if (!product || !product.finalHtml) {
          response.writeHead(404, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
          response.end("<!DOCTYPE html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width, initial-scale=1'><title>Product not ready</title></head><body style='font-family:system-ui,sans-serif;padding:40px;background:#0b1220;color:#e6edf7'><h1>Product not ready</h1><p>This product link is not valid or the product is still being prepared.</p></body></html>");
          return;
        }
        const downloadBar = `<div style="position:fixed;right:14px;bottom:14px;z-index:2147483647"><a href="/product/${environmentKey}/download" style="display:inline-block;background:#4f9cf9;color:#04101f;font:700 13px system-ui,sans-serif;padding:10px 14px;border-radius:999px;text-decoration:none;box-shadow:0 8px 24px rgba(0,0,0,.35)">Download project ZIP</a></div>`;
        const lower = product.finalHtml.toLowerCase();
        const bodyIdx = lower.lastIndexOf("</body>");
        const withBar = bodyIdx === -1 ? product.finalHtml + downloadBar : product.finalHtml.slice(0, bodyIdx) + downloadBar + product.finalHtml.slice(bodyIdx);
        response.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          "referrer-policy": "no-referrer",
          "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: https:; font-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'"
        });
        response.end(withBar);
        return;
      }

      // Public: ZIP download of the final product with README, requirements and details files.
      const productDownloadMatch = url.pathname.match(/^\/product\/([A-Za-z0-9_-]{10,80})\/download$/);
      if (request.method === "GET" && productDownloadMatch) {
        const environmentKey = productDownloadMatch[1]!;
        const product = await database.demoWorkspace.findUnique({
          where: { environmentKey },
          select: {
            finalHtml: true, deliveredAt: true,
            enquiry: {
              select: {
                name: true, companyName: true, contactEmail: true, contactPhone: true,
                projectType: true, requirements: true, requestedFeatures: true, source: true
              }
            }
          }
        });
        if (!product || !product.finalHtml) {
          send(response, 404, { error: "Product not ready." });
          return;
        }
        const features = Array.isArray(product.enquiry.requestedFeatures)
          ? (product.enquiry.requestedFeatures as unknown[]).filter((f): f is string => typeof f === "string")
          : [];
        const { buffer, filename } = buildProductZip({
          name: product.enquiry.name,
          companyName: product.enquiry.companyName,
          contactEmail: product.enquiry.contactEmail,
          contactPhone: product.enquiry.contactPhone,
          projectType: product.enquiry.projectType,
          requirements: product.enquiry.requirements,
          requestedFeatures: features,
          source: product.enquiry.source,
          productHtml: product.finalHtml,
          deliveredAt: product.deliveredAt
        });
        response.writeHead(200, {
          "content-type": "application/zip",
          "content-length": String(buffer.length),
          "content-disposition": `attachment; filename="${filename}"`,
          "cache-control": "no-store",
          "x-content-type-options": "nosniff"
        });
        response.end(buffer);
        return;
      }

      // Public: customer feedback on a demo, optionally approving it in the same request.
      const demoFeedbackMatch = url.pathname.match(/^\/public\/demos\/([A-Za-z0-9_-]{10,80})\/feedback$/);
      if (request.method === "POST" && demoFeedbackMatch) {
        const environmentKey = demoFeedbackMatch[1]!;
        const body = await readJson(request);
        const feedbackRaw = typeof body.feedback === "string" ? body.feedback.trim() : "";
        const approve = body.approve === true;
        if (!feedbackRaw && !approve) {
          send(response, 400, { error: "Write your feedback or approve the demo." });
          return;
        }
        if (feedbackRaw.length > 5000) {
          send(response, 400, { error: "Feedback must be 5000 characters or fewer." });
          return;
        }
        const demo = await database.demoWorkspace.findUnique({
          where: { environmentKey },
          select: { id: true, enquiryId: true, status: true, expiresAt: true, deliveredAt: true, feedbackEntries: true }
        });
        if (!demo) {
          send(response, 404, { error: "Demo not found." });
          return;
        }
        if (demo.expiresAt <= new Date() || ["EXPIRED", "ARCHIVED", "FAILED"].includes(demo.status)) {
          send(response, 410, { error: "Demo has expired." });
          return;
        }
        const alreadyApproved = demo.status === "APPROVED" || Boolean(demo.deliveredAt);
        if (alreadyApproved && approve && !feedbackRaw) {
          send(response, 200, { status: "already_approved", approved: true });
          return;
        }
        const entries = Array.isArray(demo.feedbackEntries) ? (demo.feedbackEntries as Array<Record<string, unknown>>) : [];
        entries.push({
          body: feedbackRaw || "Customer approved the demo.",
          source: "CUSTOMER",
          approved: approve,
          createdAt: new Date().toISOString()
        });
        const shouldApprove = approve && !alreadyApproved;
        await database.$transaction(async (tx) => {
          await tx.demoWorkspace.update({
            where: { id: demo.id },
            data: {
              feedbackEntries: entries as never,
              ...(shouldApprove ? { status: "APPROVED", approvedAt: new Date() } : {})
            }
          });
          await tx.auditEvent.create({
            data: {
              actorType: "SYSTEM",
              action: approve ? "demo_workspace.customer_feedback_approved" : "demo_workspace.customer_feedback",
              entityType: "demo_workspace",
              entityId: demo.id,
              metadata: { enquiryId: demo.enquiryId, approved: approve, feedback: feedbackRaw.slice(0, 500) }
            }
          });
          await tx.outboxEvent.create({
            data: {
              eventKey: randomUUID(),
              eventType: "customer.demo.feedback_added",
              aggregateType: "customer_enquiry",
              aggregateId: demo.enquiryId,
              payload: { enquiryId: demo.enquiryId, demoId: demo.id, approved: approve }
            }
          });
        });
        if (shouldApprove) {
          send(response, 200, { status: "approved", approved: true });
          void (async () => {
            try {
              await runFinalDelivery(database, demo.enquiryId);
            } catch (error) {
              console.error("[delivery] demo approve failed:", error instanceof Error ? error.message : error);
            }
          })();
        } else if (approve && alreadyApproved) {
          send(response, 200, { status: "already_approved", approved: true });
        } else {
          send(response, 200, { status: "feedback_recorded", approved: false });
        }
        return;
      }

      const auth = await authenticate(database, request);
      if (!auth) {
        send(response, 401, { error: "Authentication required." });
        return;
      }

      if (request.method === "GET" && url.pathname === "/auth/me") {
        send(response, 200, { user: { ...auth, features: { razorpay: isRazorpayConfigured() } } });
        return;
      }

      if (request.method === "GET" && url.pathname === "/admin/token-expiry") {
        if (!["customer-enquiry:read", "identity:read"].some((permission) => requirePermission(auth, permission))) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        const tokens = await getTokenExpiryStatus(database);
        send(response, 200, { warnDays: 4, tokens });
        return;
      }

      if (request.method === "GET" && url.pathname === "/admin/customer-enquiries") {
        if (!requirePermission(auth, "customer-enquiry:read")) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        const status = url.searchParams.get("status");
        if (status && !CUSTOMER_ENQUIRY_STATUSES.has(status)) {
          send(response, 400, { error: "Invalid customer enquiry status." });
          return;
        }
        const limit = Number(url.searchParams.get("limit") ?? "50");
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
          send(response, 400, { error: "Limit must be an integer between 1 and 100." });
          return;
        }
        const enquiries = await database.customerEnquiry.findMany({
          ...(status ? { where: { status: status as never } } : {}),
          orderBy: { createdAt: "desc" },
          take: limit,
          select: {
            id: true, name: true, contactEmail: true, contactPhone: true,
            companyName: true, projectType: true, requirements: true,
            requestedFeatures: true, status: true, source: true, createdAt: true, updatedAt: true,
            _count: { select: { messages: true } },
            messages: {
              where: { visibility: "INTERNAL" },
              orderBy: { createdAt: "desc" },
              take: 20,
              select: { id: true, body: true, createdAt: true, author: { select: { displayName: true } } }
            },
            demoWorkspaces: {
              orderBy: { revision: "desc" },
              take: 1,
              select: { id: true, status: true, revision: true, previewUrl: true, environmentKey: true, feedbackEntries: true, deliveredAt: true, createdAt: true }
            },
            payments: {
              orderBy: { createdAt: "desc" },
              take: 5,
              select: { id: true, amount: true, currency: true, kind: true, description: true, status: true, paymentLinkUrl: true, paidAt: true, createdAt: true }
            },
            checklist: { select: { token: true, status: true, submittedAt: true } }
          }
        });
        send(response, 200, { enquiries });
        return;
      }

      if (request.method === "POST" && url.pathname === "/admin/customer-enquiries") {
        if (!requirePermission(auth, "customer-enquiry:manage")) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        const body = await readJson(request);
        const validation = validateCustomerEnquiry(body);
        if (!validation.ok) {
          send(response, 400, { error: validation.error });
          return;
        }
        const created = await database.$transaction(async (tx) => {
          const record = await tx.customerEnquiry.create({
            data: { ...validation.value, source: "ADMIN" },
            select: { id: true, status: true, createdAt: true }
          });
          await tx.auditEvent.create({
            data: {
              actorType: "USER", actorUserId: auth.userId,
              action: "customer_enquiry.created",
              entityType: "customer_enquiry", entityId: record.id, requestId,
              metadata: { name: validation.value.name }
            }
          });
          await tx.outboxEvent.create({
            data: {
              eventKey: randomUUID(), eventType: "customer.enquiry.received",
              aggregateType: "customer_enquiry", aggregateId: record.id,
              payload: { enquiryId: record.id }
            }
          });
          return record;
        });
        send(response, 201, { enquiry: created });
        // Admin-created enquiries get the same automatic flow as website enquiries:
        // AI auto-reply (when contact details exist) + auto demo generation.
        void (async () => {
          try {
            const demoEnquiry = {
              id: created.id,
              name: validation.value.name,
              companyName: validation.value.companyName,
              contactEmail: validation.value.contactEmail,
              contactPhone: validation.value.contactPhone,
              projectType: validation.value.projectType,
              requirements: validation.value.requirements,
              requestedFeatures: validation.value.requestedFeatures
            };
            await sendAiAutoReply(demoEnquiry);
            await runAutoDemo(database, demoEnquiry);
          } catch (error) {
            console.error("[demo] admin enquiry auto flow failed:", error instanceof Error ? error.message : error);
          }
        })();
        return;
      }

      if (request.method === "GET" && url.pathname === "/admin/quotations") {
        if (!requirePermission(auth, "quotation:read")) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        const limit = Number(url.searchParams.get("limit") ?? "100");
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
          send(response, 400, { error: "Limit must be an integer between 1 and 100." });
          return;
        }
        const quotations = await database.quotation.findMany({
          orderBy: { createdAt: "desc" },
          take: limit,
          select: {
            id: true, enquiryId: true, revision: true, status: true, title: true,
            currency: true, totalAmount: true, validUntil: true, createdAt: true, updatedAt: true,
            enquiry: { select: { id: true, name: true, companyName: true } }
          }
        });
        send(response, 200, {
          quotations: quotations.map((quotation) => ({ ...quotation, totalAmount: Number(quotation.totalAmount) }))
        });
        return;
      }

      if (request.method === "GET" && url.pathname === "/admin/activity") {
        if (!["customer-enquiry:read", "quotation:read", "identity:read"].some((permission) => requirePermission(auth, permission))) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        const limit = Number(url.searchParams.get("limit") ?? "25");
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
          send(response, 400, { error: "Limit must be an integer between 1 and 100." });
          return;
        }
        const events = await database.auditEvent.findMany({
          where: { NOT: { action: "ai.generate" } },
          orderBy: { createdAt: "desc" },
          take: limit,
          select: {
            id: true, action: true, entityType: true, entityId: true, metadata: true, createdAt: true,
            actorUser: { select: { displayName: true } }
          }
        });
        send(response, 200, { events });
        return;
      }

      const enquiryStatusMatch = url.pathname.match(/^\/admin\/customer-enquiries\/([0-9a-f-]{36})\/status$/i);
      if (request.method === "PATCH" && enquiryStatusMatch) {
        if (!requirePermission(auth, "customer-enquiry:manage")) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        const enquiryId = enquiryStatusMatch[1]!;
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(enquiryId)) {
          send(response, 400, { error: "Invalid enquiry ID." });
          return;
        }
        const body = await readJson(request);
        const nextStatus = typeof body.status === "string" ? body.status : "";
        if (!CUSTOMER_ENQUIRY_STATUSES.has(nextStatus)) {
          send(response, 400, { error: "Invalid customer enquiry status." });
          return;
        }
        const current = await database.customerEnquiry.findUnique({
          where: { id: enquiryId },
          select: { id: true, status: true }
        });
        if (!current) {
          send(response, 404, { error: "Customer enquiry not found." });
          return;
        }
        const updated = await database.$transaction(async (tx) => {
          const saved = await tx.customerEnquiry.update({
            where: { id: enquiryId },
            data: { status: nextStatus as never },
            select: { id: true, status: true, updatedAt: true }
          });
          await tx.auditEvent.create({
            data: {
              actorType: "USER", actorUserId: auth.userId,
              action: "customer_enquiry.status_changed",
              entityType: "customer_enquiry", entityId: enquiryId, requestId,
              metadata: { from: current.status, to: nextStatus }
            }
          });
          await tx.outboxEvent.create({
            data: {
              eventKey: randomUUID(), eventType: "customer.enquiry.status_changed",
              aggregateType: "customer_enquiry", aggregateId: enquiryId,
              payload: { enquiryId, from: current.status, to: nextStatus }
            }
          });
          return saved;
        });
        send(response, 200, { enquiry: updated });
        // Admin marks an enquiry APPROVED: if no demo exists yet, generate one;
        // otherwise deliver the final product automatically.
        if (nextStatus === "APPROVED") {
          void (async () => {
            try {
              const existingDemo = await database.demoWorkspace.findFirst({
                where: { enquiryId },
                orderBy: { revision: "desc" },
                select: { id: true }
              });
              if (!existingDemo) {
                const full = await database.customerEnquiry.findUnique({
                  where: { id: enquiryId },
                  select: {
                    id: true, name: true, companyName: true, contactEmail: true,
                    contactPhone: true, projectType: true, requirements: true, requestedFeatures: true
                  }
                });
                if (full) {
                  await runAutoDemo(database, {
                    id: full.id,
                    name: full.name,
                    companyName: full.companyName,
                    contactEmail: full.contactEmail,
                    contactPhone: full.contactPhone,
                    projectType: full.projectType,
                    requirements: full.requirements,
                    requestedFeatures: Array.isArray(full.requestedFeatures) ? (full.requestedFeatures as string[]) : []
                  });
                }
              } else {
                await runFinalDelivery(database, enquiryId);
              }
            } catch (error) {
              console.error("[enquiry] approval automation failed:", error instanceof Error ? error.message : error);
            }
          })();
        }
        return;
      }

      const enquiryMessagesMatch = url.pathname.match(/^\/admin\/customer-enquiries\/([0-9a-f-]{36})\/messages$/i);
      if (enquiryMessagesMatch) {
        const enquiryId = enquiryMessagesMatch[1]!;
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(enquiryId)) {
          send(response, 400, { error: "Invalid enquiry ID." });
          return;
        }
        if (request.method === "GET") {
          if (!requirePermission(auth, "customer-enquiry:read")) {
            send(response, 403, { error: "Insufficient permission." });
            return;
          }
          const enquiry = await database.customerEnquiry.findUnique({ where: { id: enquiryId }, select: { id: true } });
          if (!enquiry) {
            send(response, 404, { error: "Customer enquiry not found." });
            return;
          }
          const messages = await database.customerEnquiryMessage.findMany({
            where: { enquiryId },
            orderBy: { createdAt: "asc" },
            select: {
              id: true, body: true, visibility: true, createdAt: true,
              author: { select: { id: true, displayName: true } }
            }
          });
          send(response, 200, { messages });
          return;
        }
        if (request.method === "POST") {
          if (!requirePermission(auth, "customer-enquiry:manage")) {
            send(response, 403, { error: "Insufficient permission." });
            return;
          }
          const enquiry = await database.customerEnquiry.findUnique({ where: { id: enquiryId }, select: { id: true } });
          if (!enquiry) {
            send(response, 404, { error: "Customer enquiry not found." });
            return;
          }
          const body = await readJson(request);
          const note = typeof body.body === "string" ? body.body.trim() : "";
          if (!note || note.length > 5_000) {
            send(response, 400, { error: "Internal note must contain 1-5000 characters." });
            return;
          }
          const message = await database.$transaction(async (tx) => {
            const created = await tx.customerEnquiryMessage.create({
              data: { enquiryId, authorUserId: auth.userId, body: note, visibility: "INTERNAL" },
              select: {
                id: true, body: true, visibility: true, createdAt: true,
                author: { select: { id: true, displayName: true } }
              }
            });
            await tx.auditEvent.create({
              data: {
                actorType: "USER", actorUserId: auth.userId,
                action: "customer_enquiry.internal_note_added",
                entityType: "customer_enquiry", entityId: enquiryId, requestId
              }
            });
            return created;
          });
          send(response, 201, { message });
          return;
        }
      }


      const requirementRoute = url.pathname.match(/^\/admin\/customer-enquiries\/([0-9a-f-]{36})\/requirements$/i);
      if (requirementRoute && (request.method === "GET" || request.method === "POST")) {
        const enquiryId = requirementRoute[1]!;
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(enquiryId)) {
          send(response, 400, { error: "Invalid enquiry ID." });
          return;
        }
        const permission = request.method === "GET" ? "customer-requirements:read" : "customer-requirements:manage";
        if (!requirePermission(auth, permission)) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        const enquiry = await database.customerEnquiry.findUnique({ where: { id: enquiryId }, select: { id: true } });
        if (!enquiry) {
          send(response, 404, { error: "Customer enquiry not found." });
          return;
        }
        if (request.method === "GET") {
          const revisions = await database.customerRequirement.findMany({
            where: { enquiryId }, orderBy: { revision: "desc" }
          });
          send(response, 200, { requirements: revisions });
          return;
        }
        const body = await readJson(request);
        const projectOverview = boundedText(body.projectOverview, 10, 10_000);
        const businessGoals = stringList(body.businessGoals);
        const functionalRequirements = stringList(body.functionalRequirements);
        const nonFunctionalRequirements = stringList(body.nonFunctionalRequirements);
        const integrations = stringList(body.integrations);
        const acceptanceCriteria = stringList(body.acceptanceCriteria);
        const requestedAiProviders = stringList(body.requestedAiProviders, 20, 120);
        const hostingPreferences = stringList(body.hostingPreferences, 20, 120);
        const constraints = optionalBoundedText(body.constraints, 5_000);
        const assumptions = optionalBoundedText(body.assumptions, 5_000);
        const dataClassification = optionalBoundedText(body.dataClassification, 120);
        if (!projectOverview || !businessGoals || !functionalRequirements || !nonFunctionalRequirements ||
            !integrations || !acceptanceCriteria || !requestedAiProviders || !hostingPreferences ||
            constraints === undefined || assumptions === undefined || dataClassification === undefined) {
          send(response, 400, { error: "Invalid requirements. Provide a 10-10000 character overview and valid bounded lists/text fields." });
          return;
        }
        const created = await database.$transaction(async (tx) => {
          const latest = await tx.customerRequirement.findFirst({
            where: { enquiryId }, orderBy: { revision: "desc" }, select: { revision: true }
          });
          const revision = (latest?.revision ?? 0) + 1;
          await tx.customerRequirement.updateMany({
            where: { enquiryId, status: "CURRENT" }, data: { status: "SUPERSEDED" }
          });
          const record = await tx.customerRequirement.create({
            data: {
              enquiryId, revision, createdByUserId: auth.userId, projectOverview,
              businessGoals, functionalRequirements, nonFunctionalRequirements,
              integrations, constraints, assumptions, acceptanceCriteria,
              requestedAiProviders, hostingPreferences, dataClassification
            }
          });
          await tx.auditEvent.create({
            data: {
              actorType: "USER", actorUserId: auth.userId,
              action: "customer_requirements.revision_created",
              entityType: "customer_requirement", entityId: record.id, requestId,
              metadata: { enquiryId, revision }
            }
          });
          await tx.outboxEvent.create({
            data: {
              eventKey: randomUUID(), eventType: "customer.requirements.revision_created",
              aggregateType: "customer_enquiry", aggregateId: enquiryId,
              payload: { enquiryId, requirementId: record.id, revision }
            }
          });
          return record;
        });
        send(response, 201, { requirement: created });
        return;
      }

      const quotationCollectionRoute = url.pathname.match(/^\/admin\/customer-enquiries\/([0-9a-f-]{36})\/quotations$/i);
      if (quotationCollectionRoute && (request.method === "GET" || request.method === "POST")) {
        const enquiryId = quotationCollectionRoute[1]!;
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(enquiryId)) {
          send(response, 400, { error: "Invalid enquiry ID." });
          return;
        }
        const permission = request.method === "GET" ? "quotation:read" : "quotation:manage";
        if (!requirePermission(auth, permission)) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        const enquiry = await database.customerEnquiry.findUnique({ where: { id: enquiryId }, select: { id: true } });
        if (!enquiry) {
          send(response, 404, { error: "Customer enquiry not found." });
          return;
        }
        if (request.method === "GET") {
          const quotations = await database.quotation.findMany({
            where: { enquiryId }, orderBy: { revision: "desc" },
            include: { items: { orderBy: { position: "asc" } } }
          });
          send(response, 200, { quotations });
          return;
        }
        const body = await readJson(request);
        const title = boundedText(body.title, 3, 160);
        const currency = typeof body.currency === "string" ? body.currency.trim().toUpperCase() : "";
        const scopeSummary = boundedText(body.scopeSummary, 10, 10_000);
        const rawItems = body.items;
        const discountCents = body.discountAmount === undefined ? 0 : moneyCents(body.discountAmount);
        const taxRateBps = body.taxRateBps === undefined ? 0 : typeof body.taxRateBps === "number" ? body.taxRateBps : Number.NaN;
        const deliveryDays = body.deliveryDays === undefined || body.deliveryDays === null ? null : typeof body.deliveryDays === "number" ? body.deliveryDays : Number.NaN;
        const validUntil = body.validUntil === undefined || body.validUntil === null || body.validUntil === ""
          ? null : new Date(String(body.validUntil));
        const assumptions = optionalBoundedText(body.assumptions, 5_000);
        const exclusions = optionalBoundedText(body.exclusions, 5_000);
        const paymentTerms = optionalBoundedText(body.paymentTerms, 5_000);
        if (!title || !/^[A-Z]{3}$/.test(currency) || !scopeSummary ||
            !Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > 50 ||
            discountCents === null || !Number.isInteger(taxRateBps) || taxRateBps < 0 || taxRateBps > 10000 ||
            (deliveryDays !== null && (!Number.isInteger(deliveryDays) || deliveryDays < 1 || deliveryDays > 3650)) ||
            (validUntil && Number.isNaN(validUntil.getTime())) ||
            assumptions === undefined || exclusions === undefined || paymentTerms === undefined) {
          send(response, 400, { error: "Invalid quotation details, currency, dates, tax, discount or line items." });
          return;
        }
        const items: Array<{ description: string; quantity: number; unitPriceCents: number; lineTotalCents: number; position: number }> = [];
        let subtotalCents = 0;
        for (let index = 0; index < rawItems.length; index += 1) {
          const item = rawItems[index] as Record<string, unknown>;
          const description = boundedText(item.description, 2, 500);
          const quantity = item.quantity;
          const unitPriceCents = moneyCents(item.unitPrice);
          if (!description || !Number.isInteger(quantity) || Number(quantity) < 1 || Number(quantity) > 100000 ||
              unitPriceCents === null || unitPriceCents < 0) {
            send(response, 400, { error: "Each line item needs a description, positive quantity and non-negative two-decimal unit price." });
            return;
          }
          const lineTotalCents = Number(quantity) * unitPriceCents;
          if (!Number.isSafeInteger(lineTotalCents) || !Number.isSafeInteger(subtotalCents + lineTotalCents)) {
            send(response, 400, { error: "Quotation amount is too large." });
            return;
          }
          subtotalCents += lineTotalCents;
          items.push({ description, quantity: Number(quantity), unitPriceCents, lineTotalCents, position: index + 1 });
        }
        if (discountCents > subtotalCents) {
          send(response, 400, { error: "Discount cannot exceed subtotal." });
          return;
        }
        const taxableCents = subtotalCents - discountCents;
        const taxCents = Math.round((taxableCents * taxRateBps) / 10000);
        const totalCents = taxableCents + taxCents;
        if (![taxCents, totalCents].every(Number.isSafeInteger)) {
          send(response, 400, { error: "Quotation total is too large." });
          return;
        }
        const created = await database.$transaction(async (tx) => {
          const latest = await tx.quotation.findFirst({
            where: { enquiryId }, orderBy: { revision: "desc" }, select: { revision: true }
          });
          const revision = (latest?.revision ?? 0) + 1;
          const record = await tx.quotation.create({
            data: {
              enquiryId, revision, createdByUserId: auth.userId, title, currency,
              subtotal: moneyString(subtotalCents), discountAmount: moneyString(discountCents),
              taxRateBps, taxAmount: moneyString(taxCents), totalAmount: moneyString(totalCents),
              scopeSummary, assumptions, exclusions, paymentTerms, deliveryDays, validUntil,
              items: { create: items.map((item) => ({
                position: item.position, description: item.description, quantity: item.quantity,
                unitPrice: moneyString(item.unitPriceCents), lineTotal: moneyString(item.lineTotalCents)
              })) }
            },
            include: { items: { orderBy: { position: "asc" } } }
          });
          await tx.auditEvent.create({
            data: {
              actorType: "USER", actorUserId: auth.userId,
              action: "quotation.draft_created", entityType: "quotation",
              entityId: record.id, requestId, metadata: { enquiryId, revision, currency, totalAmount: moneyString(totalCents) }
            }
          });
          await tx.outboxEvent.create({
            data: {
              eventKey: randomUUID(), eventType: "customer.quotation.draft_created",
              aggregateType: "customer_enquiry", aggregateId: enquiryId,
              payload: { enquiryId, quotationId: record.id, revision }
            }
          });
          return record;
        });
        send(response, 201, { quotation: created });
        return;
      }

      const quotationStatusRoute = url.pathname.match(/^\/admin\/quotations\/([0-9a-f-]{36})\/status$/i);
      if (quotationStatusRoute && request.method === "PATCH") {
        const quotationId = quotationStatusRoute[1]!;
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(quotationId)) {
          send(response, 400, { error: "Invalid quotation ID." });
          return;
        }
        const body = await readJson(request);
        const nextStatus = typeof body.status === "string" ? body.status : "";
        const needsApproval = nextStatus === "APPROVED";
        const needsManagement = ["INTERNAL_REVIEW", "SENT", "ACCEPTED", "DECLINED", "EXPIRED"].includes(nextStatus);
        if (needsApproval ? !requirePermission(auth, "quotation:approve") :
            needsManagement ? !requirePermission(auth, "quotation:manage") : true) {
          send(response, 403, { error: "Insufficient permission for this quotation transition." });
          return;
        }
        const current = await database.quotation.findUnique({
          where: { id: quotationId }, select: { id: true, enquiryId: true, revision: true, status: true, validUntil: true }
        });
        if (!current) {
          send(response, 404, { error: "Quotation not found." });
          return;
        }
        const transitions: Record<string, string[]> = {
          DRAFT: ["INTERNAL_REVIEW"],
          INTERNAL_REVIEW: ["DRAFT", "APPROVED"],
          APPROVED: ["SENT"],
          SENT: ["ACCEPTED", "DECLINED", "EXPIRED"]
        };
        if (!transitions[current.status]?.includes(nextStatus) ||
            (nextStatus === "EXPIRED" && current.validUntil && current.validUntil > new Date()) ||
            (nextStatus === "SENT" && current.validUntil && current.validUntil <= new Date())) {
          send(response, 409, { error: "Quotation status transition is not allowed." });
          return;
        }
        const updated = await database.$transaction(async (tx) => {
          const saved = await tx.quotation.update({
            where: { id: quotationId }, data: { status: nextStatus as never },
            include: { items: { orderBy: { position: "asc" } } }
          });
          await tx.auditEvent.create({
            data: {
              actorType: "USER", actorUserId: auth.userId,
              action: "quotation.status_changed", entityType: "quotation",
              entityId: quotationId, requestId,
              metadata: { enquiryId: current.enquiryId, revision: current.revision, from: current.status, to: nextStatus }
            }
          });
          await tx.outboxEvent.create({
            data: {
              eventKey: randomUUID(), eventType: "customer.quotation.status_changed",
              aggregateType: "customer_enquiry", aggregateId: current.enquiryId,
              payload: { enquiryId: current.enquiryId, quotationId, from: current.status, to: nextStatus }
            }
          });
          return saved;
        });
        send(response, 200, { quotation: updated });
        // When a quotation moves to SENT, notify the customer (email + WhatsApp)
        // in the background. Never block or fail the status change on errors.
        if (nextStatus === "SENT") {
          void (async () => {
            try {
              const enquiry = await database.customerEnquiry.findUnique({
                where: { id: current.enquiryId },
                select: { name: true, companyName: true, contactEmail: true, contactPhone: true }
              });
              if (enquiry) {
                await sendQuotationSentNotification({ quotation: updated as never, enquiry });
              }
            } catch (error) {
              console.error("[notify] quotation sent notification failed:", error instanceof Error ? error.message : error);
            }
          })();
        }
        // When the customer accepts the quotation, deliver the final product automatically.
        if (nextStatus === "ACCEPTED") {
          void (async () => {
            try {
              await runFinalDelivery(database, current.enquiryId);
            } catch (error) {
              console.error("[delivery] quotation accepted failed:", error instanceof Error ? error.message : error);
            }
          })();
        }
        return;
      }


      const demoCollectionRoute = url.pathname.match(/^\/admin\/customer-enquiries\/([0-9a-f-]{36})\/demos$/i);
      if (demoCollectionRoute && (request.method === "GET" || request.method === "POST")) {
        const enquiryId = demoCollectionRoute[1]!;
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(enquiryId)) {
          send(response, 400, { error: "Invalid enquiry ID." }); return;
        }
        const permission = request.method === "GET" ? "customer-requirements:read" : "customer-requirements:manage";
        if (!requirePermission(auth, permission)) { send(response, 403, { error: "Insufficient permission." }); return; }
        const enquiry = await database.customerEnquiry.findUnique({ where: { id: enquiryId }, select: { id: true } });
        if (!enquiry) { send(response, 404, { error: "Customer enquiry not found." }); return; }
        if (request.method === "GET") {
          const demos = await database.demoWorkspace.findMany({
            where: { enquiryId }, orderBy: { revision: "desc" },
            select: { id: true, revision: true, status: true, name: true, previewUrl: true, expiresAt: true,
              maxStorageMb: true, maxRuntimeHours: true, integrationManifest: true, dataPolicy: true,
              buildNotes: true, feedbackEntries: true, previousDemoId: true, approvedAt: true, createdAt: true, updatedAt: true }
          });
          send(response, 200, { demos }); return;
        }
        const body = await readJson(request);
        const requirementId = boundedText(body.requirementId, 36, 36);
        const name = boundedText(body.name, 3, 160);
        const buildNotes = optionalBoundedText(body.buildNotes, 5000);
        const manifest = Array.isArray(body.integrations) ? body.integrations : [];
        if (!requirementId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requirementId) || !name ||
            manifest.length > 30 || manifest.some((entry) => !entry || typeof entry !== "object" ||
              typeof (entry as Record<string, unknown>).name !== "string" ||
              !["SANDBOX", "SIMULATED"].includes(String((entry as Record<string, unknown>).mode)))) {
          send(response, 400, { error: "A valid requirement, demo name and sandbox/simulated-only integration manifest are required." }); return;
        }
        const requirement = await database.customerRequirement.findFirst({
          where: { id: requirementId, enquiryId, status: "CURRENT" }, select: { id: true }
        });
        if (!requirement) { send(response, 400, { error: "Demo must reference the current requirements revision." }); return; }
        const latest = await database.demoWorkspace.findFirst({ where: { enquiryId }, orderBy: { revision: "desc" }, select: { revision: true, id: true } });
        const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
        const environmentKey = `demo-${randomUUID()}`;
        const demo = await database.$transaction(async (tx) => {
          const created = await tx.demoWorkspace.create({
            data: { enquiryId, requirementId, createdByUserId: auth.userId, revision: (latest?.revision ?? 0) + 1,
              name, environmentKey, expiresAt, maxStorageMb: 250, maxRuntimeHours: 40,
              integrationManifest: manifest as never,
              dataPolicy: { isolatedWorkspace: true, syntheticDataOnly: true, productionCredentialsAllowed: false,
                outboundProductionIntegrationsAllowed: false, expiryDays: 14 },
              buildNotes: buildNotes ?? null, previousDemoId: latest?.id ?? null },
            select: { id: true, revision: true, status: true, name: true, environmentKey: true, expiresAt: true,
              maxStorageMb: true, maxRuntimeHours: true, integrationManifest: true, dataPolicy: true }
          });
          await tx.auditEvent.create({ data: { actorType: "USER", actorUserId: auth.userId, action: "demo_workspace.created",
            entityType: "demo_workspace", entityId: created.id, requestId,
            metadata: { enquiryId, requirementId, revision: created.revision, expiresAt: expiresAt.toISOString() } } });
          await tx.outboxEvent.create({ data: { eventKey: randomUUID(), eventType: "customer.demo.created",
            aggregateType: "customer_enquiry", aggregateId: enquiryId, payload: { enquiryId, demoId: created.id, revision: created.revision } } });
          return created;
        });
        send(response, 201, { demo }); return;
      }

      const demoRoute = url.pathname.match(/^\/admin\/demos\/([0-9a-f-]{36})$/i);
      if (demoRoute && request.method === "PATCH") {
        const demoId = demoRoute[1]!;
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(demoId)) {
          send(response, 400, { error: "Invalid demo ID." }); return;
        }
        if (!requirePermission(auth, "customer-requirements:manage")) { send(response, 403, { error: "Insufficient permission." }); return; }
        const body = await readJson(request);
        const current = await database.demoWorkspace.findUnique({ where: { id: demoId } });
        if (!current) { send(response, 404, { error: "Demo workspace not found." }); return; }
        if (current.expiresAt <= new Date() && current.status !== "EXPIRED") {
          await database.demoWorkspace.update({ where: { id: demoId }, data: { status: "EXPIRED" } });
          send(response, 409, { error: "Demo workspace has expired." }); return;
        }
        const feedback = typeof body.feedback === "string" ? body.feedback.trim() : "";
        const nextStatus = typeof body.status === "string" ? body.status : "";
        const allowed: Record<string, string[]> = {
          DRAFT: ["BUILDING", "FAILED"], BUILDING: ["READY", "FAILED"],
          READY: ["CUSTOMER_REVIEW", "BUILDING"], CUSTOMER_REVIEW: ["REVISION_REQUESTED", "APPROVED", "BUILDING"],
          REVISION_REQUESTED: ["BUILDING", "ARCHIVED"], FAILED: ["BUILDING", "ARCHIVED"],
          APPROVED: ["ARCHIVED"], EXPIRED: ["ARCHIVED"], ARCHIVED: []
        };
        if (nextStatus && !allowed[current.status]?.includes(nextStatus)) {
          send(response, 409, { error: "Demo status transition is not allowed." }); return;
        }
        if (!nextStatus && (!feedback || feedback.length > 5000)) {
          send(response, 400, { error: "Provide a valid status transition or feedback (1-5000 characters)." }); return;
        }
        const feedbackEntries = Array.isArray(current.feedbackEntries) ? current.feedbackEntries as Array<Record<string, unknown>> : [];
        if (feedback) feedbackEntries.push({ body: feedback, authorUserId: auth.userId, createdAt: new Date().toISOString() });
        const updated = await database.$transaction(async (tx) => {
          const saved = await tx.demoWorkspace.update({ where: { id: demoId }, data: {
            ...(nextStatus ? { status: nextStatus as never } : {}),
            ...(feedback ? { feedbackEntries: feedbackEntries as never } : {}),
            ...(typeof body.previewUrl === "string" && body.previewUrl.startsWith("https://") && body.previewUrl.length <= 2048 && !/\s/.test(body.previewUrl) ? { previewUrl: body.previewUrl } : {}),
            ...(typeof body.buildNotes === "string" && body.buildNotes.length <= 5000 ? { buildNotes: body.buildNotes } : {}),
            ...(nextStatus === "APPROVED" ? { approvedAt: new Date() } : {})
          } });
          await tx.auditEvent.create({ data: { actorType: "USER", actorUserId: auth.userId,
            action: feedback ? "demo_workspace.feedback_added" : "demo_workspace.status_changed",
            entityType: "demo_workspace", entityId: demoId, requestId,
            metadata: { from: current.status, to: nextStatus || current.status, feedbackAdded: Boolean(feedback) } } });
          await tx.outboxEvent.create({ data: { eventKey: randomUUID(), eventType: feedback ? "customer.demo.feedback_added" : "customer.demo.status_changed",
            aggregateType: "customer_enquiry", aggregateId: current.enquiryId,
            payload: { enquiryId: current.enquiryId, demoId, status: nextStatus || current.status } } });
          return saved;
        });
        send(response, 200, { demo: updated });
        if (nextStatus === "APPROVED") {
          void (async () => {
            try {
              await runFinalDelivery(database, current.enquiryId);
            } catch (error) {
              console.error("[delivery] demo approved failed:", error instanceof Error ? error.message : error);
            }
          })();
        }
        return;
      }

      // Admin: create a Razorpay payment link for an enquiry.
      const paymentLinkRoute = url.pathname.match(/^\/admin\/customer-enquiries\/([0-9a-f-]{36})\/payment-link$/i);
      if (paymentLinkRoute && request.method === "POST") {
        if (!requirePermission(auth, "customer-enquiry:manage")) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        if (!isRazorpayConfigured()) {
          send(response, 503, { error: "Razorpay is not configured. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in Railway variables." });
          return;
        }
        const enquiryId = paymentLinkRoute[1]!;
        const body = await readJson(request);
        const amount = Number(body.amount);
        const kind = typeof body.kind === "string" && ["ADVANCE", "FULL", "CUSTOM"].includes(body.kind) ? body.kind : "FULL";
        const description = (typeof body.description === "string" && body.description.trim() ? body.description.trim() : "Payment for project").slice(0, 200);
        if (!Number.isFinite(amount) || amount < 1 || amount > 1000000) {
          send(response, 400, { error: "Amount must be between 1 and 10,00,000 INR." });
          return;
        }
        const enquiry = await database.customerEnquiry.findUnique({
          where: { id: enquiryId },
          select: { id: true, name: true, contactEmail: true, contactPhone: true }
        });
        if (!enquiry) {
          send(response, 404, { error: "Enquiry not found." });
          return;
        }
        const host = request.headers.host ?? new URL(process.env.PUBLIC_APP_URL || "http://localhost").host;
        const forwardedProto = request.headers["x-forwarded-proto"];
        const proto = (typeof forwardedProto === "string" ? forwardedProto.split(",")[0]?.trim() : "") || (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
        const baseUrl = (process.env.PUBLIC_APP_URL || `${proto}://${host}`).replace(/\/$/, "");
        const created = await database.payment.create({
          data: {
            enquiryId, provider: "RAZORPAY", kind, description,
            amount: amount.toFixed(2), currency: "INR", status: "PENDING"
          },
          select: { id: true }
        });
        const link = await createRazorpayPaymentLink({
          amountPaise: Math.round(amount * 100),
          description,
          customer: { name: enquiry.name, email: enquiry.contactEmail, contact: enquiry.contactPhone },
          notes: { paymentId: created.id, enquiryId },
          callbackUrl: `${baseUrl}/payment-success`,
          referenceId: created.id
        });
        if ("error" in link) {
          await database.payment.update({ where: { id: created.id }, data: { status: "FAILED" } });
          send(response, 502, { error: `Razorpay error: ${link.error}` });
          return;
        }
        const saved = await database.$transaction(async (tx) => {
          const updated = await tx.payment.update({
            where: { id: created.id },
            data: { providerPaymentLinkId: link.id, paymentLinkUrl: link.shortUrl },
            select: { id: true, amount: true, currency: true, kind: true, description: true, status: true, paymentLinkUrl: true, createdAt: true }
          });
          await tx.auditEvent.create({
            data: {
              actorType: "USER", actorUserId: auth.userId,
              action: "payment.link_created", entityType: "payment", entityId: created.id, requestId,
              metadata: { enquiryId, amount, paymentLinkUrl: link.shortUrl }
            }
          });
          return updated;
        });
        console.log(`[payment] link created payment=${saved.id} enquiry=${enquiryId} amount=${amount}`);
        send(response, 201, { payment: saved });
        return;
      }

      // Admin: auto proposal / WhatsApp outreach generator.
      if (request.method === "POST" && url.pathname === "/admin/proposals") {
        if (!requirePermission(auth, "customer-enquiry:read")) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        const body = await readJson(request);
        let title = typeof body.title === "string" ? body.title.trim().slice(0, 200) : "";
        let description = typeof body.description === "string" ? body.description.trim().slice(0, 6000) : "";
        let skills = Array.isArray(body.skills) ? body.skills.filter((s): s is string => typeof s === "string" && s.trim().length > 0).slice(0, 12) : [];
        const budget = typeof body.budget === "string" ? body.budget.trim().slice(0, 80) : "";
        const source = typeof body.source === "string" ? body.source.trim().slice(0, 40) : "FREELANCER";
        let customerName: string | undefined;
        if (typeof body.enquiryId === "string" && body.enquiryId) {
          const enquiry = await database.customerEnquiry.findUnique({
            where: { id: body.enquiryId },
            select: { name: true, projectType: true, requirements: true, requestedFeatures: true }
          });
          if (!enquiry) {
            send(response, 404, { error: "Enquiry not found." });
            return;
          }
          customerName = enquiry.name;
          if (!title) title = enquiry.projectType;
          if (!description) description = enquiry.requirements;
          if (!skills.length && Array.isArray(enquiry.requestedFeatures)) {
            skills = (enquiry.requestedFeatures as unknown[]).filter((s): s is string => typeof s === "string").slice(0, 12);
          }
        }
        if (title.length < 3) {
          send(response, 400, { error: "Project title is required." });
          return;
        }
        if (description.length < 15) {
          send(response, 400, { error: "Project description is required (15+ characters)." });
          return;
        }
        const generated = await generateProposal({ title, description, skills, budget: budget || undefined, source, customerName });
        send(response, 200, generated);
        return;
      }

      // Admin: daily AI budget + leads status.
      if (request.method === "GET" && url.pathname === "/admin/ai-budget") {
        if (!requirePermission(auth, "customer-enquiry:read")) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        send(response, 200, await getAiBudgetStatus());
        return;
      }

      // Admin: create / view the client checklist link for a lead. The link is
      // sent to the client BEFORE the demo; a submitted checklist starts the demo.
      const checklistAdminRoute = url.pathname.match(/^\/admin\/customer-enquiries\/([0-9a-f-]{36})\/checklist$/i);
      if (checklistAdminRoute && (request.method === "GET" || request.method === "POST")) {
        const enquiryId = checklistAdminRoute[1]!;
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(enquiryId)) {
          send(response, 400, { error: "Invalid enquiry ID." });
          return;
        }
        const permission = request.method === "GET" ? "customer-enquiry:read" : "customer-enquiry:manage";
        if (!requirePermission(auth, permission)) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        const enquiry = await database.customerEnquiry.findUnique({
          where: { id: enquiryId },
          select: { id: true, name: true, companyName: true, contactEmail: true, contactPhone: true, projectType: true, requirements: true, source: true }
        });
        if (!enquiry) {
          send(response, 404, { error: "Customer enquiry not found." });
          return;
        }
        if (request.method === "GET") {
          const row = await database.clientChecklist.findUnique({
            where: { enquiryId },
            select: {
              id: true, token: true, status: true, submittedAt: true, businessName: true, ownerName: true,
              whatsapp: true, email: true, address: true, timings: true, socialLinks: true, about: true,
              offerings: true, needs: true, addons: true, paymentGateway: true, languages: true,
              domainHosting: true, budget: true, timeline: true, notes: true, uploads: true,
              createdAt: true, updatedAt: true
            }
          });
          if (!row) {
            send(response, 404, { error: "Checklist link abhi nahi bana. Pehle checklist link banao." });
            return;
          }
          send(response, 200, {
            checklist: { ...row, url: `/checklist/${row.token}`, summary: checklistSummaryText(row) }
          });
          return;
        }
        const link = await ensureChecklistLink(database, enquiryId);
        const plan = buildChecklistOutreach({
          name: enquiry.name,
          companyName: enquiry.companyName,
          phone: enquiry.contactPhone,
          email: enquiry.contactEmail,
          checklistUrl: link.url
        });
        if (link.created) {
          await saveChecklistOutreachPlan(database, enquiryId, {
            name: enquiry.name,
            companyName: enquiry.companyName,
            phone: enquiry.contactPhone,
            email: enquiry.contactEmail,
            checklistUrl: link.url
          });
          await database.auditEvent.create({
            data: {
              actorType: "USER", actorUserId: auth.userId,
              action: "client_checklist.link_created",
              entityType: "customer_enquiry", entityId: enquiryId, requestId,
              metadata: { checklistUrl: link.url }
            }
          });
        }
        const sendTarget = buildChecklistSendTarget({
          source: enquiry.source,
          requirements: enquiry.requirements,
          name: enquiry.name,
          companyName: enquiry.companyName,
          phone: enquiry.contactPhone,
          email: enquiry.contactEmail,
          checklistUrl: link.url
        });
        send(response, 200, {
          checklist: link,
          message: plan.planText,
          whatsapp: plan.whatsappEnglish,
          emailSubject: plan.emailSubject,
          emailBody: plan.emailBody,
          clientMessage: sendTarget.clientMessage,
          sendTarget: { kind: sendTarget.kind, url: sendTarget.url, label: sendTarget.label }
        });
        return;
      }

      // Admin: send a finished demo to the customer by real email / WhatsApp.
      const sendDemoRoute = url.pathname.match(/^\/admin\/customer-enquiries\/([0-9a-f-]{36})\/send-demo$/i);
      if (sendDemoRoute && request.method === "POST") {
        if (!requirePermission(auth, "customer-enquiry:manage")) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        const enquiryId = sendDemoRoute[1]!;
        const body = await readJson(request);
        const rawChannels = Array.isArray(body.channels) ? body.channels : [body.channel];
        const wantEmail = rawChannels.some((c) => typeof c === "string" && c.toUpperCase() === "EMAIL");
        const wantWhatsapp = rawChannels.some((c) => typeof c === "string" && c.toUpperCase() === "WHATSAPP");
        if (!wantEmail && !wantWhatsapp) {
          send(response, 400, { error: "Channel chuno: EMAIL ya WHATSAPP." });
          return;
        }
        const enquiry = await database.customerEnquiry.findUnique({
          where: { id: enquiryId },
          select: { id: true, name: true, companyName: true, contactEmail: true, contactPhone: true, projectType: true }
        });
        if (!enquiry) {
          send(response, 404, { error: "Enquiry not found." });
          return;
        }
        const latestDemo = await database.demoWorkspace.findFirst({
          where: { enquiryId },
          orderBy: { revision: "desc" },
          select: { id: true, name: true, previewUrl: true, environmentKey: true, revision: true }
        });
        if (!latestDemo || !latestDemo.previewUrl) {
          send(response, 400, { error: "Pehle demo banao, phir client ko bhejo." });
          return;
        }
        const inputEmail = typeof body.email === "string" ? body.email.trim() : "";
        const inputPhone = typeof body.phone === "string" ? body.phone.trim() : "";
        if (inputEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(inputEmail)) {
          send(response, 400, { error: "Valid email likho." });
          return;
        }
        if (inputPhone && inputPhone.replace(/\D/g, "").length < 7) {
          send(response, 400, { error: "Valid phone number likho." });
          return;
        }
        const email = inputEmail || enquiry.contactEmail || null;
        const phone = inputPhone || enquiry.contactPhone || null;
        if (wantEmail && !email) {
          send(response, 400, { error: "Is lead me client ka email nahi hai. Email daalo ya Freelancer chat se bhejo." });
          return;
        }
        if (wantWhatsapp && !phone) {
          send(response, 400, { error: "Is lead me client ka phone nahi hai. Phone daalo ya Freelancer chat se bhejo." });
          return;
        }
        const contactUpdates: { contactEmail?: string | null; contactPhone?: string | null } = {};
        if (email && email !== enquiry.contactEmail) contactUpdates.contactEmail = email;
        if (phone && phone !== enquiry.contactPhone) contactUpdates.contactPhone = phone;
        if (Object.keys(contactUpdates).length) {
          await database.customerEnquiry.update({ where: { id: enquiryId }, data: contactUpdates });
        }
        const result = await sendDemoReadyNotification(
          {
            enquiry: {
              name: enquiry.name,
              companyName: enquiry.companyName,
              contactEmail: email,
              contactPhone: phone,
              projectType: enquiry.projectType
            },
            demoName: latestDemo.name,
            previewUrl: latestDemo.previewUrl
          },
          { email: wantEmail, whatsapp: wantWhatsapp }
        );
        const emailNote = wantEmail
          ? (result.email.status === "sent"
            ? `Email bheja gaya (${result.email.detail || email})`
            : friendlySendError("email", result.email.detail || result.email.status))
          : null;
        const whatsappNote = wantWhatsapp
          ? (result.whatsapp.status === "sent"
            ? `WhatsApp bheja gaya (${result.whatsapp.detail || phone})`
            : friendlySendError("whatsapp", result.whatsapp.detail || result.whatsapp.status))
          : null;
        const noteLines = [
          `Demo send result (v${latestDemo.revision}):`,
          emailNote ? `- Email: ${emailNote}` : "",
          whatsappNote ? `- WhatsApp: ${whatsappNote}` : ""
        ].filter(Boolean);
        await database.auditEvent.create({
          data: {
            actorType: "USER", actorUserId: auth.userId,
            action: "demo_workspace.sent_to_customer",
            entityType: "demo_workspace", entityId: latestDemo.id, requestId,
            metadata: {
              enquiryId,
              channels: { email: wantEmail, whatsapp: wantWhatsapp },
              result: { email: result.email.status, whatsapp: result.whatsapp.status }
            }
          }
        });
        // Keep the send result on the lead as an internal note so it stays visible.
        try {
          await database.customerEnquiryMessage.create({
            data: {
              enquiryId, authorUserId: auth.userId, visibility: "INTERNAL",
              body: noteLines.join("\n").slice(0, 5000)
            }
          });
        } catch (error) {
          console.error("[notify] failed to save send-result note:", error instanceof Error ? error.message : error);
        }
        const okEmail = wantEmail && result.email.status === "sent";
        const okWhatsapp = wantWhatsapp && result.whatsapp.status === "sent";
        if (!okEmail && !okWhatsapp) {
          const reasons = [emailNote, whatsappNote].filter(Boolean).join(" | ");
          send(response, 502, { error: `Customer ko kuch nahi mila. ${reasons}`, result });
          return;
        }
        const failed = [
          wantEmail && !okEmail ? emailNote : "",
          wantWhatsapp && !okWhatsapp ? whatsappNote : ""
        ].filter(Boolean);
        send(response, 200, {
          status: failed.length ? "partial" : "sent",
          result, previewUrl: latestDemo.previewUrl,
          warnings: failed.length ? failed : undefined
        });
        return;
      }

      // Admin: rebuild a demo with owner / customer change requests (new revision).
      const rebuildDemoRoute = url.pathname.match(/^\/admin\/customer-enquiries\/([0-9a-f-]{36})\/rebuild-demo$/i);
      if (rebuildDemoRoute && request.method === "POST") {
        if (!requirePermission(auth, "customer-enquiry:manage")) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        const enquiryId = rebuildDemoRoute[1]!;
        const body = await readJson(request);
        const instructions = typeof body.instructions === "string" ? body.instructions.trim() : "";
        if (instructions.length > 4000) {
          send(response, 400, { error: "Changes 4000 characters se chhote likho." });
          return;
        }
        if (instructions.length > 0 && instructions.length < 3) {
          send(response, 400, { error: "Changes thoda detail me likho." });
          return;
        }
        const result = await rebuildDemo(database, enquiryId, instructions || undefined);
        if (!result.ok) {
          send(response, result.error === "Enquiry not found." ? 404 : 409, { error: result.error || "Demo nahi bana." });
          return;
        }
        send(response, 201, { demo: result.demo });
        return;
      }

      // Admin: find local business leads near an area (OpenStreetMap / Maps hunt).
      if (request.method === "POST" && url.pathname === "/admin/lead-hunt/maps") {
        if (!requirePermission(auth, "customer-enquiry:manage")) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        const body = await readJson(request);
        const area = typeof body.area === "string" ? body.area.trim().slice(0, 120) : "";
        if (area.length < 2) {
          send(response, 400, { error: "Area ya city ka naam likho (jaise: Indiranagar, Bengaluru)." });
          return;
        }
        const categories = Array.isArray(body.categories)
          ? body.categories.filter((c): c is string => typeof c === "string" && c in MAP_CATEGORIES).slice(0, 6)
          : [];
        try {
          const result = await huntLocalBusinesses(database, {
            area,
            ...(categories.length ? { categories } : {})
          });
          send(response, 200, result);
        } catch (error) {
          send(response, 400, { error: error instanceof Error ? error.message : "Lead hunt failed." });
        }
        return;
      }

      // Admin: find online platform leads (free public listings: Freelancer.com,
      // PeoplePerHour). No token, no paid tool; easy static website projects only.
      if (request.method === "POST" && url.pathname === "/admin/lead-hunt/platform") {
        if (!requirePermission(auth, "customer-enquiry:manage")) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        const body = await readJson(request);
        const requested = Number(body.maxLeads);
        const maxLeads = Number.isFinite(requested) ? Math.min(5, Math.max(1, Math.floor(requested))) : 1;
        // Optional: owner picked one exact Freelancer project id.
        const projectId = typeof body.projectId === "string" || typeof body.projectId === "number"
          ? String(body.projectId).trim()
          : "";
        if (projectId && !/^\d{3,15}$/.test(projectId)) {
          send(response, 400, { error: "projectId must be a Freelancer project number." });
          return;
        }
        try {
          const result = await huntPlatformLeads(database, {
            maxLeads,
            ...(projectId ? { target: { platform: "FREELANCER" as const, id: projectId } } : {})
          });
          send(response, 200, result);
        } catch (error) {
          send(response, 400, { error: error instanceof Error ? error.message : "Platform lead hunt failed." });
        }
        return;
      }

      if (request.method === "GET" && url.pathname === "/admin/identities") {
        if (!requirePermission(auth, "identity:read")) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        const identities = await database.employeeProfile.findMany({
          where: { kind: "AI" },
          orderBy: { employeeCode: "asc" },
          select: { id: true, employeeCode: true, displayName: true, jobTitle: true, status: true, agentRole: true }
        });
        send(response, 200, { identities });
        return;
      }

      if (request.method === "GET" && url.pathname === "/admin/users") {
        if (!requirePermission(auth, "identity:read")) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        const [users, roles] = await Promise.all([
          database.user.findMany({
            orderBy: { createdAt: "asc" },
            select: {
              id: true, email: true, displayName: true, status: true, createdAt: true,
              roles: { select: { role: { select: { key: true, name: true } } } }
            }
          }),
          database.role.findMany({ orderBy: { key: "asc" }, select: { key: true, name: true } })
        ]);
        send(response, 200, {
          users: users.map((user) => ({
            id: user.id, email: user.email, displayName: user.displayName, status: user.status,
            createdAt: user.createdAt, roles: user.roles.map((entry) => entry.role.key)
          })),
          roles
        });
        return;
      }

      const userStatusRoute = url.pathname.match(/^\/admin\/users\/([0-9a-f-]{36})\/status$/i);
      if (request.method === "PATCH" && userStatusRoute) {
        if (!requirePermission(auth, "identity:manage")) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        const userId = userStatusRoute[1]!;
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) {
          send(response, 400, { error: "Invalid user ID." });
          return;
        }
        const body = await readJson(request);
        const nextStatus = typeof body.status === "string" ? body.status : "";
        if (!["ACTIVE", "DISABLED", "SUSPENDED"].includes(nextStatus)) {
          send(response, 400, { error: "Invalid user status." });
          return;
        }
        if (userId === auth.userId && nextStatus !== "ACTIVE") {
          send(response, 400, { error: "You cannot disable your own account." });
          return;
        }
        const current = await database.user.findUnique({ where: { id: userId }, select: { id: true, status: true } });
        if (!current) {
          send(response, 404, { error: "User not found." });
          return;
        }
        const updated = await database.$transaction(async (tx) => {
          const saved = await tx.user.update({
            where: { id: userId },
            data: { status: nextStatus as never },
            select: { id: true, email: true, displayName: true, status: true }
          });
          if (nextStatus !== "ACTIVE") {
            await tx.authSession.updateMany({
              where: { userId, revokedAt: null },
              data: { revokedAt: new Date() }
            });
          }
          await tx.auditEvent.create({
            data: {
              actorType: "USER", actorUserId: auth.userId,
              action: "identity.user.status_changed",
              entityType: "user", entityId: userId, requestId,
              metadata: { from: current.status, to: nextStatus }
            }
          });
          return saved;
        });
        send(response, 200, { user: updated });
        return;
      }

      if (request.method === "POST" && url.pathname === "/admin/users") {
        if (!requirePermission(auth, "identity:manage")) {
          send(response, 403, { error: "Insufficient permission." });
          return;
        }
        const body = await readJson(request);
        const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
        const displayName = typeof body.displayName === "string" ? body.displayName.trim() : "";
        const password = typeof body.password === "string" ? body.password : "";
        const roleKey = typeof body.roleKey === "string" ? body.roleKey : "";
        if (!email.includes("@") || email.length > 254 || !displayName || displayName.length > 120 || !roleKey) {
          send(response, 400, { error: "Valid email, displayName and roleKey are required." });
          return;
        }
        let passwordHash: string;
        try { passwordHash = await hashPassword(password); }
        catch { send(response, 400, { error: "Password must contain 12-256 characters." }); return; }
        const role = await database.role.findUnique({ where: { key: roleKey } });
        if (!role) { send(response, 400, { error: "Unknown role." }); return; }
        const created = await database.$transaction(async (tx) => {
          const newUser = await tx.user.create({ data: { email, displayName, passwordHash } });
          await tx.userRole.create({ data: { userId: newUser.id, roleId: role.id } });
          await tx.auditEvent.create({ data: { actorType: "USER", actorUserId: auth.userId, action: "identity.user.created", entityType: "user", entityId: newUser.id, requestId, metadata: { roleKey } } });
          return newUser;
        });
        send(response, 201, { user: { id: created.id, email: created.email, displayName: created.displayName } });
        return;
      }

      send(response, 404, { error: "Route not found." });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unexpected server error.";
      const status = message === "Request body too large." ? 413 : message.includes("JSON") ? 400 : 500;
      if (status === 500) {
        console.error(JSON.stringify({ requestId, error: message }));
        send(response, 500, { error: "Internal server error.", requestId });
      } else send(response, status, { error: message });
    }
  });
}

export async function startApi(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required.");
  const database = createDatabaseClient(connectionString);
  await database.$connect();
  setAiBudgetDatabase(database);
  const port = Number(process.env.PORT ?? "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be a valid TCP port.");
  const server = createApiServer(database);
  server.listen(port, "0.0.0.0");
  // Freelancer lead auto-sync (env-gated on FREELANCER_ACCESS_TOKEN).
  startFreelancerSync(database);
  // Retry Freelancer demo delivery: sends the demo link once the chat exists.
  startFreelancerDemoSender(database);
  // Token expiry watch: email + WhatsApp the owner 4 days before a token expires.
  startTokenExpiryWatch(database);
  // Daily automatic lead hunt (free OpenStreetMap data, fixed area + categories,
  // one active lead at a time). Time and area come from env.
  startAutoLeadHunt(database);
  // Ensure real inbound WhatsApp messages are delivered to our webhook (WABA -> app).
  void ensureWhatsAppWabaSubscribed();
  // Publish bespoke, owner-reviewed demos (new revision; never auto-sent).
  setTimeout(() => {
    void publishCuratedDemos(database);
  }, 15_000).unref();
  // Upgrade old Freelancer / Maps lead demos to the premium template demos.
  setTimeout(() => {
    void upgradeLegacyDemos(database).then((count) => {
      if (count > 0) console.log(`[demo] upgraded ${count} lead demo(s) to premium templates`);
    });
  }, 25_000).unref();
  // Demo follow-up reminders: if a sent demo gets no reply, nudge the customer
  // (email + WhatsApp) once or twice.
  startDemoFollowUps(database);
  // Owner-approved one-time actions queued in owner-actions.ts (run once each).
  setTimeout(() => {
    void runOwnerActions(database);
  }, 45_000).unref();
  const shutdown = async () => {
    server.close();
    await database.$disconnect();
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}

if (process.argv[1]?.endsWith("/server.js")) {
  startApi().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
