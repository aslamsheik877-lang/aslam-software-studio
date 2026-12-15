/* ASLAM Studio — control room (demo data, saved in this browser) */
(() => {
  "use strict";

  const STORAGE_KEY = "aslam-studio-dashboard-v1";

  const ENQUIRY_STATUSES = ["NEW", "QUALIFYING", "DEMO_IN_PROGRESS", "DEMO_READY", "QUOTED", "AWAITING_ADVANCE", "APPROVED", "DECLINED"];
  const QUOTATION_STATUSES = ["DRAFT", "INTERNAL_REVIEW", "APPROVED", "SENT", "ACCEPTED", "DECLINED", "EXPIRED"];
  const ROLES = ["CEO", "COO", "SALES", "DEVELOPER", "QA", "SUPPORT"];
  const PROJECT_TYPES = ["Website", "Mobile app", "Web app", "E-commerce", "AI automation", "Other"];

  const seed = () => ({
    enquiries: [
      {
        id: "e1", name: "Rohit Mehra", company: "Mehra Textiles", email: "rohit@mehratextiles.in", phone: "+91 98200 11223",
        projectType: "E-commerce", status: "NEW", createdAt: daysAgo(0),
        requirements: "We sell sarees wholesale. We need an online store with stock, GST bill and delivery tracking.",
        features: ["Product catalogue", "UPI payments", "GST invoice", "Delivery tracking"],
        notes: []
      },
      {
        id: "e2", name: "Fatima Sheikh", company: "GreenLeaf Clinic", email: "fatima@greenleafclinic.com", phone: "+91 99300 44556",
        projectType: "Web app", status: "QUALIFYING", createdAt: daysAgo(1),
        requirements: "Appointment booking for 3 clinics, doctor timings, SMS reminder to patients and a small billing screen.",
        features: ["Booking calendar", "SMS reminders", "Patient records"],
        notes: [{ body: "Budget 80k-1.2L. Wants it live in 6 weeks.", author: "Aslam Khan", at: daysAgo(1) }]
      },
      {
        id: "e3", name: "Arjun Nair", company: "Nair Logistics", email: "arjun@nairlogistics.co.in", phone: null,
        projectType: "Web app", status: "DEMO_IN_PROGRESS", createdAt: daysAgo(2),
        requirements: "Track our 40 trucks, driver app, and a live map for the office team. Existing Excel sheets must be imported.",
        features: ["Live map", "Driver app", "Excel import"],
        notes: [{ body: "Demo build started. Map screen first, then Excel import.", author: "Aslam Khan", at: daysAgo(1) }]
      },
      {
        id: "e4", name: "Priya Deshmukh", company: "Deshmukh Interiors", email: "priya@deshmukhinteriors.in", phone: "+91 97300 88990",
        projectType: "Website", status: "QUOTED", createdAt: daysAgo(4),
        requirements: "Portfolio website with 30 project photos, contact form and WhatsApp button. Should load fast on mobile.",
        features: ["Gallery", "Contact form", "WhatsApp"],
        notes: [{ body: "Quote sent. Follow up on Friday.", author: "Aslam Khan", at: daysAgo(2) }]
      },
      {
        id: "e5", name: "Imran Qureshi", company: "Qureshi Motors", email: "imran@qureshimotors.in", phone: "+91 99870 12345",
        projectType: "AI automation", status: "AWAITING_ADVANCE", createdAt: daysAgo(6),
        requirements: "An AI helper on WhatsApp to answer spare part price questions and send the lead to our sales team.",
        features: ["WhatsApp bot", "Price lookup", "Lead push"],
        notes: [{ body: "Advance 40% asked. Waiting for payment.", author: "Aslam Khan", at: daysAgo(3) }]
      },
      {
        id: "e6", name: "Sneha Kapoor", company: "Kapoor Academy", email: "sneha@kapooracademy.com", phone: null,
        projectType: "Mobile app", status: "APPROVED", createdAt: daysAgo(9),
        requirements: "Course app for 500 students: video lessons, notes download, test series and fee reminder.",
        features: ["Video lessons", "Test series", "Fee reminder"],
        notes: [{ body: "Advance received. Project started.", author: "Aslam Khan", at: daysAgo(5) }]
      }
    ],
    quotations: [
      { id: "q1", enquiryId: "e2", number: "QT-2026-014", amount: 95000, status: "DRAFT", createdAt: daysAgo(0) },
      { id: "q2", enquiryId: "e3", number: "QT-2026-013", amount: 240000, status: "APPROVED", createdAt: daysAgo(2) },
      { id: "q3", enquiryId: "e4", number: "QT-2026-012", amount: 48000, status: "SENT", createdAt: daysAgo(3) },
      { id: "q4", enquiryId: "e5", number: "QT-2026-011", amount: 165000, status: "SENT", createdAt: daysAgo(5) },
      { id: "q5", enquiryId: "e6", number: "QT-2026-009", amount: 320000, status: "ACCEPTED", createdAt: daysAgo(8) }
    ],
    users: [
      { id: "u1", name: "Aslam Khan", email: "aslam@aslamstudio.in", role: "CEO", status: "ACTIVE" },
      { id: "u2", name: "Nadia Ansari", email: "nadia@aslamstudio.in", role: "COO", status: "ACTIVE" },
      { id: "u3", name: "Vikram Rao", email: "vikram@aslamstudio.in", role: "SALES", status: "ACTIVE" },
      { id: "u4", name: "Sana Ali", email: "sana@aslamstudio.in", role: "DEVELOPER", status: "INACTIVE" }
    ],
    activity: [
      { text: "Demo data loaded", at: daysAgo(0) }
    ]
  });

  function daysAgo(n) {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return d.toISOString();
  }

  let state = load();
  let ui = { tab: "overview", search: "", filter: "ALL" };

  const $ = (sel) => document.querySelector(sel);
  const view = $("#view");

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return seed();
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.enquiries)) return seed();
      return parsed;
    } catch {
      return seed();
    }
  }

  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* ignore */ }
  }

  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const inr = (n) => "₹" + Number(n).toLocaleString("en-IN");
  const label = (s) => s.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  const initials = (name) => name.split(/\s+/).slice(0, 2).map((p) => p[0] || "").join("").toUpperCase();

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

  function logActivity(text) {
    state.activity.unshift({ text, at: new Date().toISOString() });
    state.activity = state.activity.slice(0, 40);
  }

  function enquiryById(id) { return state.enquiries.find((e) => e.id === id); }

  function visibleEnquiries() {
    const q = ui.search.trim().toLowerCase();
    return state.enquiries
      .filter((e) => ui.filter === "ALL" || e.status === ui.filter)
      .filter((e) => !q || [e.name, e.company, e.projectType, e.requirements].join(" ").toLowerCase().includes(q))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }

  function statusClass(s) { return "s-" + s; }

  function statusSelect(value, options, onClass) {
    return `<select class="${onClass}" data-status-select>
      ${options.map((o) => `<option value="${o}"${o === value ? " selected" : ""}>${label(o)}</option>`).join("")}
    </select>`;
  }

  /* ---------- views ---------- */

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
          <div class="hint"><b>${state.enquiries.length}</b> total this month</div>
        </div>
        <div class="stat">
          <div class="label">Open quotations</div>
          <div class="value">${openQuotes.length}</div>
          <div class="hint">Value <b>${inr(openValue)}</b></div>
        </div>
        <div class="stat">
          <div class="label">Team members</div>
          <div class="value">${activeUsers}</div>
          <div class="hint">${state.users.length - activeUsers} inactive</div>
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
            ${recent.map((e) => `
              <div class="item">
                <div class="item-top">
                  <div class="who">
                    <div class="initials">${esc(initials(e.name))}</div>
                    <div>
                      <h3>${esc(e.name)}</h3>
                      <div class="meta">${esc(e.company)}<span class="dot">•</span>${esc(e.projectType)}</div>
                    </div>
                  </div>
                  <span class="status ${statusClass(e.status)}">${label(e.status)}</span>
                </div>
              </div>`).join("")}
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
            ${state.activity.slice(0, 8).map((a) => `
              <div class="act">
                <div class="marker"></div>
                <div class="txt">${esc(a.text)}<span class="time">${timeAgo(a.at)}</span></div>
              </div>`).join("")}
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
          ${list.length ? list.map(enquiryCard).join("") : `<div class="empty">Koi enquiry nahi mili.<br />Filter badlo ya nayi enquiry banao.</div>`}
        </div>
      </div>`;
  }

  function enquiryCard(e) {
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
        ${e.features && e.features.length ? `<div class="tags">${e.features.map((f) => `<span class="tag">${esc(f)}</span>`).join("")}</div>` : ""}

        <div class="item-actions">
          ${statusSelect(e.status, ENQUIRY_STATUSES, "row-select")}
          <button class="ghost small" data-note="${e.id}">Add note</button>
          <button class="ghost small" data-quote="${e.id}">New quotation</button>
          <span class="muted" style="margin-left:auto;font-size:12px">${e.projectType} · ${timeAgo(e.createdAt)}</span>
        </div>

        ${e.notes && e.notes.length ? `
          <div class="notes">
            ${e.notes.map((n) => `<div class="note"><b>${esc(n.author)}</b> · <span class="time">${timeAgo(n.at)}</span><br />${esc(n.body)}</div>`).join("")}
          </div>` : ""}
      </div>`;
  }

  function renderQuotations() {
    const rows = state.quotations
      .map((q) => ({ q, e: enquiryById(q.enquiryId) }))
      .filter(({ q, e }) => {
        const hay = [q.number, e ? e.name : "", e ? e.company : ""].join(" ").toLowerCase();
        const search = ui.search.trim().toLowerCase();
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
              ${rows.length ? rows.map(({ q, e }) => `
                <tr>
                  <td><strong>${esc(q.number)}</strong><br /><span class="muted" style="font-size:12px">${timeAgo(q.createdAt)}</span></td>
                  <td>${esc(e ? e.name : "—")}<br /><span class="muted" style="font-size:12px">${esc(e ? e.company : "")}</span></td>
                  <td class="amount">${inr(q.amount)}</td>
                  <td><span class="status ${statusClass(q.status)}">${label(q.status)}</span></td>
                  <td>${statusSelect(q.status, QUOTATION_STATUSES, "row-select")}</td>
                </tr>`).join("") : `<tr><td colspan="5"><div class="empty">No quotation found.</div></td></tr>`}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  function renderUsers() {
    const search = ui.search.trim().toLowerCase();
    const rows = state.users.filter((u) => !search || [u.name, u.email, u.role].join(" ").toLowerCase().includes(search));

    view.innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <h2>Team</h2>
          <button class="primary" data-add-user>+ Add user</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th></th></tr></thead>
            <tbody>
              ${rows.length ? rows.map((u) => `
                <tr>
                  <td>${esc(u.name)}</td>
                  <td class="muted">${esc(u.email)}</td>
                  <td><span class="tag">${esc(u.role)}</span></td>
                  <td><span class="status ${statusClass(u.status)}">${label(u.status)}</span></td>
                  <td><button class="ghost small" data-toggle-user="${u.id}">${u.status === "ACTIVE" ? "Disable" : "Enable"}</button></td>
                </tr>`).join("") : `<tr><td colspan="5"><div class="empty">No user found.</div></td></tr>`}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  function render() {
    const titles = {
      overview: ["Overview", "Aaj ka studio status, ek jagah."],
      enquiries: ["Enquiries", "Customer enquiries dekho, status badlo, note likho."],
      quotations: ["Quotations", "Quotation banao aur status aage badhao."],
      users: ["Team", "Users aur unke roles."]
    };
    $("#pageTitle").textContent = titles[ui.tab][0];
    $("#pageSub").textContent = titles[ui.tab][1];
    $("#navEnquiryCount").textContent = state.enquiries.filter((e) => e.status === "NEW").length;

    document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.tab === ui.tab));

    if (ui.tab === "overview") renderOverview();
    else if (ui.tab === "enquiries") renderEnquiries();
    else if (ui.tab === "quotations") renderQuotations();
    else renderUsers();

    save();
  }

  /* ---------- modal ---------- */

  const modal = $("#modal");
  const modalFields = $("#modalFields");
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
          <select id="f-${f.name}" name="${f.name}">${f.options.map((o) => `<option value="${esc(o)}"${o === f.value ? " selected" : ""}>${esc(label(o))}</option>`).join("")}</select></div>`;
      }
      return `<div class="field"><label for="f-${f.name}">${esc(f.label)}</label>
        <input id="f-${f.name}" name="${f.name}" type="${f.type || "text"}" value="${esc(f.value || "")}" placeholder="${esc(f.placeholder || "")}" /></div>`;
    }).join("");
    onSave = submit;
    modal.showModal();
    const first = modalFields.querySelector("input, textarea, select");
    if (first) first.focus();
  }

  $("#modalForm").addEventListener("submit", (event) => {
    const value = event.submitter ? event.submitter.value : "cancel";
    if (value !== "save") return;
    const data = {};
    modalFields.querySelectorAll("input, textarea, select").forEach((el) => { data[el.name] = el.value; });
    const result = onSave ? onSave(data) : null;
    if (result === false) {
      event.preventDefault();
      modal.showModal();
    }
  });

  /* ---------- actions ---------- */

  document.addEventListener("change", (event) => {
    const select = event.target.closest("[data-status-select]");
    if (!select) return;

    const card = select.closest("[data-enquiry]");
    if (card) {
      const e = enquiryById(card.dataset.enquiry);
      if (!e) return;
      const from = e.status;
      e.status = select.value;
      logActivity(`<b>${esc(e.name)}</b> ka status ${label(from)} → ${label(select.value)}`);
      toast(`${e.name}: ${label(select.value)}`);
      render();
      return;
    }

    const row = select.closest("tr");
    if (row) {
      const number = row.querySelector("strong")?.textContent || "";
      const q = state.quotations.find((x) => x.number === number);
      if (!q) return;
      const from = q.status;
      q.status = select.value;
      logActivity(`Quotation <b>${esc(q.number)}</b> ${label(from)} → ${label(select.value)}`);
      toast(`${q.number}: ${label(select.value)}`);
      render();
    }
  });

  $("#newEnquiryBtn").addEventListener("click", () => {
    openModal({
      title: "New enquiry",
      hint: "Customer ki detail bharo. Ye demo me sirf is browser me save hoti hai.",
      saveLabel: "Create",
      fields: [
        { name: "name", label: "Customer name", placeholder: "Full name" },
        { name: "company", label: "Company" },
        { name: "email", label: "Email", type: "email" },
        { name: "projectType", label: "Project type", type: "select", options: PROJECT_TYPES, value: "Website" },
        { name: "requirements", label: "Requirements (20+ characters)", type: "textarea", placeholder: "Kya banana hai?" }
      ],
      submit: (data) => {
        if (!data.name || data.name.trim().length < 2) { toast("Name likho.", true); return false; }
        if (!data.email || !data.email.includes("@")) { toast("Valid email likho.", true); return false; }
        if (!data.requirements || data.requirements.trim().length < 20) { toast("Requirements me kam se kam 20 characters likho.", true); return false; }
        state.enquiries.unshift({
          id: "e" + Date.now(), name: data.name.trim(), company: data.company.trim(),
          email: data.email.trim(), phone: null, projectType: data.projectType,
          requirements: data.requirements.trim(), features: [], status: "NEW",
          createdAt: new Date().toISOString(), notes: []
        });
        logActivity(`Nayi enquiry: <b>${esc(data.name.trim())}</b>`);
        toast("Enquiry add hui.");
        render();
        return true;
      }
    });
  });

  view.addEventListener("click", (event) => {
    const target = event.target.closest("button, [data-tab]");

    if (target?.dataset.tab) { ui.tab = target.dataset.tab; render(); return; }

    const filter = event.target.closest("[data-filter]");
    if (filter) { ui.filter = filter.dataset.filter; render(); return; }

    const noteBtn = event.target.closest("[data-note]");
    if (noteBtn) {
      const e = enquiryById(noteBtn.dataset.note);
      openModal({
        title: "Internal note", hint: `Customer: ${e ? e.name : ""}. Ye note customer ko nahi dikhta.`,
        saveLabel: "Add note",
        fields: [{ name: "body", label: "Note", type: "textarea", placeholder: "Kya baat hui?" }],
        submit: (data) => {
          if (!data.body || !data.body.trim()) { toast("Note khali hai.", true); return false; }
          e.notes.unshift({ body: data.body.trim(), author: "Aslam Khan", at: new Date().toISOString() });
          logActivity(`<b>${esc(e.name)}</b> par note juda`);
          toast("Note add hua.");
          render();
          return true;
        }
      });
      return;
    }

    const quoteBtn = event.target.closest("[data-quote]");
    if (quoteBtn) {
      const e = enquiryById(quoteBtn.dataset.quote);
      openModal({
        title: "New quotation", hint: `Customer: ${e ? e.name : ""}`,
        saveLabel: "Create quote",
        fields: [
          { name: "amount", label: "Amount (₹)", type: "number", placeholder: "50000" },
          { name: "status", label: "Status", type: "select", options: QUOTATION_STATUSES, value: "DRAFT" }
        ],
        submit: (data) => {
          const amount = Number(data.amount);
          if (!amount || amount <= 0) { toast("Sahi amount likho.", true); return false; }
          const nextNumber = "QT-2026-" + String(15 + state.quotations.length).padStart(3, "0");
          state.quotations.unshift({
            id: "q" + Date.now(), enquiryId: e.id, number: nextNumber,
            amount, status: data.status, createdAt: new Date().toISOString()
          });
          if (e.status !== "QUOTED" && e.status !== "APPROVED") e.status = "QUOTED";
          logActivity(`Quotation <b>${nextNumber}</b> bana (${inr(amount)})`);
          toast("Quotation add hui.");
          render();
          return true;
        }
      });
      return;
    }

    if (event.target.closest("[data-add-user]")) {
      openModal({
        title: "Add user", hint: "Naya user aur uska role.",
        saveLabel: "Add user",
        fields: [
          { name: "name", label: "Full name" },
          { name: "email", label: "Email", type: "email" },
          { name: "role", label: "Role", type: "select", options: ROLES, value: "SALES" }
        ],
        submit: (data) => {
          if (!data.name || !data.name.trim()) { toast("Name likho.", true); return false; }
          if (!data.email || !data.email.includes("@")) { toast("Valid email likho.", true); return false; }
          state.users.push({ id: "u" + Date.now(), name: data.name.trim(), email: data.email.trim(), role: data.role, status: "ACTIVE" });
          logActivity(`User <b>${esc(data.name.trim())}</b> add hua (${esc(data.role)})`);
          toast("User add hua.");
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
      u.status = u.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
      logActivity(`<b>${esc(u.name)}</b> ab ${label(u.status)}`);
      toast(`${u.name}: ${label(u.status)}`);
      render();
    }
  });

  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => { ui.tab = btn.dataset.tab; render(); });
  });

  $("#searchInput").addEventListener("input", (event) => {
    ui.search = event.target.value;
    render();
  });

  $("#resetBtn").addEventListener("click", () => {
    state = seed();
    save();
    toast("Demo data reset ho gaya.");
    render();
  });

  render();
})();
