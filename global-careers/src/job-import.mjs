// Daily real-job importer.
// Sources: Jobicy, Himalayas, Remote OK and Remotive public job APIs, plus Jooble
// when JOOBLE_API_KEY is set (Jooble covers Saudi / Gulf local jobs). Each board
// allows job boards to show its listings when the board is credited as the
// source and every Apply button opens the original listing on that board.
// The importer adds up to 5 new jobs per UTC day (spread across the sources)
// and removes old ones.

import { db } from './db.mjs';
import { CATEGORY_NAMES, COUNTRIES, CURRENCIES, JOB_TYPES } from './catalog.mjs';
import { companyTone } from './seed-data.mjs';

export const DAILY_IMPORT_LIMIT = 5;
const KEEP_DAYS = 21;
const USER_AGENT = 'AtlasHire/1.0 (job board; source credited to the original board)';

const GEO_ALIASES = {
  usa: 'United States',
  us: 'United States',
  'united states of america': 'United States',
  uk: 'United Kingdom',
  'great britain': 'United Kingdom',
  uae: 'United Arab Emirates',
  'south korea': 'South Korea',
  'republic of korea': 'South Korea',
  czechia: 'Czechia',
  'czech republic': 'Czechia',
};
const GLOBAL_GEOS = new Set([
  'anywhere', 'worldwide', 'global', 'remote', 'europe', 'asia', 'africa', 'americas',
  'emea', 'apac', 'latam', 'latin america', 'north america', 'south america', 'oceania', 'middle east',
]);
const COUNTRY_BY_LOWER = new Map(COUNTRIES.map((c) => [c.toLowerCase(), c]));

const TYPE_MAP = {
  'full-time': 'full-time',
  'part-time': 'part-time',
  contract: 'contract',
  contractor: 'contract',
  freelance: 'freelance',
  internship: 'internship',
};

// Category keyword hints. Title hits score 3, industry hits score 2, text hits score 1.
const CATEGORY_HINTS = [
  ['Technology & IT', ['software', 'developer', 'devops', 'cloud', 'backend', 'frontend', 'full stack', 'fullstack', 'platform', 'sysadmin', 'it support', 'qa engineer', 'mobile', 'android', 'ios', 'web developer', 'site reliability', 'security engineer', 'data engineer', 'database administrator', 'network engineer']],
  ['AI & Data', ['machine learning', 'artificial intelligence', 'data scientist', 'data analyst', 'data science', 'analytics', 'llm', 'nlp', 'computer vision', 'ml engineer', 'ai engineer', 'prompt']],
  ['Design & Creative', ['designer', 'ux', 'ui ', 'creative', 'brand', 'illustrator', 'video editor', 'motion graphics', 'graphic design']],
  ['Marketing & Growth', ['marketing', 'seo', 'growth', 'content', 'social media', 'copywriter', 'community manager', 'affiliate', 'lifecycle']],
  ['Sales & Business Development', ['sales', 'business development', 'account executive', 'partnerships', 'revenue']],
  ['Customer Support & Admin', ['customer support', 'customer success', 'customer service', 'help desk', 'administrative', 'virtual assistant', 'receptionist', 'call center', 'support specialist', 'support engineer', 'booking coordinator']],
  ['Finance & Accounting', ['finance', 'accounting', 'accountant', 'bookkeeper', 'controller', 'payroll', 'audit']],
  ['Human Resources', ['recruiter', 'recruiting', 'human resources', 'people operations', 'talent acquisition', 'hr ']],
  ['Healthcare & Nursing', ['nurse', 'nursing', 'healthcare', 'medical', 'clinical', 'therapist', 'pharmac']],
  ['Education & Training', ['teacher', 'tutor', 'instructor', 'education', 'trainer', 'curriculum']],
  ['Legal & Compliance', ['legal', 'compliance', 'paralegal', 'lawyer', 'counsel', 'attorney']],
  ['Writing & Translation', ['writer', 'editor', 'translator', 'translation', 'proofreader', 'technical writer']],
  ['Engineering', ['mechanical engineer', 'electrical engineer', 'civil engineer', 'structural', 'engineering manager', 'hardware engineer']],
  ['Logistics & Supply Chain', ['logistics', 'supply chain', 'warehouse', 'procurement', 'inventory', 'operations coordinator', 'operations manager']],
  ['Hospitality & Tourism', ['hospitality', 'hotel', 'travel', 'tourism', 'restaurant']],
  ['Consulting & Strategy', ['consultant', 'consulting', 'strategy', 'advisory']],
  ['Media & Communication', ['journalist', 'media', 'communications', 'public relations', 'podcast', 'broadcast']],
  ['Retail & E-commerce', ['ecommerce', 'e-commerce', 'retail', 'shopify', 'amazon']],
  ['Science & Research', ['research', 'scientist', 'laboratory', 'postdoc']],
  ['Nonprofit & Social Work', ['nonprofit', 'non-profit', 'social work', 'volunteer']],
  ['Sports, Beauty & Wellness', ['fitness', 'wellness', 'beauty', 'yoga', 'personal trainer']],
  ['Security & Safety', ['safety', 'security officer', 'guard']],
  ['Telecom', ['telecom', 'telecommunications']],
  ['Construction & Real Estate', ['construction', 'real estate', 'property']],
  ['Oil, Gas & Energy', ['oil', 'gas', 'energy', 'renewable', 'solar']],
  ['Mining & Metals', ['mining', 'metals']],
  ['Manufacturing & Production', ['production', 'manufacturing', 'factory', 'assembler']],
  ['Transport & Drivers', ['driver', 'truck', 'delivery', 'courier', 'fleet']],
  ['Aviation & Maritime', ['aviation', 'pilot', 'maritime', 'shipping', 'marine']],
  ['Agriculture & Environment', ['agriculture', 'farm', 'environmental', 'sustainability']],
  ['Government & Public Sector', ['government', 'public sector', 'policy']],
  ['Insurance', ['insurance', 'underwriter', 'claims']],
  ['Facilities & Cleaning', ['facilities', 'cleaning', 'janitorial', 'housekeeping']],
  ['Food & Beverage', ['chef', 'cook', 'barista', 'food', 'beverage', 'kitchen']],
  ['Procurement & Quality', ['procurement', 'quality assurance', 'quality control']],
  ['Skilled Trades', ['electrician', 'plumber', 'welder', 'carpenter', 'technician', 'mechanic']],
].filter(([name]) => CATEGORY_NAMES.includes(name));

