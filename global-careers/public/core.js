import { LANGUAGES, LANG_CODES, RTL_LANGS, translate, errorText } from './i18n.js';
import { icon, bookmarkIcon } from './icons.js';

export const TOKEN_KEY = 'ah_token';
const LANG_KEY = 'ah_lang';
const BILLING_KEY = 'ah_billing';

export const app = document.getElementById('app');
export const modalRoot = document.getElementById('modal-root');

function initialLang() {
  const stored = localStorage.getItem(LANG_KEY);
  if (LANG_CODES.includes(stored)) return stored;
  const nav = String(navigator.language || 'en').slice(0, 2).toLowerCase();
  return LANG_CODES.includes(nav) ? nav : 'en';
}

export const state = {
  lang: initialLang(),
  me: null,
  meta: null,
  route: parseHash(),
  menuOpen: false,
  homeCatsAll: false,
  plansBilling: localStorage.getItem(BILLING_KEY) === 'yearly' ? 'yearly' : 'monthly',
  pendingScroll: null,
  viewJob: null,
};

export function parseHash(hash = location.hash) {
  const raw = String(hash || '').replace(/^#/, '') || '/';
  const [pathPart, qs = ''] = raw.split('?');
  const parts = pathPart.split('/').filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
  const query = {};
  for (const [k, v] of new URLSearchParams(qs)) query[k] = v;
  return { path: '/' + parts.join('/'), parts, query, raw };
}

export function t(key, params) {
  return translate(state.lang, key, params);
}

export function errText(err) {
  return errorText(state.lang, err);
}

export function applyLangDom() {
  document.documentElement.lang = state.lang;
  document.documentElement.dir = RTL_LANGS.has(state.lang) ? 'rtl' : 'ltr';
}

export function setLang(code) {
  if (!LANG_CODES.includes(code)) return;
  state.lang = code;
  localStorage.setItem(LANG_KEY, code);
  applyLangDom();
  if (state.me) {
    state.me.language = code;
    api('/me', { method: 'PATCH', body: { language: code } }).catch(() => {});
  }
}

export async function api(path, { method = 'GET', body } = {}) {
  const headers = { Accept: 'application/json' };
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch('/api' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw { error: 'network_error' };
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    if (res.status === 401 && token && !path.startsWith('/auth/')) {
      localStorage.removeItem(TOKEN_KEY);
      state.me = null;
    }
    throw data || { error: 'server_error' };
  }
  return data;
}

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

export function qs(params) {
  const clean = {};
  for (const [k, v] of Object.entries(params || {})) if (v !== '' && v != null) clean[k] = v;
  const s = new URLSearchParams(clean).toString();
  return s ? `?${s}` : '';
}

const LOCALES = { en: 'en-GB', ar: 'ar', hi: 'hi-IN', ur: 'ur-PK', es: 'es-ES', fr: 'fr-FR', zh: 'zh-CN', ja: 'ja-JP' };
export function locale() {
  return LOCALES[state.lang] || 'en-GB';
}

export function fmtMoney(amount, currency) {
  if (amount == null) return '';
  try {
    return new Intl.NumberFormat(locale(), {
      style: 'currency', currency: currency || 'USD', maximumFractionDigits: 0, notation: 'compact', currencyDisplay: 'narrowSymbol',
    }).format(amount);
  } catch {
    return `${currency || ''} ${amount}`.trim();
  }
}

export function formatSalary(job) {
  if (job.salaryMin == null || job.salaryMax == null) return t('salary_na');
  const period = job.salaryPeriod === 'month' ? t('per_month') : t('per_year');
  return `${fmtMoney(job.salaryMin, job.currency)} – ${fmtMoney(job.salaryMax, job.currency)} ${period}`;
}

export function formatDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', year: 'numeric' }).format(d);
}

export function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function categoryMeta(name) {
  return state.meta?.categories?.find((c) => c.name === name) || { name, icon: 'briefcase', tone: 'blue' };
}

export function modeLabel(mode) {
  return ({ onsite: 'mode_onsite', hybrid: 'mode_hybrid', remote: 'mode_remote' }[mode] && t({ onsite: 'mode_onsite', hybrid: 'mode_hybrid', remote: 'mode_remote' }[mode])) || mode;
}

export function typeLabel(type) {
  const key = { 'full-time': 'type_full_time', 'part-time': 'type_part_time', contract: 'type_contract', freelance: 'type_freelance', internship: 'type_internship' }[type];
  return key ? t(key) : type;
}

export function statusLabel(status) {
  const key = `st_${status}`;
  const label = t(key);
  return label === key ? status : label;
}

