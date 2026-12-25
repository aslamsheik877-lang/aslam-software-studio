import {
  LANGUAGES, state, t, api, esc, applyLangDom, setLang, errText, TOKEN_KEY, app,
  loadingView, errorView, toast, openModal, closeModal, parseHash, qs, initials, notice, statusLabel,
} from './core.js';
import { icon, logoMark, bookmarkIcon } from './icons.js';
import { initChat } from './chat.js';
import { homePage, jobsPage, jobPage, loginPage, signupPage, notFoundPage, applyModalHtml } from './pages-public.js';
import {
  dashboardPage, savedPage, applicationsPage, talentPage, postPage, profilePage, plansPage, adminPage,
  applicantsModalHtml, upgradeModalHtml, supportModalHtml, BILLING_KEY,
} from './pages-app.js';

const PROTECTED = new Set(['/dashboard', '/saved', '/applications', '/talent', '/post', '/profile', '/admin']);
const SEEKER_ONLY = new Set(['/saved', '/applications']);
const HIRING_ONLY = new Set(['/post', '/talent']);
const AUTH_PAGES = new Set(['/login', '/signup']);
let renderSeq = 0;

// ---------- Shell ----------

function langSelect() {
  return `<span class="lang-select-wrap">${icon('globe', 15)}<select class="lang-select" data-lang-select aria-label="${esc(t('language'))}">${LANGUAGES.map((l) => `<option value="${l.code}"${l.code === state.lang ? ' selected' : ''}>${esc(l.native)}</option>`).join('')}</select>${icon('chevronDown', 13)}</span>`;
}

function navLinks() {
  const links = [{ href: '#/jobs', label: 'nav_jobs', key: 'jobs' }];
  if (!state.me) {
    links.push({ href: '#/', label: 'nav_employers', scroll: 'employers', key: 'employers' });
    links.push({ href: '#/plans', label: 'nav_pricing', key: 'plans' });
  } else {
    links.push({ href: '#/dashboard', label: 'nav_dashboard', key: 'dashboard' });
    if (['employer', 'recruiter'].includes(state.me.role)) {
      links.push({ href: '#/post', label: 'nav_post', key: 'post' });
      links.push({ href: '#/talent', label: 'nav_talent', key: 'talent' });
    } else {
      links.push({ href: '#/applications', label: 'bottom_apps', key: 'applications' });
    }
    links.push({ href: '#/plans', label: 'nav_pricing', key: 'plans' });
    if (state.me.isOwner) links.push({ href: '#/admin', label: 'nav_admin', key: 'admin' });
  }
  return links;
}

function isActive(key, route) {
  if (key === 'jobs') return route.path === '/jobs' || route.path.startsWith('/job/');
  if (key === 'applications') return route.path === '/applications';
  return route.path === `/${key}`;
}

function brand() {
  return `<a class="brand" href="#/" aria-label="AtlasHire">${logoMark(38)}<span class="brand-word">Atlas<span>Hire</span></span></a>`;
}

function renderHeader(route) {
  const links = navLinks();
  const navHtml = links.map((l) => {
    const cls = isActive(l.key, route) ? ' is-active' : '';
    const attrs = l.scroll ? ` data-scroll="${l.scroll}"` : '';
    return `<a class="nav-link${cls}" href="${l.href}"${attrs}>${esc(t(l.label))}</a>`;
  }).join('');

  const menuLinks = links.map((l) => {
    const attrs = l.scroll ? ` data-scroll="${l.scroll}"` : '';
    return `<a class="mobile-link${isActive(l.key, route) ? ' is-active' : ''}" href="${l.href}"${attrs}>${esc(t(l.label))} ${icon('arrowRight', 16, 'flip-rtl')}</a>`;
  }).join('');

  return `<header class="site-header">
    <div class="container header-inner">
      ${brand()}
      <nav class="desktop-nav" aria-label="Main">${navHtml}</nav>
      <div class="header-actions">
        ${langSelect()}
        ${state.me
          ? `<a class="avatar-btn" href="#/profile" title="${esc(state.me.name)}" aria-label="${esc(t('nav_profile'))}">${esc(initials(state.me.name))}</a>`
          : `<a class="btn btn-ghost btn-sm header-signin" href="#/login">${esc(t('nav_signin'))}</a><a class="btn btn-primary btn-sm header-join" href="#/signup">${esc(t('nav_join'))}</a>`}
        <button class="menu-toggle" type="button" data-action="toggle-menu" aria-expanded="${state.menuOpen}" aria-label="${esc(t('nav_jobs'))}">${icon(state.menuOpen ? 'x' : 'menu', 22)}</button>
      </div>
    </div>
    ${state.menuOpen ? `<div class="mobile-menu"><div class="container">
      <nav class="mobile-nav" aria-label="Mobile">${menuLinks}</nav>
      <div class="mobile-menu-actions">
        ${state.me
          ? `<span class="mobile-user">${icon('user', 16)} ${esc(state.me.name)}</span><a class="btn btn-outline btn-block" href="#/profile">${esc(t('nav_profile'))}</a>`
          : `<a class="btn btn-ghost" href="#/login">${esc(t('nav_signin'))}</a><a class="btn btn-primary" href="#/signup">${esc(t('nav_join'))}</a>`}
      </div>
    </div></div>` : ''}
  </header>`;
}

