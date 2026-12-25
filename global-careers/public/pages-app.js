import {
  state, t, api, esc, formatSalary, formatDate, categoryMeta, modeLabel, jobCard, lockBanner, passBanner,
  emptyState, selected, checked, profileCompleteness, planName, fmtMoney, statusPill, statusLabel, roleLabel,
} from './core.js';
import { icon } from './icons.js';

const APP_STATUSES = ['submitted', 'reviewing', 'shortlisted', 'interview', 'offer', 'rejected'];
const BILLING_KEY = 'ah_billing';

function sortCountries() {
  return [...state.meta.countries].sort((a, b) => a.localeCompare(b));
}

function countrySelect(current, allLabel) {
  const first = `<option value="">${esc(allLabel || t('choose_country'))}</option>`;
  return first + sortCountries().map((c) => `<option value="${esc(c)}"${selected(current, c)}>${esc(c)}</option>`).join('');
}

function workLabel(pref) {
  if (pref === 'any' || !pref) return t('work_any');
  return modeLabel(pref);
}

function workOptions(current, anyLabel = t('work_any')) {
  return `<option value="any"${selected(current, 'any')}>${esc(anyLabel)}</option>
    <option value="onsite"${selected(current, 'onsite')}>${esc(t('mode_onsite'))}</option>
    <option value="hybrid"${selected(current, 'hybrid')}>${esc(t('mode_hybrid'))}</option>
    <option value="remote"${selected(current, 'remote')}>${esc(t('mode_remote'))}</option>`;
}

function appRow(app) {
  const job = app.job;
  const active = job.status === 'active';
  const title = active
    ? `<a class="app-title" href="#/job/${job.id}">${esc(job.title)}</a>`
    : `<span class="app-title">${esc(job.title)}</span>`;
  return `<article class="app-row">
    <div class="app-logo tone-${['blue', 'coral', 'mint', 'violet', 'yellow', 'pink', 'sky', 'lime'].includes(job.companyTone) ? job.companyTone : 'mint'}" aria-hidden="true">${esc(job.company.slice(0, 1).toUpperCase())}</div>
    <div class="app-info">
      ${title}
      <span class="app-meta">${esc(job.company)} · ${esc(job.city)}, ${esc(job.country)}</span>
      <span class="app-date">${icon('clock', 13)} ${esc(formatDate(app.createdAt))}</span>
      ${app.coverNote ? `<p class="app-cover">${esc(app.coverNote)}</p>` : ''}
    </div>
    <div class="app-status">${statusPill(app.status)}</div>
  </article>`;
}

function employerJobRow(job) {
  const active = job.status === 'active';
  return `<article class="employer-job${active ? '' : ' is-closed'}">
    <div class="employer-job-head">
      <span class="company-logo tone-${job.companyTone || 'mint'}" aria-hidden="true">${esc(job.company.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase())}</span>
      <div class="employer-job-info">
        <h3>${active ? `<a href="#/job/${job.id}">${esc(job.title)}</a>` : esc(job.title)}</h3>
        <span>${esc(job.city)}, ${esc(job.country)} · ${esc(modeLabel(job.workMode))} · ${esc(formatSalary(job))}</span>
      </div>
      <span class="status-pill ${active ? 'status-offer' : 'status-rejected'}">${esc(t(active ? 'active' : 'closed'))}</span>
    </div>
    <div class="employer-job-actions">
      <button class="btn btn-outline btn-sm" type="button" data-action="view-applicants" data-id="${job.id}">${icon('users', 15)} ${esc(t('view_applicants'))} · ${job.applicantCount || 0}</button>
      <button class="btn btn-ghost btn-sm" type="button" data-action="toggle-job-status" data-id="${job.id}" data-status="${active ? 'closed' : 'active'}">${icon(active ? 'lock' : 'eye', 15)} ${esc(t(active ? 'close_role' : 'reopen_role'))}</button>
    </div>
  </article>`;
}

