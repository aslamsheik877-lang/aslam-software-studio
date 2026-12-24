import {
  state, t, api, esc, qs, formatSalary, formatDate, categoryMeta, modeLabel, typeLabel, jobCard,
  lockBanner, emptyState, selected, checked, companyLogo, saveButton, renderDescription,
} from './core.js';
import { icon, logoMark } from './icons.js';
import { dailyTip } from './tips.js';

function optionList(values, current, allLabel, labelFn = (v) => v) {
  const first = allLabel != null ? `<option value="">${esc(allLabel)}</option>` : '';
  return first + values.map((v) => `<option value="${esc(v)}"${selected(current, v)}>${esc(labelFn(v))}</option>`).join('');
}

function countryOptions(current, withAll = false) {
  const countries = state.meta.countries;
  const first = withAll ? `<option value="">${esc(t('all'))}</option>` : `<option value="">${esc(t('choose_country'))}</option>`;
  const sorted = [...countries].sort((a, b) => a.localeCompare(b));
  return first + sorted.map((c) => `<option value="${esc(c)}"${selected(current, c)}>${esc(c)}</option>`).join('');
}

function heroArt(job, matchScore) {
  if (!job) {
    return `<div class="hero-art" aria-hidden="true"><div class="art-blob"></div><div class="art-orbit orbit-a"></div><div class="art-orbit orbit-b"></div><div class="art-pill">${icon('zap', 16)} ${esc(t('trial_pill'))}</div></div>`;
  }
  const cat = categoryMeta(job.category);
  const pct = matchScore ?? 92;
  return `<div class="hero-art" aria-hidden="true">
    <div class="art-blob"></div>
    <div class="art-orbit orbit-a"></div>
    <div class="art-orbit orbit-b"></div>
    <div class="art-grid"></div>
    <div class="art-main">
      <div class="art-main-top">
        ${companyLogo(job)}
        <div><strong>${esc(job.company)}</strong><span>${icon('mapPin', 12)} ${esc(job.city)}, ${esc(job.country)}</span></div>
        <span class="art-dot"></span>
      </div>
      <div class="art-role">${esc(job.title)}</div>
      <div class="chip-row">
        <span class="chip tone-${cat.tone}">${icon(cat.icon, 13)} ${esc(job.category)}</span>
        <span class="chip">${esc(modeLabel(job.workMode))}</span>
      </div>
      <div class="art-main-foot">
        <span class="art-salary">${esc(formatSalary(job))}</span>
        <span class="match-pill">${icon('sparkles', 14)} ${esc(t('match', { n: pct }))}</span>
      </div>
      <div class="art-progress"><span style="width:${pct}%"></span></div>
    </div>
    <div class="art-float art-float-a">
      <span class="art-float-icon">${icon('globe', 19)}</span>
      <div><strong>${esc(state.meta.stats.countries)}</strong><span>${esc(t('stat_countries'))}</span></div>
    </div>
    <div class="art-float art-float-b">
      <span class="art-float-icon">${icon('sparkles', 19)}</span>
      <div><strong>${esc(state.meta.stats.categories)}</strong><span>${esc(t('stat_categories'))}</span></div>
    </div>
    <div class="art-pill">${icon('zap', 16)} ${esc(t('trial_pill'))}</div>
  </div>`;
}