export function roleLabel(role) {
  return t({ seeker: 'role_seeker', employer: 'role_employer', recruiter: 'role_recruiter' }[role] || 'role_seeker');
}

export function planKeyForRole(role) {
  return role === 'seeker' ? 'seeker' : 'hiring';
}

export function planName(plan) {
  return t(plan === 'seeker' ? 'seeker_name' : 'hiring_name');
}

export function profileCompleteness(user) {
  if (!user) return 0;
  const parts = [
    [Boolean(user.headline), 15], [Boolean(user.bio), 15], [(user.skills || []).length > 0, 20],
    [Boolean(user.desiredRoles), 15], [Boolean(user.country), 10], [user.desiredSalary != null, 10],
    [Boolean(user.workPref) && user.workPref !== 'any', 5], [Boolean(user.openToWork), 10],
  ];
  return parts.reduce((sum, [ok, weight]) => sum + (ok ? weight : 0), 0);
}

export function selected(a, b) {
  return a === b ? ' selected' : '';
}

export function checked(flag) {
  return flag ? ' checked' : '';
}

export function companyLogo(job, cls = '') {
  const tone = ['blue', 'coral', 'mint', 'violet', 'yellow', 'pink', 'sky', 'lime'].includes(job.companyTone) ? job.companyTone : 'mint';
  return `<div class="company-logo tone-${tone} ${cls}" aria-hidden="true">${esc(initials(job.company))}</div>`;
}

export function saveButton(job) {
  return `<button class="icon-btn save-btn${job.saved ? ' is-saved' : ''}" type="button" data-action="toggle-save" data-id="${job.id}" aria-pressed="${job.saved ? 'true' : 'false'}" aria-label="${esc(job.saved ? t('unsave_job') : t('save_job'))}" title="${esc(job.saved ? t('unsave_job') : t('save_job'))}">${bookmarkIcon(Boolean(job.saved))}</button>`;
}

export function jobCard(job) {
  const cat = categoryMeta(job.category);
  const match = job.matchScore != null ? `<span class="match-pill">${icon('sparkles', 14)} ${esc(t('match', { n: job.matchScore }))}</span>` : '';
  const applied = job.applied ? `<span class="applied-pill">${icon('check', 14)} ${esc(t('applied'))}</span>` : '';
  return `<article class="job-card">
    <div class="job-card-head">
      ${companyLogo(job)}
      <div class="job-card-co">
        <span class="company-name">${esc(job.company)}</span>
        <span class="job-loc">${icon('mapPin', 13)} ${esc(job.city)}, ${esc(job.country)}</span>
      </div>
      ${saveButton(job)}
    </div>
    <h3 class="job-title"><a href="#/job/${job.id}">${esc(job.title)}</a></h3>
    <div class="chip-row">
      <span class="chip chip-cat tone-${cat.tone}">${icon(cat.icon, 13)} ${esc(job.category)}</span>
      <span class="chip">${esc(modeLabel(job.workMode))}</span>
      <span class="chip">${esc(typeLabel(job.jobType))}</span>
      ${job.source ? `<span class="chip chip-source">${esc(t('via_source', { source: job.source }))}</span>` : ''}
    </div>
    <div class="job-card-foot">
      <span class="salary">${esc(formatSalary(job))}</span>
      <span class="job-badges">${applied}${match}</span>
    </div>
  </article>`;
}

export function lockBanner(data, context = 'jobs') {
  if (!data?.locked) return '';
  let text;
  let cta;
  let href;
  if (context === 'talent') {
    text = t('talent_lock_free', { shown: data.visible, total: data.total });
    cta = t('talent_lock_cta');
    href = '#/plans';
  } else if (data.tier === 'visitor') {
    text = t('lock_join', { n: data.total });
    cta = t('lock_cta_join');
    href = '#/signup?role=seeker';
  } else if (data.tier === 'free') {
    text = t('lock_free', { shown: data.visible, total: data.total });
    cta = t('lock_cta_premium');
    href = '#/plans';
  } else {
    text = t('lock_trial', { shown: data.visible, total: data.total });
    cta = t('lock_cta_trial');
    href = '#/signup?role=seeker';
  }
  return `<div class="lock-banner">
    <span class="lock-badge">${icon('lock', 18)}</span>
    <p>${esc(text)}</p>
    <a class="btn btn-dark btn-sm" href="${href}">${esc(cta)} ${icon('arrowRight', 15)}</a>
  </div>`;
}