export async function dashboardPage() {
  const me = state.me;
  const firstName = esc(String(me.name || '').trim().split(/\s+/)[0] || me.name);
  const subKey = me.role === 'seeker' ? 'dash_seeker_sub' : me.role === 'employer' ? 'dash_employer_sub' : 'dash_recruiter_sub';
  let html = `<div class="container page-wrap dashboard-page">
    <div class="dash-head">
      <div><p class="eyebrow">${esc(t('nav_dashboard'))}</p><h1>${esc(t('welcome', { name: firstName }))}</h1><p class="section-sub">${esc(t(subKey))}</p></div>
      ${me.role === 'seeker'
        ? `<a class="btn btn-primary" href="#/jobs">${icon('search', 17)} ${esc(t('nav_jobs'))}</a>`
        : `<a class="btn btn-primary" href="#/post">${icon('plus', 17)} ${esc(t('post_role'))}</a>`}
    </div>
    ${passBanner(me)}`;

  if (me.role === 'seeker') {
    const [appsRes, savedRes, jobsRes] = await Promise.all([api('/me/applications'), api('/me/saved'), api('/jobs?sort=match')]);
    const apps = appsRes.applications || [];
    const savedCount = (savedRes.jobs || []).length;
    const pct = profileCompleteness(me);
    const recs = (jobsRes.jobs || []).filter((j) => !j.applied).slice(0, 3);
    html += `<div class="dash-stats">
      <div class="dash-stat"><span class="dash-stat-icon tone-coral">${icon('fileText', 20)}</span><strong>${apps.length}</strong><span>${esc(t('stat_apps'))}</span></div>
      <div class="dash-stat"><span class="dash-stat-icon tone-blue">${icon('bookmark', 20)}</span><strong>${savedCount}</strong><span>${esc(t('stat_saved'))}</span></div>
      <div class="dash-stat"><span class="dash-stat-icon tone-mint">${icon('user', 20)}</span><strong>${pct}%</strong><span>${esc(t('stat_profile'))}</span></div>
    </div>
    <div class="dash-section">
      <div class="section-head-row"><h2>${esc(t('recommended'))}</h2><a class="text-link" href="#/jobs?sort=match">${esc(t('jobs_all'))} ${icon('arrowRight', 15)}</a></div>
      ${recs.length ? `<div class="job-grid job-grid-3">${recs.map(jobCard).join('')}</div>` : emptyState('briefcase', t('no_jobs'), t('no_jobs_sub'), `<a class="btn btn-primary" href="#/jobs">${esc(t('nav_jobs'))} ${icon('arrowRight', 16)}</a>`)}
    </div>
    <div class="dash-section">
      <div class="section-head-row"><h2>${esc(t('recent_apps'))}</h2><a class="text-link" href="#/applications">${esc(t('apps_title'))} ${icon('arrowRight', 15)}</a></div>
      ${apps.length ? `<div class="app-list">${apps.slice(0, 3).map(appRow).join('')}</div>` : `<div class="inline-empty">${icon('info', 17)} <span>${esc(t('no_apps_dash'))}</span> <a href="#/jobs">${esc(t('nav_jobs'))}</a></div>`}
    </div>
    <div class="dash-tip-grid">
      <article class="tip-card tip-profile"><span class="tip-icon">${icon('user', 24)}</span><h3>${esc(t('profile_title'))}</h3><p>${esc(t('profile_desc_card'))}</p><div class="progress-line"><span style="width:${pct}%"></span></div><a class="btn btn-outline btn-sm" href="#/profile">${esc(t('profile_cta'))} ${icon('arrowRight', 15)}</a></article>
      <article class="tip-card tip-talent"><span class="tip-icon">${icon('bookmark', 24)}</span><h3>${esc(t('saved_title'))}</h3><p>${esc(t('saved_sub'))}</p><a class="btn btn-outline btn-sm" href="#/saved">${esc(t('bottom_saved'))} ${icon('arrowRight', 15)}</a></article>
    </div>`;
  } else {
    const data = await api('/me/jobs');
    const jobs = data.jobs || [];
    const activeCount = jobs.filter((j) => j.status === 'active').length;
    const totalApplicants = jobs.reduce((n, j) => n + (j.applicantCount || 0), 0);
    html += `<div class="dash-stats">
      <div class="dash-stat"><span class="dash-stat-icon tone-blue">${icon('briefcase', 20)}</span><strong>${activeCount}</strong><span>${esc(t('stat_active_jobs'))}</span></div>
      <div class="dash-stat"><span class="dash-stat-icon tone-coral">${icon('users', 20)}</span><strong>${totalApplicants}</strong><span>${esc(t('stat_applicants'))}</span></div>
      <div class="dash-stat"><span class="dash-stat-icon tone-mint">${icon('fileText', 20)}</span><strong>${jobs.length}</strong><span>${esc(t('your_jobs'))}</span></div>
    </div>
    <div class="dash-section">
      <div class="section-head-row"><h2>${esc(t('your_jobs'))}</h2><a class="btn btn-primary btn-sm" href="#/post">${icon('plus', 15)} ${esc(t('post_role'))}</a></div>
      ${jobs.length ? `<div class="employer-job-list">${jobs.map(employerJobRow).join('')}</div>` : emptyState('briefcase', t('no_jobs_dash'), t('no_jobs_dash_sub'), `<a class="btn btn-primary" href="#/post">${icon('plus', 16)} ${esc(t('post_role'))}</a>`)}
    </div>
    <div class="dash-tip-grid">
      <article class="tip-card tip-talent"><span class="tip-icon">${icon('users', 24)}</span><h3>${esc(t('talent_title'))}</h3><p>${esc(t('talent_desc'))}</p><a class="btn btn-dark btn-sm" href="#/talent">${esc(t('talent_cta'))} ${icon('arrowRight', 15)}</a></article>
      <article class="tip-card tip-profile"><span class="tip-icon">${icon('user', 24)}</span><h3>${esc(t('profile_title'))}</h3><p>${esc(t('profile_desc_card'))}</p><a class="btn btn-outline btn-sm" href="#/profile">${esc(t('profile_cta'))} ${icon('arrowRight', 15)}</a></article>
    </div>`;
  }
  return { html: html + '</div>' };
}

export async function savedPage() {
  const data = await api('/me/saved');
  const jobs = data.jobs || [];
  return {
    html: `<div class="container page-wrap">
      <div class="page-head"><div><p class="eyebrow">${esc(t('bottom_saved'))}</p><h1>${esc(t('saved_title'))}</h1><p class="section-sub">${esc(t('saved_sub'))}</p></div><span class="count-pill">${esc(t('results', { n: jobs.length }))}</span></div>
      ${jobs.length ? `<div class="job-grid job-grid-3">${jobs.map(jobCard).join('')}</div>` : emptyState('bookmark', t('saved_empty'), t('saved_empty_sub'), `<a class="btn btn-primary" href="#/jobs">${esc(t('nav_jobs'))} ${icon('arrowRight', 16)}</a>`)}
    </div>`,
  };
}