function renderFooter() {
  return `<footer class="site-footer">
    <div class="container footer-grid">
      <div class="footer-brand">
        ${brand()}
        <p>${esc(t('cta_sub'))}</p>
        <span class="footer-tag">${esc(t('tagline'))}</span>
      </div>
      <div class="footer-col">
        <h4>${esc(t('nav_jobs'))}</h4>
        <a href="#/jobs">${esc(t('jobs_all'))}</a>
        <a href="#/jobs?mode=remote">${esc(t('pop_remote'))}</a>
        <a href="#/jobs?sort=newest">${esc(t('sort_newest'))}</a>
        <a href="#/plans">${esc(t('nav_pricing'))}</a>
      </div>
      <div class="footer-col">
        <h4>${esc(t('nav_employers'))}</h4>
        <a href="#/signup?role=employer">${esc(t('employer_cta'))}</a>
        <a href="#/signup?role=recruiter">${esc(t('recruiter_cta'))}</a>
        <a href="#/signup?role=seeker">${esc(t('seeker_cta'))}</a>
      </div>
      <div class="footer-note">
        <span class="footer-note-icon">${icon('info', 18)}</span>
        <p>${esc(t('footer_note'))}</p>
      </div>
    </div>
    <div class="container footer-bottom">
      <span>© ${new Date().getFullYear()} ${esc(t('footer_rights'))}</span>
      <button class="footer-help" type="button" data-action="open-support">${icon('headset', 15)} ${esc(t('support_title'))}</button>
      <span>${icon('globe', 15)} AtlasHire · ${esc(t('stat_languages'))}: ${LANGUAGES.length}</span>
    </div>
  </footer>`;
}

function renderBottomNav(route) {
  if (!state.me) return '';
  const items = state.me.role === 'seeker'
    ? [
        { href: '#/jobs', label: 'bottom_jobs', iconName: 'briefcase', key: 'jobs' },
        { href: '#/saved', label: 'bottom_saved', iconName: 'bookmark', key: 'saved' },
        { href: '#/applications', label: 'bottom_apps', iconName: 'fileText', key: 'applications' },
        { href: '#/profile', label: 'bottom_profile', iconName: 'user', key: 'profile' },
      ]
    : [
        { href: '#/jobs', label: 'bottom_jobs', iconName: 'briefcase', key: 'jobs' },
        { href: '#/dashboard', label: 'nav_dashboard', iconName: 'sparkles', key: 'dashboard' },
        { href: '#/post', label: 'nav_post', iconName: 'plus', key: 'post' },
        { href: '#/talent', label: 'bottom_talent', iconName: 'users', key: 'talent' },
        { href: '#/profile', label: 'bottom_profile', iconName: 'user', key: 'profile' },
      ];
  return `<nav class="bottom-nav" aria-label="Shortcuts">${items.map((it) => `<a class="bottom-link${isActive(it.key, route) ? ' is-active' : ''}" href="${it.href}">${icon(it.iconName, 21)}<span>${esc(t(it.label))}</span></a>`).join('')}</nav>`;
}

function shell(inner, bare, route) {
  const showNav = Boolean(state.me) && !bare;
  document.body.classList.toggle('has-bottom-nav', showNav);
  return `${renderHeader(route)}<main id="main-content" class="site-main">${inner}</main>${bare ? '' : renderFooter()}${showNav ? renderBottomNav(route) : ''}`;
}