export async function homePage() {
  const data = await api('/jobs?sort=featured');
  const jobs = data.jobs || [];
  const meta = state.meta;
  const cats = meta.categories;
  const shownCats = state.homeCatsAll ? cats : cats.slice(0, 16);
  const featured = jobs.slice(0, 6);
  const roleHref = state.me
    ? { seeker: '#/jobs', employer: '#/post', recruiter: '#/talent' }
    : { seeker: '#/signup?role=seeker', employer: '#/signup?role=employer', recruiter: '#/signup?role=recruiter' };

  const countryList = (meta.filters.countries || []).filter((c) => c !== 'Global').sort((a, b) => a.localeCompare(b));
  const whereOptions = `<option value="">${esc(t('search_where'))}</option>` + countryList.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');

  const hero = `<section class="hero">
    <div class="container hero-grid">
      <div class="hero-copy">
        <p class="eyebrow pill-eyebrow"><span class="pulse-dot"></span>${esc(t('hero_eyebrow'))}</p>
        <h1 class="hero-title">${esc(t('hero_title'))} <span class="accent">${esc(t('hero_accent'))}<svg class="title-scribble" viewBox="0 0 220 16" preserveAspectRatio="none" aria-hidden="true"><path d="M4 11C42 3 96 2 132 7c30 4 54 5 84 1" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round"/></svg></span></h1>
        <p class="hero-sub">${esc(t('hero_sub'))}</p>
        <form class="search-card" data-form="hero-search" role="search">
          <label class="search-field search-role">
            <span class="visually-hidden">${esc(t('search_role'))}</span>
            ${icon('search', 20)}
            <input type="search" name="q" placeholder="${esc(t('search_role'))}" autocomplete="off" maxlength="80">
          </label>
          <label class="search-field search-where">
            <span class="visually-hidden">${esc(t('search_where'))}</span>
            ${icon('mapPin', 20)}
            <select name="country">${whereOptions}</select>
          </label>
          <button class="btn btn-primary btn-lg search-submit" type="submit">${esc(t('search_btn'))} ${icon('arrowRight', 18)}</button>
        </form>
        <div class="popular-row">
          <span>${esc(t('popular'))}</span>
          <a class="popular-chip" href="#/jobs?mode=remote">${esc(t('pop_remote'))}</a>
          <a class="popular-chip" href="#/jobs?q=supervisor">${esc(t('pop_supervisor'))}</a>
          <a class="popular-chip" href="#/jobs?category=${encodeURIComponent('Healthcare & Nursing')}">${esc(t('pop_healthcare'))}</a>
          <a class="popular-chip" href="#/jobs?country=${encodeURIComponent('Saudi Arabia')}">${esc(t('pop_saudi'))}</a>
          <a class="popular-chip" href="#/jobs?category=${encodeURIComponent('Technology & IT')}">${esc(t('pop_tech'))}</a>
        </div>
        <p class="trust-line">${icon('checkCircle', 16)} ${esc(t('trust'))}</p>
      </div>
      ${heroArt(jobs[0], jobs[0]?.matchScore)}
    </div>
  </section>`;

  const marquee = `<div class="marquee" aria-hidden="true"><div class="marquee-track">${cats.concat(cats).map((c) => `<span>${esc(c.name)}</span><i>✦</i>`).join('')}</div></div>`;

  const stats = `<section class="stats-strip"><div class="container stats-grid">
    <div class="stat"><strong>${meta.stats.jobs}</strong><span>${esc(t('stat_jobs'))}</span></div>
    <div class="stat"><strong>${meta.stats.countries}</strong><span>${esc(t('stat_countries'))}</span></div>
    <div class="stat"><strong>${meta.stats.categories}</strong><span>${esc(t('stat_categories'))}</span></div>
    <div class="stat"><strong>${meta.stats.languages}</strong><span>${esc(t('stat_languages'))}</span></div>
  </div></section>`;

  const tip = dailyTip(state.lang);
  const daily = `<div class="container daily-tip-wrap">
    <aside class="daily-tip">
      <span class="daily-tip-icon">${icon('sparkles', 22)}</span>
      <div class="daily-tip-body">
        <p class="eyebrow">${esc(tip.label)} · ${esc(tip.dateLabel)}</p>
        <p class="daily-tip-text">${esc(tip.text)}</p>
      </div>
    </aside>
  </div>`;

  const roles = `<section class="section roles-section" id="employers">
    <div class="container">
      <div class="section-head">
        <div><p class="eyebrow">${esc(t('roles_eyebrow'))}</p><h2>${esc(t('roles_title'))}</h2></div>
      </div>
      <div class="role-grid">
        <article class="role-card role-seeker">
          <span class="role-num">01</span>
          <span class="role-icon">${icon('briefcase', 26)}</span>
          <h3>${esc(t('seeker_title'))}</h3>
          <p>${esc(t('seeker_desc'))}</p>
          <a class="btn btn-dark" href="${roleHref.seeker}">${esc(t('seeker_cta'))} ${icon('arrowRight', 16)}</a>
        </article>
        <article class="role-card role-employer">
          <span class="role-num">02</span>
          <span class="role-icon">${icon('building', 26)}</span>
          <h3>${esc(t('employer_title'))}</h3>
          <p>${esc(t('employer_desc'))}</p>
          <a class="btn btn-dark" href="${roleHref.employer}">${esc(t('employer_cta'))} ${icon('arrowRight', 16)}</a>
        </article>
        <article class="role-card role-recruiter">
          <span class="role-num">03</span>
          <span class="role-icon">${icon('users', 26)}</span>
          <h3>${esc(t('recruiter_title'))}</h3>
          <p>${esc(t('recruiter_desc'))}</p>
          <a class="btn btn-dark" href="${roleHref.recruiter}">${esc(t('recruiter_cta'))} ${icon('arrowRight', 16)}</a>
        </article>
      </div>
    </div>
  </section>`;

  const categories = `<section class="section categories-section" id="categories">
    <div class="container">
      <div class="section-head">
        <div><p class="eyebrow">${esc(t('cats_eyebrow'))}</p><h2>${esc(t('cats_title'))}</h2><p class="section-sub">${esc(t('cats_sub'))}</p></div>
      </div>
      <div class="cat-grid">
        ${shownCats.map((c) => `<a class="cat-card tone-${c.tone}" href="#/jobs?category=${encodeURIComponent(c.name)}">
          <span class="cat-icon">${icon(c.icon, 22)}</span>
          <span class="cat-name">${esc(c.name)}</span>
          <span class="cat-arrow">${icon('arrowUpRight', 16)}</span>
        </a>`).join('')}
      </div>
      ${cats.length > 16 ? `<div class="center-row"><button class="btn btn-outline" type="button" data-action="toggle-cats">${esc(state.homeCatsAll ? t('cats_less') : t('cats_all', { n: cats.length }))} ${icon('chevronDown', 16)}</button></div>` : ''}
    </div>
  </section>`;

  const jobSection = `<section class="section jobs-section" id="open-jobs">
    <div class="container">
      <div class="section-head section-head-row">
        <div><p class="eyebrow">${esc(t('jobs_eyebrow'))}</p><h2>${esc(t('jobs_title'))}</h2><p class="section-sub">${esc(t('jobs_sub'))}</p></div>
        <a class="text-link" href="#/jobs">${esc(t('jobs_all'))} ${icon('arrowRight', 16)}</a>
      </div>
      ${featured.length ? `<div class="job-grid job-grid-home">${featured.map(jobCard).join('')}</div>` : emptyState('briefcase', t('no_jobs'), t('no_jobs_sub'))}
      ${data.locked ? `<div class="home-lock">${lockBanner(data)}</div>` : ''}
    </div>
  </section>`;

  const how = `<section class="section how-section">
    <div class="container">
      <div class="section-head"><div><p class="eyebrow">${esc(t('how_eyebrow'))}</p><h2>${esc(t('how_title'))}</h2></div></div>
      <div class="how-grid">
        <article class="how-card"><span class="how-num">1</span><h3>${esc(t('how_1'))}</h3><p>${esc(t('how_1d'))}</p></article>
        <article class="how-card"><span class="how-num">2</span><h3>${esc(t('how_2'))}</h3><p>${esc(t('how_2d'))}</p></article>
        <article class="how-card"><span class="how-num">3</span><h3>${esc(t('how_3'))}</h3><p>${esc(t('how_3d'))}</p></article>
      </div>
    </div>
  </section>`;

  const cta = `<section class="section cta-section"><div class="container">
    <div class="cta-band">
      <div class="cta-orbit cta-orbit-a"></div><div class="cta-orbit cta-orbit-b"></div>
      <div class="cta-copy"><p class="eyebrow light">${esc(t('trial_pill'))}</p><h2>${esc(t('cta_title'))}</h2><p>${esc(t('cta_sub'))}</p></div>
      <div class="cta-actions">
        <a class="btn btn-light btn-lg" href="${state.me ? '#/dashboard' : '#/signup'}">${esc(state.me ? t('nav_dashboard') : t('cta_btn'))} ${icon('arrowRight', 18)}</a>
        <a class="btn btn-outline-light btn-lg" href="#/plans">${esc(t('cta_secondary'))}</a>
      </div>
    </div>
  </div></section>`;

  return { html: hero + marquee + stats + daily + roles + categories + jobSection + how + cta };
}