export async function applicationsPage() {
  const data = await api('/me/applications');
  const apps = data.applications || [];
  return {
    html: `<div class="container page-wrap">
      <div class="page-head"><div><p class="eyebrow">${esc(t('bottom_apps'))}</p><h1>${esc(t('apps_title'))}</h1><p class="section-sub">${esc(t('apps_sub'))}</p></div><span class="count-pill">${esc(t('applications_count', { n: apps.length }))}</span></div>
      ${apps.length ? `<div class="app-list">${apps.map(appRow).join('')}</div>` : emptyState('fileText', t('apps_empty'), t('apps_empty_sub'), `<a class="btn btn-primary" href="#/jobs">${esc(t('nav_jobs'))} ${icon('arrowRight', 16)}</a>`)}
    </div>`,
  };
}

export async function talentPage() {
  const q = state.route.query;
  const params = new URLSearchParams();
  for (const key of ['q', 'skill', 'country']) if (q[key]) params.set(key, q[key]);
  const data = await api('/talent' + (params.toString() ? `?${params}` : ''));
  const candidates = data.candidates || [];
  const countryList = (state.meta.filters.countries || []).filter((c) => c !== 'Global').sort((a, b) => a.localeCompare(b));
  const filterForm = `<form class="talent-filters" data-form="talent-filters">
    <label class="field field-compact"><span>${esc(t('search'))}</span><span class="input-icon">${icon('search', 17)}<input type="search" name="q" value="${esc(q.q || '')}" placeholder="${esc(t('talent_search'))}" maxlength="80"></span></label>
    <label class="field field-compact"><span>${esc(t('skills'))}</span><input type="text" name="skill" value="${esc(q.skill || '')}" placeholder="${esc(t('talent_skill'))}" maxlength="40"></label>
    <label class="field field-compact"><span>${esc(t('f_country'))}</span><select name="country" data-autosubmit><option value="">${esc(t('all'))}</option>${countryList.map((c) => `<option value="${esc(c)}"${selected(q.country, c)}>${esc(c)}</option>`).join('')}</select></label>
    <button class="btn btn-primary" type="submit">${icon('search', 16)} ${esc(t('talent_find'))}</button>
  </form>`;

  const cards = candidates.map((c) => {
    const salary = c.desiredSalary != null ? `${fmtMoney(c.desiredSalary, c.currency || 'USD')}` : t('salary_na');
    return `<article class="candidate-card">
      <div class="candidate-head">
        <span class="candidate-avatar tone-${['blue', 'coral', 'mint', 'violet', 'pink', 'sky', 'lime', 'yellow'][c.id % 8]}" aria-hidden="true">${esc(String(c.name || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase())}</span>
        <div class="candidate-title"><h3>${esc(c.name)}</h3><span>${esc(c.headline || t('role_seeker'))}${c.country ? ` · ${esc(c.country)}` : ''}</span></div>
        <span class="open-pill">${icon('checkCircle', 14)} ${esc(t('talent_open'))}</span>
      </div>
      <p class="candidate-bio${c.bio ? '' : ' muted'}">${esc(c.bio || t('talent_no_bio'))}</p>
      ${c.skills.length ? `<div class="chip-row">${c.skills.map((s) => `<span class="chip chip-skill">${esc(s)}</span>`).join('')}</div>` : ''}
      <dl class="candidate-facts">
        <div><dt>${esc(t('talent_seeking'))}</dt><dd>${esc(c.desiredRoles || '—')}</dd></div>
        <div><dt>${esc(t('talent_expected'))}</dt><dd>${esc(salary)}</dd></div>
        <div><dt>${esc(t('profile_work'))}</dt><dd>${esc(workLabel(c.workPref))}</dd></div>
      </dl>
    </article>`;
  }).join('');

  return {
    html: `<div class="container page-wrap">
      <div class="page-head"><div><p class="eyebrow">${esc(t('nav_talent'))}</p><h1>${esc(t('talent_title'))}</h1><p class="section-sub">${esc(t('talent_sub'))}</p></div><span class="count-pill">${esc(t('candidates', { n: data.total }))}</span></div>
      <div class="visibility-note">${icon('shield', 16)} ${esc(t('talent_visibility'))}</div>
      ${filterForm}
      ${lockBanner(data, 'talent')}
      ${candidates.length ? `<div class="candidate-grid">${cards}</div>` : emptyState('users', t('talent_empty'), t('talent_empty_sub'))}
    </div>`,
  };
}

export function applicantsModalHtml(data) {
  const applicants = data.applicants || [];
  const list = applicants.length ? applicants.map((a) => {
    const c = a.candidate;
    return `<article class="applicant-card" data-applicant="${a.id}">
      <div class="applicant-head">
        <span class="candidate-avatar tone-blue" aria-hidden="true">${esc(String(c.name || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase())}</span>
        <div class="candidate-title"><h3>${esc(c.name)}</h3><span>${esc(c.headline || t('role_seeker'))}${c.country ? ` · ${esc(c.country)}` : ''}</span></div>
        ${statusPill(a.status)}
      </div>
      <p class="applicant-email">${icon('mail', 15)} <a href="mailto:${esc(c.email)}">${esc(c.email)}</a></p>
      ${c.bio ? `<p class="candidate-bio">${esc(c.bio)}</p>` : ''}
      ${c.skills.length ? `<div class="chip-row">${c.skills.map((s) => `<span class="chip chip-skill">${esc(s)}</span>`).join('')}</div>` : ''}
      ${a.coverNote ? `<div class="applicant-cover"><span>${esc(t('applicant_cover'))}</span><p>${esc(a.coverNote)}</p></div>` : ''}
      <label class="applicant-status-field"><span>${esc(t('applicant_update'))}</span>
        <select data-applicant-status="${a.id}">${APP_STATUSES.map((s) => `<option value="${s}"${selected(a.status, s)}>${esc(statusLabel(s))}</option>`).join('')}</select>
      </label>
    </article>`;
  }).join('') : `<p class="modal-empty">${esc(t('applicants_empty'))}</p>`;

  return `<div class="modal-head">
      <span class="modal-icon tone-violet">${icon('users', 22)}</span>
      <div><h2>${esc(t('applicants_title', { title: data.jobTitle || '' }))}</h2></div>
      <button class="icon-btn modal-x" type="button" data-action="close-modal" aria-label="${esc(t('close'))}">${icon('x', 20)}</button>
    </div>
    <div class="applicants-list">${list}</div>`;
}