// ---------- Router ----------

function roleNotice(textKey, iconName) {
  return { html: `<div class="container page-wrap">${notice(iconName, t(textKey), t('nav_dashboard'), '#/dashboard')}</div>` };
}

async function routePage(route) {
  switch (route.path) {
    case '/': return homePage();
    case '/jobs': return jobsPage();
    case '/login': return loginPage();
    case '/signup': return signupPage();
    case '/dashboard': return dashboardPage();
    case '/saved': return savedPage();
    case '/applications': return applicationsPage();
    case '/talent': return talentPage();
    case '/post': return postPage();
    case '/profile': return profilePage();
    case '/plans': return plansPage();
    case '/admin': return adminPage();
    default:
      if (/^\/job\/[^/]+$/.test(route.path)) return jobPage();
      return notFoundPage();
  }
}

function updateTitle(route) {
  const names = {
    '/': 'AtlasHire', '/jobs': t('nav_jobs'), '/login': t('nav_signin'), '/signup': t('nav_join'),
    '/dashboard': t('nav_dashboard'), '/saved': t('saved_title'), '/applications': t('apps_title'),
    '/talent': t('talent_title'), '/post': t('post_role'), '/profile': t('profile_title'),
    '/plans': t('nav_pricing'), '/admin': t('nav_admin'),
  };
  let title = names[route.path] || (route.path.startsWith('/job/') ? t('about_role') : 'AtlasHire');
  document.title = route.path === '/' ? 'AtlasHire — Work without borders.' : `${title} · AtlasHire`;
}

async function render(opts = {}) {
  const seq = ++renderSeq;
  applyLangDom();
  const route = (state.route = parseHash());
  const bare = AUTH_PAGES.has(route.path);
  const isHome = route.path === '/';

  if (bare && state.me) {
    location.hash = '#/dashboard';
    return;
  }
  if (PROTECTED.has(route.path) && !state.me) {
    const next = encodeURIComponent(location.hash || '#/dashboard');
    location.hash = `#/login?next=${next}`;
    return;
  }

  const keepY = opts.keepScroll ? window.scrollY : null;
  if (!opts.keepScroll) {
    app.innerHTML = shell(loadingView(), bare, route);
    window.scrollTo(0, 0);
  }

  let pagePromise;
  if (SEEKER_ONLY.has(route.path) && state.me.role !== 'seeker') pagePromise = Promise.resolve(roleNotice('err_seeker_only', 'briefcase'));
  else if (HIRING_ONLY.has(route.path) && !['employer', 'recruiter'].includes(state.me.role)) pagePromise = Promise.resolve(roleNotice('err_employer_only', 'building'));
  else if (route.path === '/admin' && !state.me.isOwner) pagePromise = Promise.resolve(roleNotice('err_forbidden', 'lock'));
  else pagePromise = routePage(route);

  let result;
  try {
    result = await pagePromise;
  } catch (err) {
    if (seq !== renderSeq) return;
    app.innerHTML = shell(errorView(err), bare, route);
    if (keepY != null) window.scrollTo(0, keepY);
    updateTitle(route);
    return;
  }
  if (seq !== renderSeq) return;
  app.innerHTML = shell(result.html, bare, route);
  if (keepY != null) window.scrollTo(0, keepY);
  else window.scrollTo(0, 0);
  updateTitle(route);
  if (isHome && state.pendingScroll) {
    const id = state.pendingScroll;
    state.pendingScroll = null;
    requestAnimationFrame(() => {
      const el = document.getElementById(id);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }
}

// ---------- Event handlers ----------

function updateSaveButton(btn, saved) {
  btn.classList.toggle('is-saved', saved);
  btn.setAttribute('aria-pressed', saved ? 'true' : 'false');
  const label = saved ? t('unsave_job') : t('save_job');
  btn.setAttribute('aria-label', label);
  btn.setAttribute('title', label);
  btn.innerHTML = bookmarkIcon(saved);
}

async function copyCurrentLink() {
  try {
    await navigator.clipboard.writeText(location.href);
    toast(t('copied'));
  } catch {
    const ta = document.createElement('textarea');
    ta.value = location.href;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); toast(t('copied')); } catch { toast(t('err_generic'), 'error'); }
    ta.remove();
  }
}