function filterSelect(name, label, values, current, allLabel, labelFn) {
  return `<label class="field field-compact"><span>${esc(label)}</span><select name="${name}" data-autosubmit>${optionList(values, current, allLabel, labelFn)}</select></label>`;
}

export async function jobsPage() {
  const q = state.route.query;
  const params = new URLSearchParams();
  for (const key of ['q', 'category', 'country', 'region', 'mode', 'type', 'sort']) if (q[key]) params.set(key, q[key]);
  const data = await api('/jobs' + (params.toString() ? `?${params}` : ''));
  const meta = state.meta;
  const { category = '', country = '', region = '', mode = '', type = '', sort = 'featured', q: query = '' } = q;
  const activeFilters = ['q', 'category', 'country', 'region', 'mode', 'type'].some((k) => q[k]);

  const form = `<form id="job-filters" class="filter-panel" data-form="job-filters">
    <div class="filter-head"><span>${icon('filter', 18)} <strong>${esc(t('f_sort'))}</strong></span><a class="filter-clear" href="#/jobs">${esc(t('f_clear'))}</a></div>
    <label class="field field-compact"><span>${esc(t('search'))}</span>
      <span class="input-icon">${icon('search', 17)}<input type="search" name="q" value="${esc(query)}" placeholder="${esc(t('search_role'))}" maxlength="80"></span>
    </label>
    ${filterSelect('category', t('f_category'), meta.categories.map((c) => c.name), category, t('all'))}
    ${filterSelect('country', t('f_country'), meta.filters.countries || [], country, t('all'))}
    ${filterSelect('region', t('f_region'), meta.regions, region, t('all'))}
    <div class="filter-two">
      ${filterSelect('mode', t('f_mode'), meta.workModes, mode, t('all'), modeLabel)}
      ${filterSelect('type', t('f_type'), meta.jobTypes, type, t('all'), typeLabel)}
    </div>
    <label class="field field-compact"><span>${esc(t('f_sort'))}</span><select name="sort" data-autosubmit>
      <option value="featured"${selected(sort, 'featured')}>${esc(t('sort_featured'))}</option>
      <option value="newest"${selected(sort, 'newest')}>${esc(t('sort_newest'))}</option>
      ${state.me?.role === 'seeker' ? `<option value="match"${selected(sort, 'match')}>${esc(t('sort_match'))}</option>` : ''}
    </select></label>
    <button class="btn btn-primary btn-block filter-submit" type="submit">${esc(t('search_btn'))}</button>
  </form>`;

  const content = data.jobs.length
    ? `<div class="job-grid">${data.jobs.map(jobCard).join('')}</div>`
    : emptyState('search', t('no_jobs'), t('no_jobs_sub'), activeFilters ? `<a class="btn btn-dark" href="#/jobs">${esc(t('f_clear'))}</a>` : '');

  return {
    html: `<div class="container page-wrap">
      <div class="page-head">
        <div><p class="eyebrow">${esc(t('nav_jobs'))}</p><h1>${esc(t('jobs_title'))}</h1></div>
        <span class="count-pill">${esc(t('results', { n: data.total }))}</span>
      </div>
      ${state.me ? '' : `<div class="visitor-strip"><span>${icon('zap', 18)} ${esc(t('trial_pill'))}</span><a href="#/signup?role=seeker">${esc(t('nav_join'))} ${icon('arrowRight', 15)}</a></div>`}
      <div class="jobs-layout">
        <aside class="jobs-side">${form}</aside>
        <section class="jobs-results" aria-live="polite">
          ${lockBanner(data)}
          ${content}
        </section>
      </div>
    </div>`,
  };
}