export async function postPage() {
  let data;
  try { data = await api('/me/jobs'); } catch { data = { jobs: [], limits: { activeJobs: null, activeCount: 0 } }; }
  const quotaReached = data.limits?.activeJobs != null && (data.limits.activeCount || 0) >= data.limits.activeJobs;
  const head = `<div class="page-head"><div><p class="eyebrow">${esc(t('nav_employers'))}</p><h1>${esc(t('post_role'))}</h1><p class="section-sub">${esc(t('post_sub'))}</p></div></div>`;
  if (quotaReached) {
    return { html: `<div class="container page-wrap">${head}<div class="empty-state notice-card"><span class="empty-icon">${icon('lock', 28)}</span><h2>${esc(t('err_quota_jobs'))}</h2><a class="btn btn-primary" href="#/plans">${esc(t('lock_cta_premium'))} ${icon('arrowRight', 16)}</a></div></div>` };
  }

  const me = state.me;
  const meta = state.meta;
  const defaultPeriod = ['SAR', 'AED', 'QAR', 'KWD', 'OMR', 'BHD'].includes(me.currency) ? 'month' : 'year';
  const catOptions = `<option value="">${esc(t('f_category'))}</option>` + meta.categories.map((c) => `<option value="${esc(c.name)}">${esc(c.name)}</option>`).join('');
  const currencyOptions = meta.currencies.map((c) => `<option value="${esc(c)}"${selected(me.currency || 'USD', c)}>${esc(c)}</option>`).join('');
  const cityValue = '';
  return {
    html: `<div class="container page-wrap">
      ${head}
      <div class="post-layout">
        <form class="form-card form-stack" data-form="post-job">
          <div class="form-section-title">${icon('briefcase', 19)} <span>${esc(t('about_role'))}</span></div>
          <div class="form-two">
            <label class="field"><span>${esc(t('post_job_title'))} <b>*</b></span><input type="text" name="title" required minlength="3" maxlength="100" placeholder="${esc(t('post_job_title_ph'))}"></label>
            <label class="field"><span>${esc(t('form_company'))} <b>*</b></span><input type="text" name="companyName" required minlength="2" maxlength="80" value="${esc(me.companyName || '')}" placeholder="${esc(t('form_company_ph'))}"></label>
          </div>
          <div class="form-two">
            <label class="field"><span>${esc(t('f_category'))} <b>*</b></span><select name="category" required>${catOptions}</select></label>
            <label class="field"><span>${esc(t('form_country'))} <b>*</b></span><select name="country" required>${countrySelect(me.country || '', t('choose_country'))}</select></label>
          </div>
          <div class="form-two">
            <label class="field"><span>${esc(t('post_city'))} <b>*</b></span><input type="text" name="city" required minlength="2" maxlength="80" value="${esc(cityValue)}" placeholder="${esc(t('post_city_ph'))}"></label>
            <label class="field"><span>${esc(t('f_mode'))} <b>*</b></span><select name="workMode" required><option value="onsite"${selected('onsite', 'onsite')}>${esc(t('mode_onsite'))}</option><option value="hybrid">${esc(t('mode_hybrid'))}</option><option value="remote">${esc(t('mode_remote'))}</option></select></label>
          </div>
          <div class="form-two">
            <label class="field"><span>${esc(t('f_type'))} <b>*</b></span><select name="jobType" required>${meta.jobTypes.map((x) => `<option value="${esc(x)}">${esc(t('type_' + x.replace('-', '_')) || x)}</option>`).join('')}</select></label>
            <div class="field"><span>${esc(t('salary'))} <em>${esc(t('optional'))}</em></span>
              <div class="salary-inputs">
                <input type="number" name="salaryMin" min="0" step="1" inputmode="numeric" placeholder="Min" aria-label="Minimum">
                <span>–</span>
                <input type="number" name="salaryMax" min="0" step="1" inputmode="numeric" placeholder="Max" aria-label="Maximum">
                <select name="currency" aria-label="${esc(t('form_currency'))}">${currencyOptions}</select>
              </div>
            </div>
          </div>
          <div class="form-two">
            <label class="field"><span>${esc(t('salary_period'))}</span><select name="salaryPeriod"><option value="month"${selected(defaultPeriod, 'month')}>${esc(t('plans_monthly'))}</option><option value="year"${selected(defaultPeriod, 'year')}>${esc(t('plans_yearly'))}</option></select></label>
            <p class="field-hint align-end">${esc(t('post_salary_hint'))}</p>
          </div>
          <label class="field"><span>${esc(t('post_desc'))} <b>*</b></span><textarea name="description" rows="7" required minlength="30" maxlength="4000" placeholder="${esc(t('post_desc_ph'))}"></textarea><small class="field-hint">${esc(t('post_desc_hint'))}</small></label>
          <label class="field"><span>${esc(t('post_skills'))} <b>*</b></span><input type="text" name="skills" required placeholder="${esc(t('post_skills_ph'))}"></label>
          <label class="field"><span>${esc(t('post_benefits'))} <em>${esc(t('optional'))}</em></span><textarea name="benefits" rows="3" placeholder="${esc(t('post_benefits_ph'))}"></textarea><small class="field-hint">${esc(t('post_benefits_hint'))}</small></label>
          <p class="field-hint region-hint">${icon('info', 15)} ${esc(t('post_region_hint'))}</p>
          <button class="btn btn-primary btn-lg btn-block" type="submit">${esc(t('post_submit'))} ${icon('arrowRight', 17)}</button>
        </form>
        <aside class="post-aside">
          <div class="tips-card">
            <h2>${icon('sparkles', 20)} ${esc(t('post_tips'))}</h2>
            <ul>
              <li>${icon('checkCircle', 17)}<span>${esc(t('post_tip_1'))}</span></li>
              <li>${icon('checkCircle', 17)}<span>${esc(t('post_tip_2'))}</span></li>
              <li>${icon('checkCircle', 17)}<span>${esc(t('post_tip_3'))}</span></li>
            </ul>
          </div>
          <div class="tips-card mini-pass">
            <span class="tip-icon">${icon('zap', 22)}</span>
            <h3>${esc(t('plans_launch'))}</h3>
            <p>${esc(t('post_sub'))}</p>
          </div>
        </aside>
      </div>
    </div>`,
  };
}