const SKILL_WORDS = [
  'JavaScript', 'TypeScript', 'React', 'Node.js', 'Python', 'SQL', 'AWS', 'Azure', 'Docker', 'Kubernetes',
  'Excel', 'Salesforce', 'HubSpot', 'Figma', 'Photoshop', 'SEO', 'Content Marketing', 'Project Management',
  'Customer Service', 'Communication', 'Leadership', 'Data Analysis', 'Git', 'Java', 'Go', 'Ruby', 'PHP',
  'Laravel', 'HTML', 'CSS', 'Marketing', 'Sales', 'Recruiting', 'Accounting', 'QuickBooks', 'Translation',
  'Writing', 'Editing', 'Agile', 'Scrum', 'Product Management', 'Zendesk', 'Shopify', 'Social Media',
];

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#x27': "'" };

function decodeEntities(value) {
  return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, name) => {
    const key = name.toLowerCase();
    if (ENTITIES[key]) return ENTITIES[key];
    if (key.startsWith('#x')) return String.fromCodePoint(parseInt(key.slice(2), 16) || 32);
    if (key.startsWith('#')) return String.fromCodePoint(parseInt(key.slice(1), 10) || 32);
    return match;
  });
}

export function htmlToText(html) {
  return decodeEntities(String(html || '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/(p|div|h[1-6]|li|ul|ol|tr)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function cleanLine(value, max) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function matchCountry(text) {
  const lower = text.trim().toLowerCase().replace(/\s+only$/i, '');
  if (!lower || GLOBAL_GEOS.has(lower)) return null;
  return COUNTRY_BY_LOWER.get(lower) || GEO_ALIASES[lower] || COUNTRIES.find((c) => lower.includes(c.toLowerCase())) || null;
}

function pickGeo(rawGeo) {
  const raw = cleanLine(rawGeo, 120);
  if (!raw) return { country: 'Global', city: 'Remote' };
  for (const part of raw.split(/[;,|/]/)) {
    const country = matchCountry(part);
    if (country) return { country, city: 'Remote' };
  }
  return { country: 'Global', city: 'Remote' };
}

function normalizeType(value) {
  const v = String(value || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
  return TYPE_MAP[v] && JOB_TYPES.includes(TYPE_MAP[v]) ? TYPE_MAP[v] : null;
}

function pickJobType(values) {
  for (const value of values || []) {
    const type = normalizeType(value);
    if (type) return type;
  }
  return 'full-time';
}

function pickCategory(titleRaw, industryRaw, description) {
  const title = String(titleRaw || '').toLowerCase();
  const industry = String(industryRaw || '').toLowerCase();
  const body = description.slice(0, 700).toLowerCase();
  let best = null;
  let bestScore = 0;
  for (const [name, words] of CATEGORY_HINTS) {
    let score = 0;
    for (const word of words) {
      if (title.includes(word)) score += 3;
      if (industry.includes(word)) score += 2;
      if (body.includes(word)) score += 1;
    }
    if (score > bestScore) { best = name; bestScore = score; }
  }
  return best || 'Consulting & Strategy';
}

function pickSkills(text) {
  const lower = text.toLowerCase();
  const found = [];
  for (const skill of SKILL_WORDS) {
    const needle = skill.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(^|[^a-z0-9])${needle}([^a-z0-9]|$)`, 'i').test(lower)) found.push(skill);
    if (found.length >= 6) break;
  }
  return found;
}

function pickSalary(raw) {
  const min = Number(raw.salaryMin);
  const max = Number(raw.salaryMax);
  if (!Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || max < min) return null;
  const currency = String(raw.salaryCurrency || 'USD').toUpperCase();
  if (!CURRENCIES.includes(currency)) return null;
  const periodRaw = String(raw.salaryPeriod || '').toLowerCase();
  let salaryPeriod = null;
  if (periodRaw.includes('year') || periodRaw.includes('annual')) salaryPeriod = 'year';
  else if (periodRaw.includes('month')) salaryPeriod = 'month';
  if (!salaryPeriod) return null;
  return { min: Math.round(min), max: Math.round(max), currency, salaryPeriod };
}

// Shared row builder used by every source mapper.
function buildJob({ title, company, sourceName, sourceId, sourceUrl, sourceDomain, descriptionHtml, excerptHtml, fallbackText, geoText, typeValues, industry, salary, extraText = '', city, workMode = 'remote' }) {
  let description = htmlToText(descriptionHtml);
  if (description.length < 40) description = htmlToText(excerptHtml);
  if (description.length < 40) description = fallbackText;
  description = description.slice(0, 3400).trim();
  description += `\n\nSource: ${sourceName} (${sourceDomain}). Apply on the original listing.`;

  const geo = pickGeo(geoText);
  return {
    title,
    company,
    companyTone: companyTone(company),
    country: geo.country,
    city: city || geo.city,
    region: workMode === 'remote' ? 'Remote' : geo.country,
    workMode,
    jobType: pickJobType(typeValues),
    category: pickCategory(title, industry, description),
    salaryMin: salary?.min ?? null,
    salaryMax: salary?.max ?? null,
    currency: salary?.currency ?? 'USD',
    salaryPeriod: salary?.salaryPeriod ?? 'year',
    description,
    skills: pickSkills(`${title} ${description} ${extraText}`),
    benefits: [],
    sourceName,
    sourceId,
    sourceUrl,
  };
}

// Convert one Jobicy job into a row object for our jobs table. Returns null when unusable.
export function mapJobicyJob(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const sourceUrl = String(raw.url || '').trim();
  if (!/^https:\/\/(www\.)?jobicy\.com\/jobs\//i.test(sourceUrl)) return null;
  const title = cleanLine(raw.jobTitle, 100);
  const company = cleanLine(raw.companyName, 80);
  const sourceId = cleanLine(raw.id ?? raw.jobSlug, 80);
  if (title.length < 3 || company.length < 2 || !sourceId) return null;
  return buildJob({
    title, company, sourceName: 'Jobicy', sourceId, sourceUrl, sourceDomain: 'jobicy.com',
    descriptionHtml: raw.jobDescription, excerptHtml: raw.jobExcerpt,
    fallbackText: `${title} at ${company}. Remote role listed on Jobicy.`,
    geoText: raw.jobGeo,
    typeValues: [
      ...(Array.isArray(raw.jobTypeSlugs) ? raw.jobTypeSlugs : []),
      ...(Array.isArray(raw.jobType) ? raw.jobType : [raw.jobType]),
    ],
    industry: Array.isArray(raw.jobIndustry) ? raw.jobIndustry.join(' ') : raw.jobIndustry,
    salary: pickSalary(raw),
  });
}

// Himalayas: Apply button must use applicationLink unchanged, with visible credit.
export function mapHimalayasJob(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const sourceUrl = String(raw.applicationLink || '').trim();
  if (!/^https:\/\/(www\.)?himalayas\.app\//i.test(sourceUrl)) return null;
  const title = cleanLine(raw.title, 100);
  const company = cleanLine(raw.companyName, 80);
  const sourceId = cleanLine(raw.guid || sourceUrl, 160);
  if (title.length < 3 || company.length < 2 || !sourceId) return null;
  const locations = Array.isArray(raw.locationRestrictions) ? raw.locationRestrictions : [];
  return buildJob({
    title, company, sourceName: 'Himalayas', sourceId, sourceUrl, sourceDomain: 'himalayas.app',
    descriptionHtml: raw.description, excerptHtml: raw.excerpt,
    fallbackText: `${title} at ${company}. Remote role listed on Himalayas.`,
    geoText: locations.join(', '),
    typeValues: [raw.employmentType],
    industry: [...(Array.isArray(raw.categories) ? raw.categories : []), ...(Array.isArray(raw.parentCategories) ? raw.parentCategories : [])].join(' '),
    salary: pickSalary({ salaryMin: raw.minSalary, salaryMax: raw.maxSalary, salaryCurrency: raw.currency, salaryPeriod: raw.salaryPeriod }),
  });
}

// Remote OK: credit "Remote OK" and link back to the original job page.
export function mapRemoteOkJob(raw) {
  if (!raw || typeof raw !== 'object' || raw.legal || raw.last_updated) return null;
  const sourceUrl = String(raw.url || raw.apply_url || '').trim();
  if (!/^https:\/\/(www\.)?remoteok\.com\//i.test(sourceUrl)) return null;
  const title = cleanLine(raw.position, 100);
  const company = cleanLine(raw.company, 80);
  const sourceId = cleanLine(raw.id ?? raw.slug, 80);
  if (title.length < 3 || company.length < 2 || !sourceId) return null;
  const tags = Array.isArray(raw.tags) ? raw.tags.join(' ') : '';
  return buildJob({
    title, company, sourceName: 'Remote OK', sourceId, sourceUrl, sourceDomain: 'remoteok.com',
    descriptionHtml: raw.description,
    fallbackText: `${title} at ${company}. Remote role listed on Remote OK.`,
    geoText: raw.location,
    typeValues: [],
    industry: tags,
    salary: pickSalary({ salaryMin: raw.salary_min, salaryMax: raw.salary_max, salaryCurrency: 'USD', salaryPeriod: 'yearly' }),
    extraText: tags,
  });
}

// Remotive: link back to the Remotive job URL and credit Remotive. Salary is free text, so it is skipped.
export function mapRemotiveJob(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const sourceUrl = String(raw.url || '').trim();
  if (!/^https:\/\/(www\.)?remotive\.com\/remote-jobs\//i.test(sourceUrl)) return null;
  const title = cleanLine(raw.title, 100);
  const company = cleanLine(raw.company_name, 80);
  const sourceId = cleanLine(raw.id, 80);
  if (title.length < 3 || company.length < 2 || !sourceId) return null;
  const tags = Array.isArray(raw.tags) ? raw.tags.join(' ') : '';
  return buildJob({
    title, company, sourceName: 'Remotive', sourceId, sourceUrl, sourceDomain: 'remotive.com',
    descriptionHtml: raw.description,
    fallbackText: `${title} at ${company}. Remote role listed on Remotive.`,
    geoText: raw.candidate_required_location,
    typeValues: [raw.job_type],
    industry: `${raw.category || ''} ${tags}`,
    salary: null,
    extraText: tags,
  });
}

// Jooble (Saudi Arabia feed): local jobs. Apply link must open the Jooble job page.
export function mapJoobleJob(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const sourceUrl = String(raw.link || raw.url || '').trim();
  if (!/^https:\/\/([a-z]{2}\.|www\.)?jooble\.org\//i.test(sourceUrl)) return null;
  const title = cleanLine(raw.title, 100);
  const company = cleanLine(raw.company || 'Employer on Jooble', 80);
  const sourceId = cleanLine(sourceUrl, 200);
  if (title.length < 3 || !sourceId) return null;
  const geoText = cleanLine(raw.location, 120);
  const geo = pickGeo(geoText);
  const firstPart = geoText.split(',')[0].trim();
  const city = firstPart && firstPart.toLowerCase() !== geo.country.toLowerCase() && !/^(remote|anywhere)$/i.test(firstPart) ? firstPart : undefined;
  const snippet = cleanLine(raw.snippet, 600);
  return buildJob({
    title, company, sourceName: 'Jooble', sourceId, sourceUrl, sourceDomain: 'jooble.org',
    descriptionHtml: '', fallbackText: snippet.length >= 40 ? snippet : `${title} at ${company}. Job listed on Jooble (${geoText || 'Saudi Arabia'}).`,
    geoText,
    typeValues: [raw.type],
    industry: `${raw.source || ''} ${raw.type || ''}`,
    salary: null,
    extraText: raw.source || '',
    city,
    workMode: geoText ? 'onsite' : 'remote',
  });
}

async function fetchJson(fetchImpl, url, label) {
  const res = await fetchImpl(url, {
    headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`${label} API returned ${res.status}`);
  return res.json();
}

async function fetchJobicy(fetchImpl) {
  const data = await fetchJson(fetchImpl, 'https://jobicy.com/api/jobs?count=20', 'Jobicy');
  if (!data || !Array.isArray(data.jobs)) throw new Error('Jobicy API response has no jobs list');
  return data.jobs;
}

async function fetchHimalayas(fetchImpl) {
  const data = await fetchJson(fetchImpl, 'https://himalayas.app/jobs/api', 'Himalayas');
  if (!data || !Array.isArray(data.jobs)) throw new Error('Himalayas API response has no jobs list');
  return data.jobs;
}

async function fetchRemoteOk(fetchImpl) {
  const data = await fetchJson(fetchImpl, 'https://remoteok.com/api', 'Remote OK');
  if (!Array.isArray(data)) throw new Error('Remote OK API response is not a list');
  // The first item is a legal notice, not a job.
  return data.filter((item) => item && typeof item === 'object' && !item.legal && !item.last_updated);
}

async function fetchRemotive(fetchImpl) {
  const data = await fetchJson(fetchImpl, 'https://remotive.com/api/remote-jobs?limit=50', 'Remotive');
  if (!data || !Array.isArray(data.jobs)) throw new Error('Remotive API response has no jobs list');
  return data.jobs;
}

export const JOB_SOURCES = [
  { name: 'Jobicy', fetch: fetchJobicy, map: mapJobicyJob },
  { name: 'Himalayas', fetch: fetchHimalayas, map: mapHimalayasJob },
  { name: 'Remote OK', fetch: fetchRemoteOk, map: mapRemoteOkJob },
  { name: 'Remotive', fetch: fetchRemotive, map: mapRemotiveJob },
];

const JOOBLE_DEFAULT_KEYWORDS = 'engineer,developer,accountant,sales,designer,teacher,nurse,driver,technician,manager';

async function fetchJooble(fetchImpl, key, location, keywords) {
  const all = [];
  const seen = new Set();
  let lastError = null;
  for (const keyword of keywords) {
    try {
      const res = await fetchImpl(`https://sa.jooble.org/api/${encodeURIComponent(key)}`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
        body: JSON.stringify({ keywords: keyword, location }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`Jooble API returned ${res.status}`);
      const data = await res.json();
      for (const job of (data && Array.isArray(data.jobs) ? data.jobs : [])) {
        const link = String(job?.link || job?.url || '');
        if (!link || seen.has(link)) continue;
        seen.add(link);
        all.push(job);
      }
    } catch (error) {
      lastError = error;
    }
  }
  if (!all.length && lastError) throw lastError;
  return all;
}

// Jooble is on only when its API key is set. It adds Saudi / Gulf local jobs.
export function joobleSource(env = process.env) {
  const key = String(env.JOOBLE_API_KEY || '').trim();
  if (!key) return null;
  const location = String(env.JOOBLE_LOCATION || 'Saudi Arabia').trim() || 'Saudi Arabia';
  const keywords = String(env.JOOBLE_KEYWORDS || JOOBLE_DEFAULT_KEYWORDS)
    .split(',').map((k) => k.trim()).filter(Boolean);
  return {
    name: 'Jooble',
    fetch: (fetchImpl) => fetchJooble(fetchImpl, key, location, keywords.length ? keywords : JOOBLE_DEFAULT_KEYWORDS.split(',')),
    map: mapJoobleJob,
  };
}

// Fetched feeds are reused for the rest of the UTC day, so each board is called once a day at most.
const feedCache = new Map();

// Adds up to `limit` new jobs for the current UTC day, spread across the sources.
// The source order rotates each day, so every board gets a turn at the extra slot.
export async function importDailyJobs({ now = new Date(), fetchImpl = fetch, limit = DAILY_IMPORT_LIMIT, sources } = {}) {
  if (process.env.JOBS_IMPORT_DISABLED === '1') return { imported: 0, skipped: 'disabled', today: 0 };
  const jooble = sources ? null : joobleSource();
  const activeSources = sources || (jooble ? [...JOB_SOURCES, jooble] : JOB_SOURCES);
  const today = now.toISOString().slice(0, 10);
  const dayCount = () => db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE source_name <> '' AND substr(created_at, 1, 10) = ?").get(today).n;

  const before = dayCount();
  let need = limit - before;
  if (need <= 0) return { imported: 0, today: before };

  for (const key of feedCache.keys()) if (!key.endsWith(`:${today}`)) feedCache.delete(key);

  const dayNumber = Math.floor(Date.parse(`${today}T00:00:00Z`) / 86_400_000);
  const ordered = activeSources.map((_, i) => activeSources[(i + dayNumber) % activeSources.length]);

  const existsSource = db.prepare('SELECT 1 AS x FROM jobs WHERE source_name = ? AND (source_id = ? OR source_url = ?)');
  const existsRole = db.prepare("SELECT 1 AS x FROM jobs WHERE lower(title) = ? AND lower(company_name) = ? AND status = 'active'");
  const insert = db.prepare(`
    INSERT INTO jobs (
      employer_id, title, company_name, company_tone, country, city, region, work_mode, job_type, category,
      salary_min, salary_max, currency, salary_period, description, skills, benefits, featured, is_demo, status,
      created_at, source_name, source_id, source_url
    ) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'active', ?, ?, ?, ?)
  `);

  let imported = 0;
  const createdAt = now.toISOString();
  for (let i = 0; i < ordered.length && need > 0; i += 1) {
    const source = ordered[i];
    const share = Math.ceil(need / (ordered.length - i));
    let rawJobs;
    try {
      rawJobs = feedCache.get(`${source.name}:${today}`);
      if (!rawJobs) {
        rawJobs = await source.fetch(fetchImpl);
        feedCache.set(`${source.name}:${today}`, rawJobs);
      }
    } catch (error) {
      console.error(`[job-import] ${source.name} fetch failed:`, error?.message || error);
      continue;
    }

    let addedForSource = 0;
    db.exec('BEGIN');
    try {
      for (const raw of rawJobs) {
        if (addedForSource >= share || need <= 0) break;
        const job = source.map(raw);
        if (!job) continue;
        if (existsSource.get(job.sourceName, job.sourceId, job.sourceUrl)) continue;
        if (existsRole.get(job.title.toLowerCase(), job.company.toLowerCase())) continue;
        insert.run(
          job.title, job.company, job.companyTone, job.country, job.city, job.region, job.workMode, job.jobType,
          job.category, job.salaryMin, job.salaryMax, job.currency, job.salaryPeriod, job.description,
          JSON.stringify(job.skills), JSON.stringify(job.benefits), createdAt, job.sourceName, job.sourceId, job.sourceUrl,
        );
        addedForSource += 1;
        imported += 1;
        need -= 1;
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  // Old imported jobs are dropped after the retention window. Employer posts are never touched.
  const cutoff = new Date(now.getTime() - KEEP_DAYS * 24 * 60 * 60 * 1000).toISOString();
  db.prepare("DELETE FROM jobs WHERE source_name <> '' AND created_at < ?").run(cutoff);

  return { imported, today: before + imported };
}

export function startJobImport() {
  if (process.env.JOBS_IMPORT_DISABLED === '1') return;
  const run = async () => {
    try {
      const result = await importDailyJobs();
      if (result.imported > 0) console.log(`[job-import] added ${result.imported} jobs (${result.today} today)`);
    } catch (error) {
      console.error('[job-import] failed:', error?.message || error);
    }
  };
  setTimeout(run, 8_000).unref();
  setInterval(run, 3 * 60 * 60 * 1000).unref();
}