export function applyModalHtml(job) {
  return `<div class="modal-head">
      <span class="modal-icon tone-${categoryMeta(job.category).tone}">${icon('briefcase', 22)}</span>
      <div><h2 id="modal-title">${esc(t('apply_title'))}</h2><p>${esc(job.title)} · ${esc(job.company)}</p></div>
    </div>
    <form data-form="apply" data-job-id="${job.id}" class="form-stack">
      <label class="field"><span>${esc(t('cover_label'))}</span>
        <textarea name="coverNote" rows="4" maxlength="600" placeholder="${esc(t('cover_ph'))}"></textarea>
      </label>
      <p class="field-hint">${esc(t('cover_hint'))}</p>
      <div class="modal-actions">
        <button class="btn btn-ghost" type="button" data-action="close-modal">${esc(t('cancel'))}</button>
        <button class="btn btn-primary" type="submit">${esc(t('send_apply'))} ${icon('arrowRight', 16)}</button>
      </div>
    </form>`;
}

function unavailableView() {
  return `<div class="container page-wrap"><div class="empty-state notice-card">
    <span class="empty-icon">${icon('briefcase', 28)}</span>
    <h1>${esc(t('job_unavailable'))}</h1>
    <a class="btn btn-primary" href="#/jobs">${esc(t('back_jobs'))} ${icon('arrowRight', 16)}</a>
  </div></div>`;
}