export async function profilePage() {
  const me = state.me;
  const isSeeker = me.role === 'seeker';
  const pct = profileCompleteness(me);
  const currencyOptions = state.meta.currencies.map((c) => `<option value="${esc(c)}"${selected(me.currency || 'USD', c)}>${esc(c)}</option>`).join('');
  return {
    html: `<div class="container page-wrap">
      <div class="page-head"><div><p class="eyebrow">${esc(t('nav_profile'))}</p><h1>${esc(t('profile_title'))}</h1><p class="section-sub">${esc(t('profile_sub'))}</p></div></div>
      ${passBanner(me)}
      <div class="profile-layout">
        <form class="form-card form-stack" data-form="profile">
          <div class="form-section-title">${icon('user', 19)} <span>${esc(t('profile_account'))}</span></div>
          <div class="form-two">
            <label class="field"><span>${esc(t('form_name'))} <b>*</b></span><input type="text" name="name" required minlength="2" maxlength="80" value="${esc(me.name)}" autocomplete="name"></label>
            <label class="field"><span>${esc(t('form_email'))}</span><input type="email" value="${esc(me.email || '')}" disabled><small class="field-hint">${esc(t('terms_note'))}</small></label>
          </div>
          <div class="form-two">
            <label class="field"><span>${esc(t('form_whatsapp'))} <b>*</b></span><input type="tel" name="whatsapp" required minlength="8" maxlength="20" autocomplete="tel" inputmode="tel" value="${esc(me.whatsapp || '')}" placeholder="${esc(t('whatsapp_ph'))}"><small class="field-hint">${esc(t('whatsapp_hint'))}</small></label>
            <label class="field"><span>${esc(t('form_country'))}</span><select name="country">${countrySelect(me.country, t('choose_country'))}</select></label>
          </div>
          ${!isSeeker ? `<label class="field"><span>${esc(t('form_company'))}</span><input type="text" name="companyName" maxlength="100" value="${esc(me.companyName || '')}" placeholder="${esc(t('form_company_ph'))}"></label>` : ''}
          <label class="field"><span>${esc(t('profile_headline'))}</span><input type="text" name="headline" maxlength="120" value="${esc(me.headline || '')}" placeholder="${esc(t('profile_headline_ph'))}"></label>
          <label class="field"><span>${esc(t('profile_bio'))}</span><textarea name="bio" rows="4" maxlength="1000" placeholder="${esc(t('profile_bio_ph'))}">${esc(me.bio || '')}</textarea></label>

          ${isSeeker ? `<div class="form-divider"></div>
          <div class="form-section-title">${icon('sparkles', 19)} <span>${esc(t('profile_talent'))}</span></div>
          <label class="field"><span>${esc(t('profile_skills'))}</span><input type="text" name="skills" value="${esc((me.skills || []).join(', '))}" placeholder="${esc(t('post_skills_ph'))}"><small class="field-hint">${esc(t('profile_skills_hint'))}</small></label>
          <label class="field"><span>${esc(t('profile_roles'))}</span><input type="text" name="desiredRoles" maxlength="160" value="${esc(me.desiredRoles || '')}" placeholder="${esc(t('profile_roles_ph'))}"></label>
          <div class="form-three">
            <label class="field"><span>${esc(t('profile_salary'))}</span><input type="number" name="desiredSalary" min="0" step="1" inputmode="numeric" value="${me.desiredSalary != null ? esc(me.desiredSalary) : ''}" placeholder="0"></label>
            <label class="field"><span>${esc(t('form_currency'))}</span><select name="currency">${currencyOptions}</select></label>
            <label class="field"><span>${esc(t('profile_work'))}</span><select name="workPref">${workOptions(me.workPref || 'any')}</select></label>
          </div>
          <label class="toggle-row"><input type="checkbox" name="openToWork"${checked(me.openToWork)}><span class="toggle-ui" aria-hidden="true"></span><span class="toggle-copy"><strong>${esc(t('profile_open'))}</strong><small>${esc(t('profile_open_desc'))}</small></span></label>
          <label class="toggle-row"><input type="checkbox" name="jobAlerts"${checked(me.jobAlerts)}><span class="toggle-ui" aria-hidden="true"></span><span class="toggle-copy"><strong>${esc(t('profile_alerts'))}</strong><small>${esc(t('profile_alerts_desc'))}</small></span></label>` : ''}
          <div class="form-actions"><button class="btn btn-primary btn-lg" type="submit">${icon('check', 17)} ${esc(t('save'))}</button></div>
        </form>
        <aside class="profile-aside">
          <div class="profile-card">
            <span class="profile-avatar" aria-hidden="true">${esc(String(me.name || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase())}</span>
            <h3>${esc(me.name)}</h3>
            <p class="profile-role">${esc(t({ seeker: 'role_seeker', employer: 'role_employer', recruiter: 'role_recruiter' }[me.role]))}</p>
            ${isSeeker ? `<div class="profile-complete"><div class="progress-head"><span>${esc(t('stat_profile'))}</span><strong>${esc(t('profile_complete', { n: pct }))}</strong></div><div class="progress-line"><span style="width:${pct}%"></span></div></div>` : ''}
            <p class="profile-member">${icon('clock', 14)} ${esc(t('profile_member', { date: formatDate(me.createdAt) }))}</p>
            <button class="btn btn-ghost btn-block" type="button" data-action="open-support">${icon('headset', 16)} ${esc(t('support_title'))}</button>
            <button class="btn btn-outline btn-block" type="button" data-action="signout">${icon('logout', 16)} ${esc(t('signout'))}</button>
          </div>
        </aside>
      </div>
    </div>`,
  };
}