async function onClick(e) {
  const scrollEl = e.target.closest('[data-scroll]');
  if (scrollEl) {
    e.preventDefault();
    state.menuOpen = false;
    state.pendingScroll = scrollEl.dataset.scroll;
    if (state.route.path === '/') render({ keepScroll: true });
    else location.hash = '#/';
    return;
  }

  const link = e.target.closest('a[href^="#/"]');
  if (link) {
    const wasMenu = state.menuOpen;
    state.menuOpen = false;
    if (link.getAttribute('href') === location.hash) {
      e.preventDefault();
      if (wasMenu) render({ keepScroll: true });
    }
    return;
  }

  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;

  if (action === 'toggle-menu') {
    state.menuOpen = !state.menuOpen;
    render({ keepScroll: true });
    return;
  }
  if (action === 'toggle-cats') {
    state.homeCatsAll = !state.homeCatsAll;
    render({ keepScroll: true });
    return;
  }
  if (action === 'retry') {
    render({ keepScroll: true });
    return;
  }
  if (action === 'close-modal') {
    closeModal();
    return;
  }
  if (action === 'copy-link') {
    copyCurrentLink();
    return;
  }
  if (action === 'set-billing') {
    state.plansBilling = btn.dataset.billing === 'yearly' ? 'yearly' : 'monthly';
    localStorage.setItem(BILLING_KEY, state.plansBilling);
    render({ keepScroll: true });
    return;
  }
  if (action === 'toggle-save') {
    if (!state.me) {
      toast(t('err_unauthorized'), 'error');
      location.hash = `#/login?next=${encodeURIComponent(location.hash || '#/jobs')}`;
      return;
    }
    const id = btn.dataset.id;
    const wasSaved = btn.classList.contains('is-saved');
    btn.disabled = true;
    try {
      const res = await api(`/jobs/${id}/save`, { method: wasSaved ? 'DELETE' : 'POST' });
      document.querySelectorAll(`[data-action="toggle-save"][data-id="${id}"]`).forEach((el) => updateSaveButton(el, Boolean(res.saved)));
      if (state.viewJob && String(state.viewJob.id) === String(id)) state.viewJob.saved = Boolean(res.saved);
    } catch (err) {
      toast(errText(err), 'error');
    } finally {
      btn.disabled = false;
    }
    return;
  }
  if (action === 'open-apply') {
    const job = state.viewJob;
    if (!job || String(job.id) !== String(btn.dataset.id)) return;
    openModal(applyModalHtml(job));
    return;
  }
  if (action === 'open-upgrade') {
    openModal(upgradeModalHtml(btn.dataset.plan, btn.dataset.billing));
    return;
  }
  if (action === 'open-support') {
    if (!state.me) {
      toast(t('err_unauthorized'), 'error');
      location.hash = `#/login?next=${encodeURIComponent(location.hash || '#/dashboard')}`;
      return;
    }
    let messages = [];
    try {
      const data = await api('/me/messages');
      messages = data.messages || [];
    } catch { /* the form still works without history */ }
    openModal(supportModalHtml(messages));
    return;
  }
  if (action === 'signout') {
    btn.disabled = true;
    try { await api('/auth/logout', { method: 'POST' }); } catch { /* local sign-out still proceeds */ }
    localStorage.removeItem(TOKEN_KEY);
    state.me = null;
    state.menuOpen = false;
    if (!location.hash || location.hash === '#/') await render();
    else location.hash = '#/';
    return;
  }
  if (action === 'view-applicants') {
    btn.disabled = true;
    try {
      const data = await api(`/jobs/${btn.dataset.id}/applicants`);
      openModal(applicantsModalHtml(data));
    } catch (err) {
      console.error('view-applicants failed', err);
      toast(errText(err), 'error');
      btn.disabled = false;
    }
    return;
  }
  if (action === 'toggle-job-status') {
    btn.disabled = true;
    try {
      await api(`/jobs/${btn.dataset.id}`, { method: 'PATCH', body: { status: btn.dataset.status } });
      await render({ keepScroll: true });
    } catch (err) {
      toast(errText(err), 'error');
      if (btn.isConnected) btn.disabled = false;
    }
    return;
  }
  if (action === 'admin-review') {
    const id = btn.dataset.id;
    const decision = btn.dataset.decision;
    btn.disabled = true;
    try {
      await api(`/admin/upgrade-requests/${id}`, { method: 'POST', body: { action: decision } });
      toast(t(decision === 'approve' ? 'owner_approved' : 'owner_declined'));
      await render({ keepScroll: true });
    } catch (err) {
      toast(errText(err), 'error');
      if (btn.isConnected) btn.disabled = false;
    }
    return;
  }
  if (action === 'admin-resolve') {
    const id = btn.dataset.id;
    btn.disabled = true;
    try {
      await api(`/admin/messages/${id}`, { method: 'POST', body: { action: 'resolve' } });
      toast(t('admin_resolved_toast'));
      await render({ keepScroll: true });
    } catch (err) {
      toast(errText(err), 'error');
      if (btn.isConnected) btn.disabled = false;
    }
  }
}