export function passBanner(user = state.me) {
  if (!user?.plan) return '';
  const { tier, daysLeft } = user.plan;
  if (tier === 'launch') {
    return `<section class="pass-banner pass-launch">
      <span class="pass-art">${icon('zap', 24)}</span>
      <div class="pass-copy"><strong>${esc(t('pass_launch'))}</strong><p>${esc(t('pass_launch_desc', { n: daysLeft }))}</p></div>
      <a class="btn btn-dark btn-sm" href="#/plans">${esc(t('pass_cta'))} ${icon('arrowRight', 15)}</a>
    </section>`;
  }
  if (tier === 'premium') {
    return `<section class="pass-banner pass-premium">
      <span class="pass-art">${icon('sparkles', 24)}</span>
      <div class="pass-copy"><strong>${esc(t('pass_premium'))}</strong><p>${esc(t('pass_premium_desc', { n: daysLeft }))}</p></div>
      <a class="btn btn-dark btn-sm" href="#/plans">${esc(t('pass_cta'))} ${icon('arrowRight', 15)}</a>
    </section>`;
  }
  return `<section class="pass-banner pass-free">
    <span class="pass-art">${icon('clock', 24)}</span>
    <div class="pass-copy"><strong>${esc(t('pass_free'))}</strong><p>${esc(t('pass_free_desc'))}</p></div>
    <a class="btn btn-dark btn-sm" href="#/plans">${esc(t('pass_cta'))} ${icon('arrowRight', 15)}</a>
  </section>`;
}

export function emptyState(iconName, title, sub, ctaHtml = '') {
  return `<div class="empty-state">
    <span class="empty-icon">${icon(iconName, 28)}</span>
    <h3>${esc(title)}</h3>
    <p>${esc(sub)}</p>
    ${ctaHtml}
  </div>`;
}

export function notice(iconName, text, ctaLabel, ctaHref) {
  return `<div class="empty-state notice-card">
    <span class="empty-icon">${icon(iconName, 28)}</span>
    <p>${esc(text)}</p>
    <a class="btn btn-primary" href="${ctaHref}">${esc(ctaLabel)} ${icon('arrowRight', 16)}</a>
  </div>`;
}

export function loadingView() {
  return `<div class="page-loading"><span class="spinner" aria-hidden="true"></span><p>${esc(t('loading'))}</p></div>`;
}

const RETRY_SVG = '<svg class="icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5"/></svg>';

export function errorView(err) {
  return `<div class="page-loading error-view">
    <span class="empty-icon">${icon('info', 28)}</span>
    <h2>${esc(errText(err))}</h2>
    <button class="btn btn-primary" type="button" data-action="retry">${RETRY_SVG} ${esc(t('retry'))}</button>
  </div>`;
}

export function statusPill(status) {
  return `<span class="status-pill status-${esc(status)}">${esc(statusLabel(status))}</span>`;
}

export function renderDescription(text) {
  const lines = String(text || '').split(/\r?\n/);
  let html = '';
  let inList = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (line.startsWith('• ') || line.startsWith('- ')) {
      if (!inList) { html += '<ul class="desc-list">'; inList = true; }
      html += `<li>${esc(line.slice(2))}</li>`;
      continue;
    }
    if (inList) { html += '</ul>'; inList = false; }
    if (!line) continue;
    if (line.length < 50 && !/[.!?:]$/.test(line)) html += `<h4 class="desc-heading">${esc(line)}</h4>`;
    else html += `<p>${esc(line)}</p>`;
  }
  if (inList) html += '</ul>';
  return html;
}

// ---------- Toast and modal ----------

export function toast(message, type = 'success') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.innerHTML = `${icon(type === 'error' ? 'info' : 'checkCircle', 18)}<span>${esc(message)}</span>`;
  root.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 250);
  }, 3800);
}

export function openModal(html) {
  if (!modalRoot) return null;
  modalRoot.innerHTML = `<dialog class="modal">${html}</dialog>`;
  const dlg = modalRoot.querySelector('dialog');
  if (!dlg) return null;
  dlg.addEventListener('click', (e) => { if (e.target === dlg) closeModal(); });
  dlg.addEventListener('close', () => { if (modalRoot.contains(dlg)) modalRoot.innerHTML = ''; });
  dlg.showModal();
  const focusEl = dlg.querySelector('[autofocus], textarea, input:not([type="hidden"]), select');
  if (focusEl) setTimeout(() => focusEl.focus(), 30);
  return dlg;
}

export function closeModal() {
  const dlg = modalRoot?.querySelector('dialog');
  if (!dlg) return;
  dlg.close();
  if (modalRoot.contains(dlg)) modalRoot.innerHTML = '';
}

export { LANGUAGES };