function featureList(keys) {
  return `<ul class="plan-features">${keys.map((k) => `<li>${icon('check', 16)}<span>${esc(t(k))}</span></li>`).join('')}</ul>`;
}

export async function plansPage() {
  const me = state.me;
  const billing = state.plansBilling;
  const meta = state.meta;
  const billingLabel = billing === 'monthly' ? t('plans_monthly') : t('plans_yearly');

  const toggle = `<div class="billing-row">
    <div class="billing-toggle" role="group" aria-label="${esc(t('f_sort'))}">
      <button type="button" class="${billing === 'monthly' ? 'is-active' : ''}" data-action="set-billing" data-billing="monthly" aria-pressed="${billing === 'monthly'}">${esc(t('plans_monthly'))}</button>
      <button type="button" class="${billing === 'yearly' ? 'is-active' : ''}" data-action="set-billing" data-billing="yearly" aria-pressed="${billing === 'yearly'}">${esc(t('plans_yearly'))}</button>
    </div>
    <span class="save-pill">${icon('sparkles', 14)} ${esc(t('plans_save'))}</span>
  </div>`;

  const launchBanner = me ? passBanner(me) : `<section class="pass-banner pass-launch pass-promo">
      <span class="pass-art">${icon('zap', 24)}</span>
      <div class="pass-copy"><strong>${esc(t('plans_launch'))}</strong><p>${esc(t('plans_launch_desc'))}</p></div>
      <a class="btn btn-dark btn-sm" href="#/signup">${esc(t('plans_trial_cta'))} ${icon('arrowRight', 15)}</a>
    </section>`;

  function freeCard() {
    const current = me && me.plan.tier === 'free';
    let cta = '';
    if (!me) cta = `<a class="btn btn-dark btn-block" href="#/signup?role=seeker">${icon('briefcase', 16)} ${esc(t('plans_trial_cta'))}</a>`;
    else if (!current) cta = `<span class="plan-muted">${icon('checkCircle', 15)} ${esc(t('free_tag'))}</span>`;
    return `<article class="plan-card${current ? ' is-current' : ''}">
      <div class="plan-top"><span class="plan-kicker">${esc(t('free_tag'))}</span>${current ? `<span class="plan-current">${esc(t('plans_current'))}</span>` : ''}</div>
      <h3>${esc(t('free_name'))}</h3>
      <p class="plan-tag">${esc(t('free_tag'))}</p>
      <div class="plan-price"><strong>$0</strong><span>${esc(t('free_period'))}</span></div>
      ${featureList(['free_1', 'free_2', 'free_3', 'free_4', 'free_5'])}
      <div class="plan-cta">${cta}</div>
    </article>`;
  }

  function paidCard(plan) {
    const price = meta.plans[plan][billing].price;
    const name = planName(plan);
    const isCurrent = me && me.plan.tier === 'premium' && me.plan.premiumPlan === plan;
    const role = plan === 'seeker' ? 'seeker' : 'employer';
    let cta;
    if (!me) {
      cta = `<a class="btn btn-primary btn-block" href="#/signup?role=${role}">${esc(t('plans_trial_cta'))} ${icon('arrowRight', 16)}</a>`;
    } else if (isCurrent) {
      cta = `<span class="plan-current big">${icon('checkCircle', 16)} ${esc(t('plans_current'))}</span>`;
    } else {
      cta = `<button class="btn btn-primary btn-block" type="button" data-action="open-upgrade" data-plan="${plan}" data-billing="${billing}">${esc(t('plans_upgrade', { plan: name }))} ${icon('arrowRight', 16)}</button>`;
    }
    const featureKeys = plan === 'seeker' ? ['seeker_1', 'seeker_2', 'seeker_3', 'seeker_4'] : ['hiring_1', 'hiring_2', 'hiring_3', 'hiring_4'];
    return `<article class="plan-card plan-paid plan-${plan}${isCurrent ? ' is-current' : ''}">
      <div class="plan-top"><span class="plan-kicker">${esc(t(plan === 'seeker' ? 'seeker_tag' : 'hiring_tag'))}</span>${isCurrent ? '' : `<span class="plan-popular">${esc(t('plans_popular'))}</span>`}</div>
      <h3>${esc(name)}</h3>
      <p class="plan-tag">${esc(t(plan === 'seeker' ? 'seeker_tag' : 'hiring_tag'))}</p>
      <div class="plan-price"><strong>$${price}</strong><span>${esc(billingLabel)}</span></div>
      ${featureList(featureKeys)}
      <div class="plan-cta">${cta}</div>
    </article>`;
  }

  const cards = me
    ? `${freeCard()}${paidCard(me.role === 'seeker' ? 'seeker' : 'hiring')}`
    : `${freeCard()}${paidCard('seeker')}${paidCard('hiring')}`;

  return {
    html: `<div class="container page-wrap plans-page">
      <div class="page-head plans-head"><div><p class="eyebrow">${esc(t('nav_pricing'))}</p><h1>${esc(t('plans_title'))}</h1><p class="section-sub">${esc(t('plans_sub'))}</p></div></div>
      ${launchBanner}
      ${toggle}
      <div class="plans-grid${me ? ' plans-grid-2' : ' plans-grid-3'}">${cards}</div>
      <div class="plans-note">
        <p>${icon('shield', 16)} ${esc(t('plans_note'))}</p>
        ${me?.isOwner ? `<a class="owner-link" href="#/admin">${icon('lock', 15)} ${esc(t('owner_hint'))} ${icon('arrowRight', 15)}</a>` : ''}
      </div>
    </div>`,
  };
}

