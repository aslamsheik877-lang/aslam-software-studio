/* ASLAM Studio — control room (live API) */
(() => {
  "use strict";

  const API_BASE = (window.ASLAM_API_BASE || "").replace(/\/$/, "");

  const ENQUIRY_STATUSES = [
    "NEW", "QUALIFYING", "DEMO_IN_PROGRESS", "DEMO_READY", "QUOTED",
    "AWAITING_ADVANCE", "APPROVED", "DECLINED", "CONVERTED", "CLOSED"
  ];
  const QUOTATION_FLOW = {
    DRAFT: ["INTERNAL_REVIEW"],
    INTERNAL_REVIEW: ["DRAFT", "APPROVED"],
    APPROVED: ["SENT"],
    SENT: ["ACCEPTED", "DECLINED", "EXPIRED"]
  };
  const PROJECT_TYPES = ["Website", "Mobile app", "Web app", "E-commerce", "AI automation", "Other"];

  const state = {
    user: null, permissions: [],
    enquiries: [], quotations: [], users: [], roles: [], activity: [], tokenAlerts: []
  };
  const ui = { tab: "overview", search: "", filter: "ALL", loading: true };

  const $ = (sel) => document.querySelector(sel);
  const view = $("#view");
  const loginScreen = $("#loginScreen");
  const appShell = $("#appShell");
  const modal = $("#modal");
  const modalFields = $("#modalFields");

  /* ---------- helpers ---------- */

  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const inr = (n) => "₹" + Number(n).toLocaleString("en-IN");
  const label = (s) => String(s ?? "").replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  const initials = (name) => String(name || "?").trim().split(/\s+/).slice(0, 2).map((p) => p[0] || "").join("").toUpperCase();
  const can = (permission) => state.permissions.includes(permission);

  function money(q) {
    if (!q.currency || q.currency === "INR") return inr(q.amount);
    return q.currency + " " + Number(q.amount).toLocaleString("en-IN");
  }

  function timeAgo(iso) {
    const diff = (Date.now() - new Date(iso).getTime()) / 1000;
    if (diff < 60) return "just now";
    if (diff < 3600) return Math.floor(diff / 60) + "m ago";
    if (diff < 86400) return Math.floor(diff / 3600) + "h ago";
    const d = Math.floor(diff / 86400);
    return d === 1 ? "yesterday" : d + "d ago";
  }

  function toast(message, isError) {
    const el = document.createElement("div");
    el.className = "toast" + (isError ? " err" : "");
    el.textContent = message;
    $("#toasts").appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  /* ---------- API ---------- */

  async function api(path, options = {}) {
    let response;
    try {
      response = await fetch(API_BASE + path, {
        method: options.method || "GET",
        credentials: "include",
        headers: options.body ? { "content-type": "application/json" } : undefined,
        body: options.body ? JSON.stringify(options.body) : undefined
      });
    } catch {
      throw new Error("Server se connection nahi hua. API chal rahi hai ya nahi, check karo.");
    }
    let data = null;
    try { data = await response.json(); } catch { /* empty body */ }
    if (response.status === 401 && !options.noAuth) {
      showLogin("Session khatam ho gaya. Dobara login karo.");
      throw new Error("Login zaroori hai.");
    }
    if (!response.ok) throw new Error((data && data.error) || `Request failed (${response.status})`);
    return data;
  }

  function mapEnquiry(e) {
    return {
      id: e.id, name: e.name, company: e.companyName || "", email: e.contactEmail || "",
      phone: e.contactPhone || "", projectType: e.projectType, requirements: e.requirements,
      features: Array.isArray(e.requestedFeatures) ? e.requestedFeatures : [],
      status: e.status, createdAt: e.createdAt,
      notes: (e.messages || []).map((m) => ({ body: m.body, author: (m.author && m.author.displayName) || "—", at: m.createdAt })),
      demo: (() => {
        const d = Array.isArray(e.demoWorkspaces) && e.demoWorkspaces.length ? e.demoWorkspaces[0] : null;
        if (!d) return null;
        const fb = Array.isArray(d.feedbackEntries) ? d.feedbackEntries : [];
        return {
          status: d.status, previewUrl: d.previewUrl || "", revision: d.revision || 1,
          feedback: fb.map((f) => ({
            body: (f && f.body) || "",
            source: (f && f.source) || "TEAM",
            approved: Boolean(f && f.approved),
            at: (f && f.createdAt) || d.createdAt || ""
          }))
        };
      })(),
      payments: (Array.isArray(e.payments) ? e.payments : []).map((p) => ({
        id: p.id, amount: Number(p.amount), currency: p.currency || "INR", kind: p.kind || "FULL",
        description: p.description || "", status: p.status, paymentLinkUrl: p.paymentLinkUrl || "",
        paidAt: p.paidAt || null, createdAt: p.createdAt
      }))
    };
  }

  function mapQuotation(q) {
    return {
      id: q.id, enquiryId: q.enquiryId, title: q.title, revision: q.revision,
      status: q.status, amount: Number(q.totalAmount), currency: q.currency,
      createdAt: q.createdAt, customerName: q.enquiry ? q.enquiry.name : "—",
      company: q.enquiry ? (q.enquiry.companyName || "") : ""
    };
  }

  async function loadEnquiries() {
    if (!can("customer-enquiry:read")) { state.enquiries = []; return; }
    const data = await api("/admin/customer-enquiries?limit=100");
    state.enquiries = (data.enquiries || []).map(mapEnquiry);
  }

  async function loadQuotations() {
    if (!can("quotation:read")) { state.quotations = []; return; }
    const data = await api("/admin/quotations?limit=100");
    state.quotations = (data.quotations || []).map(mapQuotation);
  }

  async function loadUsers() {
    if (!can("identity:read")) { state.users = []; state.roles = []; return; }
    const data = await api("/admin/users");
    state.users = data.users || [];
    state.roles = data.roles || [];
  }

  async function loadActivity() {
    try {
      const data = await api("/admin/activity?limit=25");
      state.activity = data.events || [];
    } catch { state.activity = []; }
  }

  async function loadTokenExpiry() {
    try {
      const data = await api("/admin/token-expiry");
      state.tokenAlerts = Array.isArray(data.tokens) ? data.tokens : [];
    } catch { state.tokenAlerts = []; }
  }

  async function loadAll() {
    await Promise.all([loadEnquiries(), loadQuotations(), loadUsers(), loadActivity(), loadTokenExpiry()]);
  }

  function renderTokenAlert() {
    const box = $("#tokenAlert");
    if (!box) return;
    const due = state.tokenAlerts.filter((t) => typeof t.daysLeft === "number" && t.daysLeft <= 4);
    if (!due.length) { box.hidden = true; box.innerHTML = ""; return; }
    box.hidden = false;
    box.innerHTML = due.map((t) => {
      const when = t.daysLeft < 0 ? "expire ho gaya hai" : `${t.daysLeft} din me expire hoga`;
      return `<strong>${esc(t.name)}</strong> ${esc(when)} (${esc(String(t.expiresAt).slice(0, 10))}). Naya token banao aur Railway Variables me update karo.`;
    }).join("<br>");
  }

  /* ---------- session ---------- */

  function applySession(user) {
    state.user = user;
    state.permissions = Array.isArray(user && user.permissions) ? user.permissions : [];
    const name = (user && user.displayName) || "User";
    $("#userName").textContent = name;
    $("#userRole").textContent = (user && user.roles && user.roles.length) ? user.roles.map(label).join(", ") : "No role";
    $("#userAvatar").textContent = initials(name);
  }

  function showLogin(message) {
    appShell.hidden = true;
    loginScreen.hidden = false;
    const error = $("#loginError");
    error.hidden = !message;
    if (message) error.textContent = message;
    $("#loginPassword").value = "";
    setTimeout(() => $("#loginEmail").focus(), 30);
  }

  function showApp() {
    loginScreen.hidden = true;
    appShell.hidden = false;
  }

  /* ---------- activity ---------- */

  function activityText(event) {
    const m = event.metadata || {};
    switch (event.action) {
      case "auth.login": return "Login hua";
      case "auth.logout": return "Logout hua";
      case "customer_enquiry.created": return "Nayi enquiry aayi" + (m.name ? ` (${m.name})` : "");
      case "customer_enquiry.status_changed": return `Enquiry status ${label(m.from)} → ${label(m.to)}`;
      case "customer_enquiry.internal_note_added": return "Enquiry par internal note juda";
      case "quotation.draft_created": return "Naya quotation draft bana" + (m.totalAmount ? ` (${inr(Number(m.totalAmount))})` : "");
      case "quotation.status_changed": return `Quotation ${label(m.from)} → ${label(m.to)}`;
      case "identity.user.created": return "Naya user bana" + (m.roleKey ? ` (${m.roleKey})` : "");
      case "identity.user.status_changed": return `User status ${label(m.from)} → ${label(m.to)}`;
      case "payment.link_created": return "Payment link bana" + (m.amount ? ` (${inr(Number(m.amount))})` : "");
      case "payment.paid": return "Payment mil gaya" + (m.amount ? ` (${inr(Number(m.amount))})` : "");
      case "demo_workspace.auto_generated": return "Auto demo generate hua";
      case "delivery.product_delivered": return "Final product deliver hua";
      case "demo_workspace.customer_feedback": return "Customer ne demo pe feedback diya";
      case "demo_workspace.customer_feedback_approved": return "Customer ne demo approve kiya";
      default: return event.action.replace(/[._]/g, " ");
    }
  }

  /* ---------- views ---------- */

  function statusClass(s) { return "s-" + s; }

  function enquiryById(id) { return state.enquiries.find((e) => e.id === id); }

  function visibleEnquiries() {
    const q = ui.search.trim().toLowerCase();
    return state.enquiries
      .filter((e) => ui.filter === "ALL" || e.status === ui.filter)
      .filter((e) => !q || [e.name, e.company, e.projectType, e.requirements, e.email].join(" ").toLowerCase().includes(q))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }

  function skeleton() {
    view.innerHTML = `
      <div class="grid sk-stats">
        ${'<div class="skeleton sk-stat"></div>'.repeat(4)}
      </div>
      <div class="grid two-col">
        <div class="panel">
          <div class="skeleton sk-line"></div>
          ${'<div class="skeleton sk-row"></div>'.repeat(3)}
        </div>
        <div class="panel">
          <div class="skeleton sk-line"></div>
          ${'<div class="skeleton sk-row" style="height:44px"></div>'.repeat(4)}
        </div>
      </div>`;
  }

  function emptyState(title, hint, icon = "doc") {
    const path = icon === "chat"
      ? "M4 5h16v10H7l-3 3V5Zm3 4h10v2H7V9Z"
      : icon === "quote"
        ? "M6 3h12v18l-3-2-3 2-3-2-3 2V3Zm3 5h6v2H9V8Zm0 4h6v2H9v-2Z"
        : icon === "people"
          ? "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm7 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM2 20c0-3.3 3.1-6 7-6s7 2.7 7 6H2Z"
          : "M6 3h9l4 4v14H6V3Zm2 7h8v2H8v-2Zm0 4h8v2H8v-2Z";
    return `<div class="empty">
      <div class="empty-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg></div>
      <strong>${esc(title)}</strong>
      ${hint ? `<p>${esc(hint)}</p>` : ""}
    </div>`;
  }

  function renderOverview() {
    const newCount = state.enquiries.filter((e) => e.status === "NEW").length;
    const openQuotes = state.quotations.filter((q) => ["DRAFT", "INTERNAL_REVIEW", "APPROVED", "SENT"].includes(q.status));
    const openValue = openQuotes.reduce((sum, q) => sum + q.amount, 0);
    const activeUsers = state.users.filter((u) => u.status === "ACTIVE").length;
    const pipeline = ["NEW", "QUALIFYING", "DEMO_IN_PROGRESS", "QUOTED", "APPROVED"].map((s) => ({
      s, n: state.enquiries.filter((e) => e.status === s).length
    }));
    const maxPipeline = Math.max(1, ...pipeline.map((p) => p.n));
    const recent = [...state.enquiries].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 4);

    view.innerHTML = `
      <div class="grid stats">
        <div class="stat">
          <div class="label">New enquiries</div>
          <div class="value">${newCount}</div>
          <div class="hint"><b>${state.enquiries.length}</b> total</div>
        </div>
        <div class="stat">
          <div class="label">Open quotations</div>
          <div class="value">${openQuotes.length}</div>
          <div class="hint">Value <b>${inr(openValue)}</b></div>
        </div>
        <div class="stat">
          <div class="label">Team members</div>
          <div class="value">${can("identity:read") ? activeUsers : "—"}</div>
          <div class="hint">${can("identity:read") ? `${state.users.length - activeUsers} inactive` : "No access"}</div>
        </div>
        <div class="stat">
          <div class="label">Won work</div>
          <div class="value">${state.enquiries.filter((e) => e.status === "APPROVED").length}</div>
          <div class="hint">Approved enquiries</div>
        </div>
      </div>

      <div class="grid two-col">
        <div class="panel">
          <div class="panel-head">
            <h2>Recent enquiries</h2>
            <button class="ghost small" data-tab="enquiries">See all</button>
          </div>
          <div class="list">
            ${recent.length ? recent.map((e) => `
              <div class="item">
                <div class="item-top">
                  <div class="who">
                    <div class="initials">${esc(initials(e.name))}</div>
                    <div>
                      <h3>${esc(e.name)}</h3>
                      <div class="meta">${esc(e.company || "—")}<span class="dot">•</span>${esc(e.projectType)}</div>
                    </div>
                  </div>
                  <span class="status ${statusClass(e.status)}">${label(e.status)}</span>
                </div>
              </div>`).join("") : emptyState("Abhi koi enquiry nahi hai", "Pehli enquiry add karo ya wait karo.", "chat")}
          </div>
        </div>

        <div class="panel">
          <div class="panel-head"><h2>Pipeline</h2><span>${state.enquiries.length} enquiries</span></div>
          <div class="bars">
            ${pipeline.map((p) => `
              <div class="bar-row">
                <div class="name">${label(p.s)}</div>
                <div class="bar"><span style="width:${(p.n / maxPipeline) * 100}%"></span></div>
                <div class="val">${p.n}</div>
              </div>`).join("")}
          </div>
          <div class="panel-head" style="margin-top:20px"><h2>Activity</h2></div>
          <div class="activity">
            ${state.activity.length ? state.activity.slice(0, 12).map((a) => `
              <div class="act">
                <div class="marker"></div>
                <div class="txt">${esc(activityText(a))}${a.actorUser && a.actorUser.displayName ? ` <b>· ${esc(a.actorUser.displayName)}</b>` : ""}<span class="time">${timeAgo(a.createdAt)}</span></div>
              </div>`).join("") : emptyState("Abhi koi activity nahi hai", "Kaam shuru hote hi yahan dikhega.")}
          </div>
        </div>
      </div>`;
  }

  function renderEnquiries() {
    const list = visibleEnquiries();
    const counts = { ALL: state.enquiries.length };
    ENQUIRY_STATUSES.forEach((s) => { counts[s] = state.enquiries.filter((e) => e.status === s).length; });

    view.innerHTML = `
      <div class="chips">
        ${["ALL", ...ENQUIRY_STATUSES].map((s) => `
          <button class="chip ${ui.filter === s ? "active" : ""}" data-filter="${s}">
            ${s === "ALL" ? "All" : label(s)} ${counts[s] ? "· " + counts[s] : ""}
          </button>`).join("")}
      </div>

      <div class="panel">
        <div class="panel-head">
          <h2>Customer enquiries</h2>
          <span>${list.length} shown</span>
        </div>
        <div class="list">
          ${list.length ? list.map(enquiryCard).join("") : emptyState("Koi enquiry nahi mili", "Filter badlo ya nayi enquiry banao.", "chat")}
        </div>
      </div>`;
  }

  function enquiryCard(e) {
    const manage = can("customer-enquiry:manage");
    return `
      <div class="item" data-enquiry="${e.id}">
        <div class="item-top">
          <div class="who">
            <div class="initials">${esc(initials(e.name))}</div>
            <div>
              <h3>${esc(e.name)}</h3>
              <div class="meta">${esc(e.company || "—")}<span class="dot">•</span>${esc(e.email || e.phone || "no contact")}</div>
            </div>
          </div>
          <span class="status ${statusClass(e.status)}">${label(e.status)}</span>
        </div>

        <p class="req">${esc(e.requirements)}</p>
        ${e.features.length ? `<div class="tags">${e.features.map((f) => `<span class="tag">${esc(f)}</span>`).join("")}</div>` : ""}

        <div class="item-actions">
          ${manage ? `
            <select class="row-select" data-enquiry-status="${e.id}">
              ${ENQUIRY_STATUSES.map((o) => `<option value="${o}"${o === e.status ? " selected" : ""}>${label(o)}</option>`).join("")}
            </select>
            <button class="ghost small" data-note="${e.id}">Add note</button>
            ${can("quotation:manage") ? `<button class="ghost small" data-quote="${e.id}">New quotation</button>` : ""}
            <button class="ghost small" data-proposal="${e.id}">Proposal</button>
            <button class="ghost small" data-payment-link="${e.id}">Payment link</button>
          ` : `<span class="muted" style="font-size:12px">View only</span>`}
          <span class="muted" style="margin-left:auto;font-size:12px">${esc(e.projectType)} · ${timeAgo(e.createdAt)}</span>
        </div>

        ${e.notes.length ? `
          <div class="notes">
            ${e.notes.map((n) => `<div class="note"><b>${esc(n.author)}</b> · <span class="time">${timeAgo(n.at)}</span><br />${esc(n.body)}</div>`).join("")}
          </div>` : ""}

        ${e.demo && (e.demo.previewUrl || e.demo.feedback.length) ? `
          <div class="notes">
            <div class="note"><b>Demo v${esc(e.demo.revision)}</b> · <span class="time">${esc(e.demo.status)}</span>${e.demo.previewUrl ? ` · <a href="${esc(e.demo.previewUrl)}" target="_blank" rel="noopener">Open demo</a>` : ""}</div>
            ${e.demo.feedback.length ? e.demo.feedback.map((f) => `<div class="note"><b>${f.source === "CUSTOMER" ? "Customer feedback" : "Team feedback"}</b>${f.approved ? " · Approved" : ""}${f.at ? ` · <span class="time">${timeAgo(f.at)}</span>` : ""}<br />${esc(f.body)}</div>`).join("") : `<div class="note"><span class="muted">Customer ne abhi koi feedback nahi diya.</span></div>`}
          </div>` : ""}

        ${e.payments && e.payments.length ? `
          <div class="notes">
            ${e.payments.map((p) => `<div class="note"><b>Payment</b> · ${inr(p.amount)} · ${esc(label(p.status))}${p.paymentLinkUrl ? ` · <a href="${esc(p.paymentLinkUrl)}" target="_blank" rel="noopener">Open payment link</a>` : ""}<br /><span class="muted">${esc(p.description)}</span></div>`).join("")}
          </div>` : ""}
      </div>`;
  }

  function quotationNextSelect(q) {
    const next = (QUOTATION_FLOW[q.status] || []).filter((s) =>
      s === "APPROVED" ? can("quotation:approve") : can("quotation:manage")
    );
    if (!next.length) return `<span class="muted" style="font-size:12px">No next step</span>`;
    return `<select class="row-select" data-quotation-status="${q.id}">
      <option value="" selected>Move to…</option>
      ${next.map((s) => `<option value="${s}">${label(s)}</option>`).join("")}
    </select>`;
  }

  function renderQuotations() {
    const search = ui.search.trim().toLowerCase();
    const rows = state.quotations.filter((q) => {
      const hay = [q.title, q.customerName, q.company].join(" ").toLowerCase();
      return !search || hay.includes(search);
    });

    view.innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <h2>Quotations</h2>
          <span>${state.quotations.length} total · ${inr(state.quotations.reduce((s, q) => s + q.amount, 0))} value</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Quote</th><th>Customer</th><th>Amount</th><th>Status</th><th>Change</th></tr>
            </thead>
            <tbody>
              ${rows.length ? rows.map((q) => `
                <tr>
                  <td><strong>${esc(q.title)}</strong><br /><span class="muted" style="font-size:12px">v${esc(q.revision)} · ${timeAgo(q.createdAt)}</span></td>
                  <td>${esc(q.customerName)}<br /><span class="muted" style="font-size:12px">${esc(q.company)}</span></td>
                  <td class="amount">${money(q)}</td>
                  <td><span class="status ${statusClass(q.status)}">${label(q.status)}</span></td>
                  <td>${quotationNextSelect(q)}</td>
                </tr>`).join("") : `<tr><td colspan="5">${emptyState("Koi quotation nahi mili", "Enquiry se naya quotation banao.", "quote")}</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  function renderUsers() {
    const search = ui.search.trim().toLowerCase();
    const rows = state.users.filter((u) => {
      const hay = [u.displayName, u.email, (u.roles || []).join(" ")].join(" ").toLowerCase();
      return !search || hay.includes(search);
    });

    view.innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <h2>Team</h2>
          ${can("identity:manage") ? `<button class="primary" data-add-user>+ Add user</button>` : ""}
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th></th></tr></thead>
            <tbody>
              ${rows.length ? rows.map((u) => {
                const isSelf = state.user && u.id === state.user.userId;
                const active = u.status === "ACTIVE";
                return `
                <tr>
                  <td>${esc(u.displayName)}${isSelf ? ` <span class="muted" style="font-size:12px">(you)</span>` : ""}</td>
                  <td class="muted">${esc(u.email || "—")}</td>
                  <td>${(u.roles || []).map((r) => `<span class="tag">${esc(r)}</span>`).join(" ") || "—"}</td>
                  <td><span class="status ${statusClass(u.status)}">${label(u.status)}</span></td>
                  <td>${can("identity:manage") && !isSelf ? `<button class="ghost small" data-toggle-user="${u.id}">${active ? "Disable" : "Enable"}</button>` : ""}</td>
                </tr>`;
              }).join("") : `<tr><td colspan="5">${emptyState("Koi user nahi mila", "Search badlo ya naya user add karo.", "people")}</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  let lastProposal = { proposal: "", whatsapp: "" };

  function renderTools() {
    view.innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <h2>Auto proposal generator</h2>
          <span>Freelancer bid + WhatsApp outreach — AI se, seconds me</span>
        </div>
        <div class="grid" style="gap:14px;max-width:780px">
          <div class="field"><label for="propTitle">Project title</label><input id="propTitle" type="text" placeholder="Jaise: Restaurant website with online menu" /></div>
          <div class="field"><label for="propDesc">Project description</label><textarea id="propDesc" style="min-height:130px" placeholder="Freelancer project ya customer requirement yahan paste karo…"></textarea></div>
          <div class="grid" style="grid-template-columns:1fr 1fr;gap:14px">
            <div class="field"><label for="propSkills">Skills (comma separated)</label><input id="propSkills" type="text" placeholder="WordPress, PHP, SEO" /></div>
            <div class="field"><label for="propBudget">Budget (optional)</label><input id="propBudget" type="text" placeholder="$200 - $400" /></div>
          </div>
          <div class="field"><label for="propSource">Kahan bhejna hai?</label>
            <select id="propSource">
              <option value="FREELANCER">Freelancer bid</option>
              <option value="WHATSAPP">WhatsApp / cold outreach</option>
              <option value="EMAIL">Email</option>
              <option value="LINKEDIN">LinkedIn</option>
            </select>
          </div>
          <div><button class="primary" id="propGenerate" type="button">Generate proposal</button></div>
        </div>
        <div id="propResult" hidden style="margin-top:20px;max-width:780px">
          <div class="notes" id="propResultBody"></div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px">
            <button class="ghost small" type="button" id="copyProposal">Copy proposal</button>
            <button class="ghost small" type="button" id="copyWhatsapp">Copy WhatsApp message</button>
          </div>
        </div>
      </div>`;
    const cp = $("#copyProposal");
    if (cp) cp.addEventListener("click", () => { copyText(lastProposal.proposal); });
    const cw = $("#copyWhatsapp");
    if (cw) cw.addEventListener("click", () => { copyText(lastProposal.whatsapp); });
  }

  async function copyText(text) {
    if (!text) return;
    try { await navigator.clipboard.writeText(text); toast("Copy ho gaya."); }
    catch { toast("Copy nahi hua. Text select karke copy karo.", true); }
  }

  async function generateProposalFromForm(enquiryId) {
    const titleEl = $("#propTitle");
    const descEl = $("#propDesc");
    if (!titleEl || !descEl) return;
    const title = titleEl.value.trim();
    const description = descEl.value.trim();
    if (title.length < 3) { toast("Project title likho.", true); return; }
    if (description.length < 15) { toast("Project description likho (15+ characters).", true); return; }
    const skills = ($("#propSkills") ? $("#propSkills").value : "").split(",").map((x) => x.trim()).filter(Boolean);
    const budget = $("#propBudget") ? $("#propBudget").value.trim() : "";
    const source = $("#propSource") ? $("#propSource").value : "FREELANCER";
    const btn = $("#propGenerate");
    if (btn) { btn.disabled = true; btn.textContent = "Generating…"; }
    try {
      const res = await api("/admin/proposals", { method: "POST", body: { title, description, skills, budget, source, enquiryId: enquiryId || undefined } });
      lastProposal = { proposal: res.proposal || "", whatsapp: res.whatsapp || "" };
      const box = $("#propResult");
      const body = $("#propResultBody");
      if (box && body) {
        body.innerHTML = `
          <div class="note"><b>Proposal</b> · <span class="time">${esc(res.provider || "")}</span><br /><span style="white-space:pre-wrap">${esc(lastProposal.proposal)}</span></div>
          <div class="note"><b>WhatsApp / short message</b><br /><span style="white-space:pre-wrap">${esc(lastProposal.whatsapp)}</span></div>`;
        box.hidden = false;
      }
      await loadActivity();
      return res;
    } catch (error) {
      toast(error.message || "Proposal nahi bana.", true);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "Generate proposal"; }
    }
  }

  function render() {
    const titles = {
      overview: ["Overview", "Aaj ka studio status, ek jagah."],
      enquiries: ["Enquiries", "Customer enquiries dekho, status badlo, note likho."],
      quotations: ["Quotations", "Quotation banao aur status aage badhao."],
      tools: ["Proposals", "AI se Freelancer bid aur WhatsApp message banao."],
      users: ["Team", "Users aur unke roles."]
    };

    const tabAllowed = {
      overview: true,
      enquiries: can("customer-enquiry:read"),
      quotations: can("quotation:read"),
      tools: can("customer-enquiry:read"),
      users: can("identity:read")
    };
    document.querySelectorAll(".nav-item").forEach((btn) => {
      const tab = btn.dataset.tab;
      btn.hidden = !tabAllowed[tab];
      btn.classList.toggle("active", tab === ui.tab);
    });
    if (!tabAllowed[ui.tab]) ui.tab = "overview";

    $("#pageTitle").textContent = titles[ui.tab][0];
    $("#pageSub").textContent = titles[ui.tab][1];
    renderTokenAlert();
    $("#navEnquiryCount").textContent = state.enquiries.filter((e) => e.status === "NEW").length;
    $("#newEnquiryBtn").hidden = !can("customer-enquiry:manage");

    if (ui.loading) {
      skeleton();
      return;
    }

    if (ui.tab === "overview") renderOverview();
    else if (ui.tab === "enquiries") renderEnquiries();
    else if (ui.tab === "quotations") renderQuotations();
    else if (ui.tab === "tools") renderTools();
    else renderUsers();
  }

  /* ---------- modal ---------- */

  let onSave = null;

  function openModal({ title, hint, fields, saveLabel, submit }) {
    $("#modalTitle").textContent = title;
    $("#modalHint").textContent = hint || "";
    $("#modalSave").textContent = saveLabel || "Save";
    modalFields.innerHTML = fields.map((f) => {
      if (f.type === "textarea") {
        return `<div class="field"><label for="f-${f.name}">${esc(f.label)}</label>
          <textarea id="f-${f.name}" name="${f.name}" placeholder="${esc(f.placeholder || "")}">${esc(f.value || "")}</textarea></div>`;
      }
      if (f.type === "select") {
        return `<div class="field"><label for="f-${f.name}">${esc(f.label)}</label>
          <select id="f-${f.name}" name="${f.name}">${f.options.map((o) => `<option value="${esc(o)}"${o === f.value ? " selected" : ""}>${esc(f.optionLabel ? f.optionLabel(o) : label(o))}</option>`).join("")}</select></div>`;
      }
      return `<div class="field"><label for="f-${f.name}">${esc(f.label)}</label>
        <input id="f-${f.name}" name="${f.name}" type="${f.type || "text"}" value="${esc(f.value || "")}" placeholder="${esc(f.placeholder || "")}" autocomplete="off" /></div>`;
    }).join("");
    onSave = submit;
    modal.showModal();
    const first = modalFields.querySelector("input, textarea, select");
    if (first) first.focus();
  }

  $("#modalForm").addEventListener("submit", async (event) => {
    const value = event.submitter ? event.submitter.value : "cancel";
    if (value !== "save") return;
    event.preventDefault();
    const data = {};
    modalFields.querySelectorAll("input, textarea, select").forEach((el) => { data[el.name] = el.value; });
    const saveBtn = $("#modalSave");
    saveBtn.disabled = true;
    try {
      const result = await onSave(data);
      if (result !== false) modal.close();
    } catch (error) {
      toast(error.message || "Kuch galat hua.", true);
    } finally {
      saveBtn.disabled = false;
    }
  });

  /* ---------- actions ---------- */

  document.addEventListener("change", async (event) => {
    const enquirySelect = event.target.closest("[data-enquiry-status]");
    if (enquirySelect) {
      const e = enquiryById(enquirySelect.dataset.enquiryStatus);
      if (!e) return;
      const next = enquirySelect.value;
      const from = e.status;
      if (next === from) return;
      enquirySelect.disabled = true;
      try {
        await api(`/admin/customer-enquiries/${e.id}/status`, { method: "PATCH", body: { status: next } });
        e.status = next;
        await loadActivity();
        toast(`${e.name}: ${label(next)}`);
        render();
      } catch (error) {
        enquirySelect.value = from;
        toast(error.message, true);
      } finally {
        enquirySelect.disabled = false;
      }
      return;
    }

    const quotationSelect = event.target.closest("[data-quotation-status]");
    if (quotationSelect) {
      const q = state.quotations.find((x) => x.id === quotationSelect.dataset.quotationStatus);
      if (!q) return;
      const next = quotationSelect.value;
      if (!next) return;
      quotationSelect.disabled = true;
      try {
        await api(`/admin/quotations/${q.id}/status`, { method: "PATCH", body: { status: next } });
        toast(next === "SENT" ? `${q.title}: Sent. Customer ko email + WhatsApp bheja ja raha hai.` : `${q.title}: ${label(next)}`);
        await Promise.all([loadQuotations(), loadActivity()]);
        render();
      } catch (error) {
        quotationSelect.value = "";
        toast(error.message, true);
      } finally {
        quotationSelect.disabled = false;
      }
    }
  });

  $("#newEnquiryBtn").addEventListener("click", () => {
    openModal({
      title: "New enquiry",
      hint: "Customer ki detail bharo. Server par save hogi.",
      saveLabel: "Create",
      fields: [
        { name: "name", label: "Customer name", placeholder: "Full name" },
        { name: "company", label: "Company" },
        { name: "email", label: "Email", type: "email" },
        { name: "phone", label: "Phone", placeholder: "+91 …" },
        { name: "projectType", label: "Project type", type: "select", options: PROJECT_TYPES, value: "Website" },
        { name: "requirements", label: "Requirements (20+ characters)", type: "textarea", placeholder: "Kya banana hai?" }
      ],
      submit: async (data) => {
        const name = (data.name || "").trim();
        const email = (data.email || "").trim();
        const phone = (data.phone || "").trim();
        const requirements = (data.requirements || "").trim();
        if (name.length < 2) { toast("Name likho (2+ characters).", true); return false; }
        if (!email && !phone) { toast("Email ya phone me se ek zaroori hai.", true); return false; }
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast("Valid email likho.", true); return false; }
        if (requirements.length < 20) { toast("Requirements me kam se kam 20 characters likho.", true); return false; }
        await api("/admin/customer-enquiries", {
          method: "POST",
          body: {
            name, contactEmail: email || null, contactPhone: phone || null,
            companyName: (data.company || "").trim() || null, projectType: data.projectType,
            requirements, requestedFeatures: []
          }
        });
        toast("Enquiry add hui.");
        await Promise.all([loadEnquiries(), loadActivity()]);
        render();
        return true;
      }
    });
  });

  view.addEventListener("click", async (event) => {
    const target = event.target.closest("button, [data-tab]");

    if (target && target.dataset.tab) { ui.tab = target.dataset.tab; render(); return; }

    const filter = event.target.closest("[data-filter]");
    if (filter) { ui.filter = filter.dataset.filter; render(); return; }

    const noteBtn = event.target.closest("[data-note]");
    if (noteBtn) {
      const e = enquiryById(noteBtn.dataset.note);
      if (!e) return;
      openModal({
        title: "Internal note", hint: `Customer: ${e.name}. Ye note customer ko nahi dikhta.`,
        saveLabel: "Add note",
        fields: [{ name: "body", label: "Note", type: "textarea", placeholder: "Kya baat hui?" }],
        submit: async (data) => {
          const body = (data.body || "").trim();
          if (!body) { toast("Note khali hai.", true); return false; }
          const created = await api(`/admin/customer-enquiries/${e.id}/messages`, { method: "POST", body: { body } });
          const msg = created.message;
          e.notes.unshift({ body: msg.body, author: (msg.author && msg.author.displayName) || (state.user && state.user.displayName) || "—", at: msg.createdAt });
          toast("Note add hua.");
          await loadActivity();
          render();
          return true;
        }
      });
      return;
    }

    const quoteBtn = event.target.closest("[data-quote]");
    if (quoteBtn) {
      const e = enquiryById(quoteBtn.dataset.quote);
      if (!e) return;
      openModal({
        title: "New quotation", hint: `Customer: ${e.name}. Naya quotation DRAFT me banega.`,
        saveLabel: "Create quote",
        fields: [
          { name: "title", label: "Title", placeholder: "Jaise: E-commerce store — Phase 1" },
          { name: "scopeSummary", label: "Scope summary (10+ characters)", type: "textarea", placeholder: "Kya-kya include hai?" },
          { name: "amount", label: "Amount (₹)", type: "number", placeholder: "50000" }
        ],
        submit: async (data) => {
          const title = (data.title || "").trim();
          const scopeSummary = (data.scopeSummary || "").trim();
          const amount = Number(data.amount);
          if (title.length < 3) { toast("Title likho (3+ characters).", true); return false; }
          if (scopeSummary.length < 10) { toast("Scope summary me kam se kam 10 characters likho.", true); return false; }
          if (!amount || amount <= 0) { toast("Sahi amount likho.", true); return false; }
          await api(`/admin/customer-enquiries/${e.id}/quotations`, {
            method: "POST",
            body: {
              title, currency: "INR", scopeSummary,
              items: [{ description: title.slice(0, 500), quantity: 1, unitPrice: amount }]
            }
          });
          toast("Quotation draft bana.");
          await Promise.all([loadQuotations(), loadActivity()]);
          render();
          return true;
        }
      });
      return;
    }

    const propBtn = event.target.closest("[data-proposal]");
    if (propBtn) {
      const e = enquiryById(propBtn.dataset.proposal);
      if (!e) return;
      ui.tab = "tools";
      render();
      const t = $("#propTitle");
      if (t) t.value = `${e.projectType} — ${e.name}`;
      const d = $("#propDesc");
      if (d) d.value = e.requirements;
      const s = $("#propSkills");
      if (s) s.value = e.features.join(", ");
      await generateProposalFromForm(e.id);
      return;
    }

    const payBtn = event.target.closest("[data-payment-link]");
    if (payBtn) {
      const e = enquiryById(payBtn.dataset.paymentLink);
      if (!e) return;
      openModal({
        title: "Create payment link",
        hint: `Customer: ${e.name}. Razorpay payment link banega — customer ko link bhejo.`,
        saveLabel: "Create link",
        fields: [
          { name: "amount", label: "Amount (₹)", type: "number", placeholder: "5000" },
          { name: "kind", label: "Type", type: "select", options: ["ADVANCE", "FULL", "CUSTOM"], value: "ADVANCE" },
          { name: "description", label: "Description", placeholder: "Advance for website project" }
        ],
        submit: async (data) => {
          const amount = Number(data.amount);
          if (!amount || amount < 1) { toast("Sahi amount likho.", true); return false; }
          const res = await api(`/admin/customer-enquiries/${e.id}/payment-link`, {
            method: "POST",
            body: { amount, kind: data.kind, description: (data.description || "").trim() || undefined }
          });
          toast("Payment link ban gaya: " + (res.payment && res.payment.paymentLinkUrl ? "link copy ho gaya." : "ready."));
          if (res.payment && res.payment.paymentLinkUrl) { try { await navigator.clipboard.writeText(res.payment.paymentLinkUrl); } catch { /* ignore */ } }
          await Promise.all([loadEnquiries(), loadActivity()]);
          render();
          return true;
        }
      });
      return;
    }

    if (event.target.closest("#propGenerate")) {
      await generateProposalFromForm();
      return;
    }

    if (event.target.closest("[data-add-user]")) {
      openModal({
        title: "Add user", hint: "Naya user aur uska role. Password 12+ characters ka ho.",
        saveLabel: "Add user",
        fields: [
          { name: "name", label: "Full name" },
          { name: "email", label: "Email", type: "email" },
          { name: "password", label: "Password (12+ characters)", type: "password" },
          { name: "role", label: "Role", type: "select", options: state.roles.map((r) => r.key), value: state.roles.length ? state.roles[0].key : "" }
        ],
        submit: async (data) => {
          const displayName = (data.name || "").trim();
          const email = (data.email || "").trim();
          const password = data.password || "";
          if (!displayName) { toast("Name likho.", true); return false; }
          if (!email || !email.includes("@")) { toast("Valid email likho.", true); return false; }
          if (password.length < 12) { toast("Password kam se kam 12 characters ka hona chahiye.", true); return false; }
          if (!data.role) { toast("Role choose karo.", true); return false; }
          await api("/admin/users", { method: "POST", body: { email, displayName, password, roleKey: data.role } });
          toast("User add hua.");
          await Promise.all([loadUsers(), loadActivity()]);
          render();
          return true;
        }
      });
      return;
    }

    const toggleBtn = event.target.closest("[data-toggle-user]");
    if (toggleBtn) {
      const u = state.users.find((x) => x.id === toggleBtn.dataset.toggleUser);
      if (!u) return;
      const nextStatus = u.status === "ACTIVE" ? "DISABLED" : "ACTIVE";
      toggleBtn.disabled = true;
      try {
        await api(`/admin/users/${u.id}/status`, { method: "PATCH", body: { status: nextStatus } });
        toast(`${u.displayName}: ${label(nextStatus)}`);
        await Promise.all([loadUsers(), loadActivity()]);
        render();
      } catch (error) {
        toggleBtn.disabled = false;
        toast(error.message, true);
      }
    }
  });

  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => { ui.tab = btn.dataset.tab; render(); });
  });

  $("#searchInput").addEventListener("input", (event) => {
    ui.search = event.target.value;
    render();
  });

  $("#logoutBtn").addEventListener("click", async () => {
    try { await api("/auth/logout", { method: "POST", noAuth: true }); } catch { /* ignore */ }
    state.user = null;
    state.permissions = [];
    showLogin();
  });

  $("#loginForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const email = $("#loginEmail").value.trim();
    const password = $("#loginPassword").value;
    const errorEl = $("#loginError");
    if (!email || !password) {
      errorEl.hidden = false;
      errorEl.textContent = "Email aur password dono likho.";
      return;
    }
    errorEl.hidden = true;
    const submitBtn = $("#loginSubmit");
    submitBtn.disabled = true;
    submitBtn.textContent = "Signing in…";
    try {
      await api("/auth/login", { method: "POST", body: { email, password }, noAuth: true });
      const me = await api("/auth/me", { noAuth: true });
      applySession(me.user);
      ui.loading = true;
      render();
      showApp();
      await loadAll();
      ui.loading = false;
      render();
    } catch (error) {
      errorEl.hidden = false;
      errorEl.textContent = error.message || "Login nahi hua.";
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Sign in";
    }
  });

  /* ---------- boot ---------- */

  async function boot() {
    try {
      const me = await api("/auth/me", { noAuth: true });
      applySession(me.user);
      ui.loading = true;
      render();
      showApp();
      await loadAll();
      ui.loading = false;
      render();
    } catch {
      showLogin();
    }
  }

  boot();
})();