export async function jobPage() {
  const id = Number(state.route.parts[1]);
  if (!Number.isInteger(id) || id < 1) return { html: unavailableView() };
  let data;
  try {
    data = await api(`/jobs/${id}`);
  } catch (err) {
    if (err?.error === 'job_not_found' || err?.error === 'not_found') return { html: unavailableView() };
    throw err;
  }
  const job = data.job;
  state.viewJob = job;
  const cat = categoryMeta(job.category);
  let simResp = await api(`/jobs?sort=featured&category=${encodeURIComponent(job.category)}`).catch(() => ({ jobs: [] }));
  let similar = (simResp.jobs || []).filter((j) => j.id !== job.id).slice(0, 3);
  if (!similar.length) {
    const fallback = await api('/jobs?sort=featured').catch(() => ({ jobs: [] }));
    similar = (fallback.jobs || []).filter((j) => j.id !== job.id).slice(0, 3);
  }

  const backHref = '#/jobs';
  const loginHref = `#/login?next=${encodeURIComponent(`#/job/${job.id}`)}`;

  let applyArea;
  if (job.source && job.sourceUrl) {
    // Remote OK asks for a followed link back to the original job page.
    const rel = job.source === 'Remote OK' ? 'noopener' : 'nofollow noopener';
    applyArea = `<a class="btn btn-primary btn-block btn-lg" href="${esc(job.sourceUrl)}" target="_blank" rel="${rel}">${esc(t('apply_external', { source: job.source }))} ${icon('arrowUpRight', 17)}</a>
      <p class="apply-note">${icon('info', 15)} ${esc(t('source_apply_note'))}</p>`;
  } else if (!state.me) {
    applyArea = `<a class="btn btn-primary btn-block btn-lg" href="${loginHref}">${esc(t('signin_apply'))} ${icon('arrowRight', 17)}</a>
      <p class="apply-note">${icon('zap', 15)} ${esc(t('trust'))}</p>`;
  } else if (state.me.role === 'seeker') {
    applyArea = job.applied
      ? `<div class="applied-box">${icon('checkCircle', 20)}<span>${esc(t('applied'))}</span></div>
         <a class="btn btn-dark btn-block" href="#/applications">${esc(t('track_apps'))} ${icon('arrowRight', 16)}</a>`
      : `<button class="btn btn-primary btn-block btn-lg" type="button" data-action="open-apply" data-id="${job.id}">${esc(t('apply'))} ${icon('arrowRight', 17)}</button>`;
  } else {
    applyArea = `<p class="apply-note strong">${esc(t('post_like_this'))}</p>
      <a class="btn btn-dark btn-block" href="#/post">${esc(t('post_role'))} ${icon('arrowRight', 16)}</a>`;
  }

  const facts = `<dl class="detail-facts">
    <div><dt>${icon('creditCard', 16)} ${esc(t('salary'))}</dt><dd>${esc(formatSalary(job))}</dd></div>
    <div><dt>${icon('mapPin', 16)} ${esc(t('location'))}</dt><dd>${esc(job.city)}, ${esc(job.country)}</dd></div>
    <div><dt>${icon('briefcase', 16)} ${esc(t('f_mode'))}</dt><dd>${esc(modeLabel(job.workMode))} · ${esc(typeLabel(job.jobType))}</dd></div>
    <div><dt>${icon('clock', 16)} ${esc(t('posted_label'))}</dt><dd>${esc(formatDate(job.createdAt))}</dd></div>
  </dl>`;

  return {
    html: `<div class="container page-wrap detail-wrap">
      <a class="back-link" href="${backHref}">${icon('arrowRight', 16, 'back-icon')} ${esc(t('back_jobs'))}</a>
      ${job.source ? `<div class="source-note"><span class="source-icon">${icon('info', 19)}</span><div><strong>${esc(t('source_title', { source: job.source }))}</strong><p>${esc(t('source_desc', { source: job.source }))}</p></div></div>` : ''}
      <div class="detail-grid">
        <div class="detail-main">
          <section class="detail-hero">
            <div class="detail-head">
              ${companyLogo(job, 'lg')}
              <div class="detail-co"><strong>${esc(job.company)}</strong><span>${icon('mapPin', 14)} ${esc(job.city)}, ${esc(job.country)}</span></div>
              ${saveButton(job)}
            </div>
            <h1>${esc(job.title)}</h1>
            <div class="chip-row">
              <span class="chip chip-cat tone-${cat.tone}">${icon(cat.icon, 14)} ${esc(job.category)}</span>
              <span class="chip">${esc(modeLabel(job.workMode))}</span>
              <span class="chip">${esc(typeLabel(job.jobType))}</span>
              ${job.source ? `<span class="chip chip-source">${esc(t('via_source', { source: job.source }))}</span>` : ''}
            </div>
            ${job.matchScore != null ? `<div class="detail-match">${icon('sparkles', 16)} ${esc(t('match', { n: job.matchScore }))}</div>` : ''}
          </section>
          <section class="detail-section">
            <h2>${esc(t('about_role'))}</h2>
            <div class="desc-body">${renderDescription(job.description)}</div>
          </section>
          <section class="detail-section">
            <h2>${esc(t('skills'))}</h2>
            <div class="chip-row">${job.skills.map((s) => `<span class="chip chip-skill">${esc(s)}</span>`).join('')}</div>
          </section>
          ${job.benefits.length ? `<section class="detail-section"><h2>${esc(t('benefits'))}</h2><ul class="benefit-list">${job.benefits.map((b) => `<li>${icon('checkCircle', 17)} <span>${esc(b)}</span></li>`).join('')}</ul></section>` : ''}
        </div>
        <aside class="detail-side">
          <div class="apply-card">
            <div class="apply-salary">${esc(formatSalary(job))}</div>
            ${facts}
            <div class="apply-actions">${applyArea}</div>
            <button class="btn btn-ghost btn-block copy-btn" type="button" data-action="copy-link">${icon('link', 16)} ${esc(t('copy'))}</button>
          </div>
        </aside>
      </div>
      ${similar.length ? `<section class="similar-section">
        <div class="section-head section-head-row"><h2>${esc(t('similar'))}</h2><a class="text-link" href="#/jobs?category=${encodeURIComponent(job.category)}">${esc(t('jobs_all'))} ${icon('arrowRight', 16)}</a></div>
        <div class="job-grid job-grid-3">${similar.map(jobCard).join('')}</div>
      </section>` : ''}
    </div>`,
  };
}