async function onChange(e) {
  const el = e.target;
  if (el.matches('[data-lang-select]')) {
    setLang(el.value);
    await render({ keepScroll: true });
    return;
  }
  if (el.matches('input[name="role"]') && el.closest('form[data-form="signup"]')) {
    const form = el.closest('form');
    form.querySelector('.company-field')?.classList.toggle('is-hidden', el.value === 'seeker');
    return;
  }
  const form = el.closest('form[data-form]');
  if (form && el.matches('select[data-autosubmit]')) {
    form.requestSubmit();
    return;
  }
  if (el.matches('select[data-applicant-status]')) {
    const id = el.dataset.applicantStatus;
    const previous = el.dataset.prevValue || el.querySelector('option[selected]')?.value || '';
    el.disabled = true;
    try {
      const res = await api(`/applications/${id}`, { method: 'PATCH', body: { status: el.value } });
      const pill = el.closest('.applicant-card')?.querySelector('.status-pill');
      if (pill) {
        pill.className = `status-pill status-${res.application.status}`;
        pill.textContent = statusLabel(res.application.status);
      }
      el.dataset.prevValue = res.application.status;
    } catch (err) {
      toast(errText(err), 'error');
      if (previous) el.value = previous;
    } finally {
      el.disabled = false;
    }
  }
}

function splitList(value) {
  return String(value || '').split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
}