export function upgradeModalHtml(plan, billing) {
  const price = state.meta.plans[plan]?.[billing]?.price;
  const name = planName(plan);
  return `<div class="modal-head">
      <span class="modal-icon tone-violet">${icon('sparkles', 22)}</span>
      <div><h2>${esc(t('req_title', { plan: name }))}</h2><p>$${price} · ${esc(t(billing === 'monthly' ? 'plans_monthly' : 'plans_yearly'))}</p></div>
      <button class="icon-btn modal-x" type="button" data-action="close-modal" aria-label="${esc(t('close'))}">${icon('x', 20)}</button>
    </div>
    <form class="form-stack" data-form="upgrade-request">
      <input type="hidden" name="plan" value="${esc(plan)}">
      <input type="hidden" name="billing" value="${esc(billing)}">
      <p class="modal-text">${esc(t('req_desc'))}</p>
      <label class="field"><span>${esc(t('req_note'))}</span><textarea name="note" rows="3" maxlength="300" placeholder="${esc(t('req_note_ph'))}"></textarea></label>
      <div class="modal-actions">
        <button class="btn btn-ghost" type="button" data-action="close-modal">${esc(t('cancel'))}</button>
        <button class="btn btn-primary" type="submit">${esc(t('req_submit'))} ${icon('arrowRight', 16)}</button>
      </div>
    </form>`;
}

function ownerStatus(status) {
  const key = `st_${status}`;
  const label = t(key);
  return label === key ? status : label;
}

function tierLabel(plan) {
  if (plan.tier === 'premium') return `Premium · ${planName(plan.premiumPlan)}`;
  if (plan.tier === 'launch') return t('tier_launch');
  return t('free_name');
}

export function supportModalHtml(messages = []) {
  const thread = messages.length ? `<div class="support-thread">
      <h3 class="support-thread-title">${esc(t('my_messages'))}</h3>
      ${messages.map((m) => `<div class="support-item">
        <p class="support-item-body">${esc(m.body)}</p>
        ${m.adminReply ? `<p class="support-item-reply"><strong>${esc(t('admin_reply_label'))}:</strong> ${esc(m.adminReply)}</p>` : ''}
        <span class="support-item-meta">${esc(formatDate(m.createdAt))}</span>
      </div>`).join('')}
    </div>` : '';
  return `<div class="modal-head">
      <span class="modal-icon tone-blue">${icon('headset', 22)}</span>
      <div><h2>${esc(t('support_title'))}</h2><p>${esc(t('support_desc'))}</p></div>
      <button class="icon-btn modal-x" type="button" data-action="close-modal" aria-label="${esc(t('close'))}">${icon('x', 20)}</button>
    </div>
    ${thread}
    <form class="form-stack" data-form="support-message">
      <label class="field"><span>${esc(t('form_whatsapp'))}</span><input type="tel" name="whatsapp" required minlength="8" maxlength="20" autocomplete="tel" inputmode="tel" value="${esc(state.me?.whatsapp || '')}" placeholder="${esc(t('whatsapp_ph'))}"><small class="field-hint">${esc(t('whatsapp_hint'))}</small></label>
      <label class="field"><span>${esc(t('support_msg'))}</span><textarea name="message" rows="4" required minlength="5" maxlength="2000" placeholder="${esc(t('support_msg_ph'))}"></textarea></label>
      <div class="modal-actions">
        <button class="btn btn-ghost" type="button" data-action="close-modal">${esc(t('cancel'))}</button>
        <button class="btn btn-primary" type="submit">${esc(t('support_send'))} ${icon('arrowRight', 16)}</button>
      </div>
    </form>`;
}