function authAside() {
  return `<aside class="auth-aside">
    <div class="auth-aside-orb orb-a"></div><div class="auth-aside-orb orb-b"></div>
    <div class="auth-aside-inner">
      <span class="auth-aside-mark">${logoMark(46)}</span>
      <h2>${esc(t('cta_title'))}</h2>
      <p>${esc(t('cta_sub'))}</p>
      <ul class="auth-points">
        <li><span>${icon('check', 16)}</span>${esc(t('auth_side_1'))}</li>
        <li><span>${icon('check', 16)}</span>${esc(t('auth_side_2'))}</li>
        <li><span>${icon('check', 16)}</span>${esc(t('auth_side_3'))}</li>
      </ul>
      <div class="auth-mini">
        <div class="auth-mini-avatars"><span>A</span><span>M</span><span>S</span><span>+</span></div>
        <p>${esc(t('stat_jobs'))}: <strong>${state.meta.stats.jobs}</strong> · ${esc(t('stat_countries'))}: <strong>${state.meta.stats.countries}</strong></p>
      </div>
    </div>
  </aside>`;
}

export function loginPage() {
  const next = state.route.query.next || '';
  const safeNext = next.startsWith('#/') && !next.startsWith('#/login') && !next.startsWith('#/signup') ? next : '';
  return {
    html: `<section class="auth-page"><div class="container auth-grid">
      <div class="auth-card">
        <a class="brand auth-brand" href="#/">${logoMark(36)}<span class="brand-word">Atlas<span>Hire</span></span></a>
        <h1>${esc(t('signin_title'))}</h1>
        <p class="auth-sub">${esc(t('signin_sub'))}</p>
        <form class="form-stack" data-form="login">
          <input type="hidden" name="next" value="${esc(safeNext)}">
          <label class="field"><span>${esc(t('form_email'))}</span><input type="email" name="email" required autocomplete="email" maxlength="254" placeholder="you@example.com"></label>
          <label class="field"><span>${esc(t('form_password'))}</span><input type="password" name="password" required minlength="8" autocomplete="current-password" placeholder="••••••••"></label>
          <button class="btn btn-primary btn-block btn-lg" type="submit">${esc(t('signin_btn'))} ${icon('arrowRight', 17)}</button>
        </form>
        <p class="auth-switch">${esc(t('no_account'))} <a href="#/signup">${esc(t('signup_link'))} ${icon('arrowRight', 14)}</a></p>
        <p class="auth-terms">${icon('shield', 15)} ${esc(t('terms_note'))}</p>
      </div>
      ${authAside()}
    </div></section>`,
  };
}