function numberOrNull(value) {
  const s = String(value ?? '').trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

async function runForm(form, fn) {
  if (form.dataset.busy === '1') return;
  form.dataset.busy = '1';
  const submit = form.querySelector('[type="submit"]');
  if (submit) submit.disabled = true;
  try {
    await fn();
  } catch (err) {
    toast(errText(err), 'error');
  } finally {
    form.dataset.busy = '0';
    if (submit && submit.isConnected) submit.disabled = false;
  }
}

async function onSubmit(e) {
  const form = e.target.closest('form[data-form]');
  if (!form) return;
  e.preventDefault();
  const formType = form.dataset.form;
  const fd = new FormData(form);
  const val = (name) => String(fd.get(name) ?? '').trim();
  const raw = (name) => String(fd.get(name) ?? '');

  if (formType === 'hero-search') {
    location.hash = '#/jobs' + qs({ q: val('q'), country: val('country') });
    return;
  }
  if (formType === 'job-filters') {
    const params = { q: val('q'), category: val('category'), country: val('country'), region: val('region'), mode: val('mode'), type: val('type'), sort: val('sort') };
    if (params.sort === 'featured') delete params.sort;
    const target = '#/jobs' + qs(params);
    if (location.hash === target) await render();
    else location.hash = target;
    return;
  }
  if (formType === 'talent-filters') {
    const target = '#/talent' + qs({ q: val('q'), skill: val('skill'), country: val('country') });
    if (location.hash === target) await render();
    else location.hash = target;
    return;
  }

  if (formType === 'login') {
    await runForm(form, async () => {
      const res = await api('/auth/login', { method: 'POST', body: { email: val('email'), password: raw('password') } });
      localStorage.setItem(TOKEN_KEY, res.token);
      state.me = res.user;
      const next = val('next');
      const target = next.startsWith('#/') && !next.startsWith('#/login') && !next.startsWith('#/signup') ? next : '#/dashboard';
      state.menuOpen = false;
      if (location.hash === target) await render();
      else location.hash = target;
    });
    return;
  }
  if (formType === 'signup') {
    await runForm(form, async () => {
      const res = await api('/auth/register', {
        method: 'POST',
        body: {
          name: val('name'), email: val('email'), password: raw('password'), role: val('role'),
          country: val('country'), whatsapp: val('whatsapp'), language: state.lang, companyName: val('companyName'),
        },
      });
      localStorage.setItem(TOKEN_KEY, res.token);
      state.me = res.user;
      state.menuOpen = false;
      location.hash = '#/dashboard';
    });
    return;
  }
  if (formType === 'apply') {
    await runForm(form, async () => {
      const id = form.dataset.jobId;
      await api(`/jobs/${id}/apply`, { method: 'POST', body: { coverNote: val('coverNote') } });
      closeModal();
      toast(t('apply_success'));
      await render({ keepScroll: true });
    });
    return;
  }
  if (formType === 'post-job') {
    await runForm(form, async () => {
      const res = await api('/jobs', {
        method: 'POST',
        body: {
          title: val('title'), companyName: val('companyName'), category: val('category'), country: val('country'),
          city: val('city'), workMode: val('workMode'), jobType: val('jobType'),
          salaryMin: numberOrNull(val('salaryMin')), salaryMax: numberOrNull(val('salaryMax')),
          currency: val('currency'), salaryPeriod: val('salaryPeriod'), description: raw('description').trim(),
          skills: splitList(val('skills')), benefits: splitList(raw('benefits')),
        },
      });
      toast(t('post_success'));
      state.viewJob = res.job;
      location.hash = `#/job/${res.job.id}`;
    });
    return;
  }
  if (formType === 'profile') {
    await runForm(form, async () => {
      const body = { name: val('name'), country: val('country'), whatsapp: val('whatsapp'), headline: val('headline'), bio: val('bio') };
      if (state.me.role === 'seeker') {
        body.skills = splitList(val('skills'));
        body.desiredRoles = val('desiredRoles');
        body.desiredSalary = numberOrNull(val('desiredSalary'));
        body.currency = val('currency');
        body.workPref = val('workPref');
        body.openToWork = fd.get('openToWork') === 'on';
        body.jobAlerts = fd.get('jobAlerts') === 'on';
      } else {
        body.companyName = val('companyName');
      }
      const res = await api('/me', { method: 'PATCH', body });
      state.me = res.user;
      toast(t('profile_saved'));
      await render({ keepScroll: true });
    });
    return;
  }
  if (formType === 'upgrade-request') {
    await runForm(form, async () => {
      const res = await api('/billing/upgrade-request', { method: 'POST', body: { plan: val('plan'), billing: val('billing'), note: val('note') } });
      closeModal();
      toast(res.alreadyPending ? t('req_already') : t('req_success'));
      await render({ keepScroll: true });
    });
    return;
  }
  if (formType === 'support-message') {
    await runForm(form, async () => {
      const res = await api('/support/messages', { method: 'POST', body: { message: raw('message').trim(), whatsapp: val('whatsapp') } });
      if (state.me && res.message?.whatsapp) state.me.whatsapp = res.message.whatsapp;
      closeModal();
      toast(t('support_sent'));
      await render({ keepScroll: true });
    });
    return;
  }
  if (formType === 'admin-reply') {
    await runForm(form, async () => {
      const id = form.dataset.id;
      await api(`/admin/messages/${id}`, { method: 'POST', body: { action: 'reply', reply: raw('reply').trim() } });
      toast(t('admin_reply_saved'));
      await render({ keepScroll: true });
    });
  }
}

// ---------- Boot ----------

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

async function boot() {
  applyLangDom();
  document.addEventListener('click', onClick);
  document.addEventListener('change', onChange);
  document.addEventListener('submit', onSubmit);
  window.addEventListener('hashchange', () => {
    state.menuOpen = false;
    state.homeCatsAll = false;
    render();
  });
  try {
    const [meta, meRes] = await Promise.all([api('/meta'), api('/auth/me')]);
    state.meta = meta;
    state.me = meRes.user;
    if (!state.me) localStorage.removeItem(TOKEN_KEY);
    if (state.me?.language && !localStorage.getItem('ah_lang') && LANGUAGES.some((l) => l.code === state.me.language)) {
      state.lang = state.me.language;
      localStorage.setItem('ah_lang', state.lang);
    }
  } catch (err) {
    const route = (state.route = parseHash());
    app.innerHTML = shell(errorView(err), AUTH_PAGES.has(route.path), route);
    return;
  }
  initChat();
  await render();
  registerServiceWorker();
}

boot();