export async function adminPage() {
  const [reqRes, msgRes, userRes] = await Promise.all([
    api('/admin/upgrade-requests'), api('/admin/messages'), api('/admin/users'),
  ]);
  const requests = reqRes.requests || [];
  const messages = msgRes.messages || [];
  const users = userRes.users || [];

  const cards = requests.map((r) => `<article class="request-card status-${esc(r.status)}">
      <div class="request-head">
        <div><h3>${esc(r.user.name)} <span>${esc(r.user.email)}</span></h3><p>${esc(roleLabel(r.user.role))} · ${esc(t('owner_plan'))}: ${esc(planName(r.plan))} · ${esc(t(r.billing === 'monthly' ? 'plans_monthly' : 'plans_yearly'))}</p></div>
        <span class="status-pill status-${esc(r.status)}">${esc(ownerStatus(r.status))}</span>
      </div>
      ${r.note ? `<p class="request-note"><strong>${esc(t('owner_note'))}:</strong> ${esc(r.note)}</p>` : `<p class="request-note muted">${esc(t('owner_no_note'))}</p>`}
      <div class="request-foot">
        <span class="request-date">${icon('clock', 14)} ${esc(t('owner_requested'))}: ${esc(formatDate(r.createdAt))}</span>
        ${r.status === 'pending' ? `<div class="request-actions"><button class="btn btn-outline btn-sm" type="button" data-action="admin-review" data-id="${r.id}" data-decision="decline">${esc(t('owner_decline'))}</button><button class="btn btn-primary btn-sm" type="button" data-action="admin-review" data-id="${r.id}" data-decision="approve">${icon('check', 15)} ${esc(t('owner_approve'))}</button></div>` : ''}
      </div>
    </article>`).join('');

  const contactLinks = (whatsapp, email) => {
    const digits = String(whatsapp || '').replace(/\D/g, '');
    const wa = digits
      ? `<a class="btn btn-primary btn-sm" href="https://wa.me/${digits}" target="_blank" rel="noopener">${icon('headset', 14)} ${esc(t('admin_whatsapp'))}</a>`
      : `<span class="admin-no-wa">${esc(t('admin_no_whatsapp'))}</span>`;
    const mail = email ? `<a class="btn btn-ghost btn-sm" href="mailto:${esc(email)}">${icon('mail', 14)} ${esc(t('form_email'))}</a>` : '';
    const number = digits ? `<span class="admin-wa-num">${esc(whatsapp)}</span>` : '';
    return `<div class="admin-contact">${wa}${mail}${number}</div>`;
  };

  const msgCards = messages.map((m) => {
    const open = m.status === 'open';
    const pill = open ? 'pending' : 'approved';
    return `<article class="request-card">
      <div class="request-head">
        <div><h3>${esc(m.user.name)} <span>${esc(m.user.email)}</span></h3><p>${esc(roleLabel(m.user.role))}${m.whatsapp ? ` · ${esc(m.whatsapp)}` : ''}</p></div>
        <span class="status-pill status-${pill}">${esc(t(open ? 'admin_open' : 'admin_done'))}</span>
      </div>
      <p class="request-note">${esc(m.body)}</p>
      ${m.adminReply ? `<p class="request-note admin-reply"><strong>${esc(t('admin_reply_label'))}:</strong> ${esc(m.adminReply)}</p>` : ''}
      <div class="request-foot">
        <span class="request-date">${icon('clock', 14)} ${esc(formatDate(m.createdAt))}</span>
        ${open ? `<div class="request-actions"><button class="btn btn-primary btn-sm" type="button" data-action="admin-resolve" data-id="${m.id}">${icon('check', 15)} ${esc(t('admin_resolve'))}</button></div>` : ''}
      </div>
      ${contactLinks(m.whatsapp || m.user.whatsapp, m.user.email)}
      ${open ? `<form class="reply-form" data-form="admin-reply" data-id="${m.id}">
        <label class="field"><span>${esc(t('admin_reply'))}</span><textarea name="reply" rows="2" required minlength="2" maxlength="2000" placeholder="${esc(t('admin_reply_ph'))}"></textarea></label>
        <div class="request-actions"><button class="btn btn-primary btn-sm" type="submit">${icon('arrowRight', 15)} ${esc(t('admin_reply_send'))}</button></div>
      </form>` : ''}
    </article>`;
  }).join('');

  const userCards = users.map((u) => `<article class="admin-user">
      <div>
        <h3>${esc(u.name)} <span>${esc(u.email)}</span></h3>
        <p>${esc(roleLabel(u.role))}${u.country ? ` · ${esc(u.country)}` : ''} · ${esc(tierLabel(u.plan))} · ${u.role === 'seeker' ? `${u.applicationCount} ${esc(t('stat_apps'))}` : `${u.jobCount} ${esc(t('your_jobs'))}`}</p>
        ${contactLinks(u.whatsapp, u.email)}
      </div>
      <span class="request-date">${icon('clock', 14)} ${esc(t('admin_joined'))}: ${esc(formatDate(u.createdAt))}</span>
    </article>`).join('');

  const pendingCount = requests.filter((r) => r.status === 'pending').length;
  const openCount = messages.filter((m) => m.status === 'open').length;

  return {
    html: `<div class="container page-wrap">
      <div class="page-head"><div><p class="eyebrow">${esc(t('nav_admin'))}</p><h1>${esc(t('admin_title'))}</h1><p class="section-sub">${esc(t('admin_sub'))}</p></div></div>
      <section class="admin-section">
        <div class="section-head-row"><h2>${esc(t('owner_title'))}</h2><span class="count-pill">${pendingCount} ${esc(t('st_pending'))}</span></div>
        <p class="section-sub">${esc(t('owner_sub'))}</p>
        ${requests.length ? `<div class="requests-list">${cards}</div>` : emptyState('checkCircle', t('owner_empty'), t('owner_sub'))}
      </section>
      <section class="admin-section">
        <div class="section-head-row"><h2>${esc(t('admin_messages'))}</h2><span class="count-pill">${openCount} ${esc(t('admin_open'))}</span></div>
        ${messages.length ? `<div class="requests-list">${msgCards}</div>` : emptyState('headset', t('admin_messages_empty'), t('support_desc'))}
      </section>
      <section class="admin-section">
        <div class="section-head-row"><h2>${esc(t('admin_users'))}</h2><span class="count-pill">${users.length}</span></div>
        ${users.length ? `<div class="admin-user-list">${userCards}</div>` : emptyState('users', t('admin_users_empty'), t('admin_sub'))}
      </section>
    </div>`,
  };
}

export { BILLING_KEY, APP_STATUSES };