export function signupPage() {
  const wanted = state.route.query.role;
  const role = ['seeker', 'employer', 'recruiter'].includes(wanted) ? wanted : 'seeker';
  return {
    html: `<section class="auth-page"><div class="container auth-grid">
      <div class="auth-card auth-card-wide">
        <a class="brand auth-brand" href="#/">${logoMark(36)}<span class="brand-word">Atlas<span>Hire</span></span></a>
        <h1>${esc(t('signup_title'))}</h1>
        <p class="auth-sub">${esc(t('signup_sub'))}</p>
        <form class="form-stack" data-form="signup">
          <fieldset class="role-picker">
            <legend>${esc(t('form_role'))}</legend>
            <div class="role-options">
              <label class="role-option"><input type="radio" name="role" value="seeker"${checked(role === 'seeker')}><span class="role-option-inner">${icon('briefcase', 18)}<span>${esc(t('role_seeker'))}</span></span></label>
              <label class="role-option"><input type="radio" name="role" value="employer"${checked(role === 'employer')}><span class="role-option-inner">${icon('building', 18)}<span>${esc(t('role_employer'))}</span></span></label>
              <label class="role-option"><input type="radio" name="role" value="recruiter"${checked(role === 'recruiter')}><span class="role-option-inner">${icon('users', 18)}<span>${esc(t('role_recruiter'))}</span></span></label>
            </div>
          </fieldset>
          <div class="form-two">
            <label class="field"><span>${esc(t('form_name'))}</span><input type="text" name="name" required minlength="2" maxlength="80" autocomplete="name"></label>
            <label class="field"><span>${esc(t('form_email'))}</span><input type="email" name="email" required autocomplete="email" maxlength="254" placeholder="you@example.com"></label>
          </div>
          <div class="form-two">
            <label class="field"><span>${esc(t('form_password'))}</span><input type="password" name="password" required minlength="8" maxlength="128" autocomplete="new-password" placeholder="••••••••"><small class="field-hint">${esc(t('pass_hint'))}</small></label>
            <label class="field"><span>${esc(t('form_whatsapp'))} <b>*</b></span><input type="tel" name="whatsapp" required minlength="8" maxlength="20" autocomplete="tel" inputmode="tel" placeholder="${esc(t('whatsapp_ph'))}"><small class="field-hint">${esc(t('whatsapp_hint'))}</small></label>
          </div>
          <div class="form-two">
            <label class="field"><span>${esc(t('form_country'))}</span><select name="country" required>${countryOptions('')}</select></label>
            <label class="field company-field${role === 'seeker' ? ' is-hidden' : ''}"><span>${esc(t('form_company'))} <em>${esc(t('optional'))}</em></span><input type="text" name="companyName" maxlength="100" placeholder="${esc(t('form_company_ph'))}"></label>
          </div>
          <button class="btn btn-primary btn-block btn-lg" type="submit">${esc(t('signup_btn'))} ${icon('arrowRight', 17)}</button>
        </form>
        <p class="auth-switch">${esc(t('have_account'))} <a href="#/login">${esc(t('signin_link'))} ${icon('arrowRight', 14)}</a></p>
        <p class="auth-terms">${icon('shield', 15)} ${esc(t('terms_note'))}</p>
      </div>
      ${authAside()}
    </div></section>`,
  };
}

export function notFoundPage() {
  return {
    html: `<div class="container page-wrap"><div class="empty-state notice-card">
      <span class="empty-icon">${icon('compass', 28)}</span>
      <h1>404</h1>
      <p>${esc(t('job_unavailable'))}</p>
      <a class="btn btn-primary" href="#/">AtlasHire ${icon('arrowRight', 16)}</a>
    </div></div>`,
  };
}
