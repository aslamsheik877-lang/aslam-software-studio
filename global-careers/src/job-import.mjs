// Daily real-job importer.
// Source: Jobicy public Jobs API (https://jobicy.com/api/jobs).
// Jobicy allows job boards to display its listings when Jobicy is credited as
// the source and every Apply button opens the original Jobicy job page.
// The importer adds up to 5 new remote jobs per UTC day and removes old ones.

import { db } from './db.mjs';
import { CATEGORY_NAMES, COUNTRIES, CURRENCIES, JOB_TYPES } from './catalog.mjs';
import { companyTone } from './seed-data.mjs';

export const IMPORT_SOURCE = 'Jobicy';
export const DAILY_IMPORT_LIMIT = 5;
const API_URL = 'https://jobicy.com/api/jobs?count=20';
const KEEP_DAYS = 21;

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

function pickGeo(rawGeo) {
  const raw = cleanLine(rawGeo, 60);
  const lower = raw.toLowerCase();
  if (!raw || GLOBAL_GEOS.has(lower)) return { country: 'Global', city: 'Remote' };
  const direct = COUNTRY_BY_LOWER.get(lower) || GEO_ALIASES[lower] || COUNTRIES.find((c) => lower.includes(c.toLowerCase()));
  if (direct) return { country: direct, city: 'Remote' };
  return { country: 'Global', city: 'Remote' };
}

function pickJobType(raw) {
  const values = [
    ...(Array.isArray(raw.jobTypeSlugs) ? raw.jobTypeSlugs : []),
    ...(Array.isArray(raw.jobType) ? raw.jobType : [raw.jobType]),
  ].map((v) => String(v || '').trim().toLowerCase().replace(/\s+/g, '-'));
  for (const value of values) {
    if (TYPE_MAP[value] && JOB_TYPES.includes(TYPE_MAP[value])) return TYPE_MAP[value];
  }
  return 'full-time';
}

function pickCategory(raw, description) {
  const title = String(raw.jobTitle || '').toLowerCase();
  const industry = (Array.isArray(raw.jobIndustry) ? raw.jobIndustry.join(' ') : String(raw.jobIndustry || '')).toLowerCase();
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
  if (periodRaw.includes('year')) salaryPeriod = 'year';
  else if (periodRaw.includes('month')) salaryPeriod = 'month';
  if (!salaryPeriod) return null;
  return { min: Math.round(min), max: Math.round(max), currency, salaryPeriod };
}

// Convert one Jobicy job into a row object for our jobs table. Returns null when unusable.
export function mapJobicyJob(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const title = cleanLine(raw.jobTitle, 100);
  const company = cleanLine(raw.companyName, 80);
  const sourceUrl = String(raw.url || '').trim();
  const sourceId = cleanLine(raw.id ?? raw.jobSlug, 80);
  if (title.length < 3 || company.length < 2 || !sourceId) return null;
  if (!/^https:\/\/(www\.)?jobicy\.com\/jobs\//i.test(sourceUrl)) return null;

  let description = htmlToText(raw.jobDescription);
  if (description.length < 40) description = htmlToText(raw.jobExcerpt);
  if (description.length < 40) description = `${title} at ${company}. Remote role listed on Jobicy.`;
  description = description.slice(0, 3400).trim();
  description += '\n\nSource: Jobicy (jobicy.com). Apply on the original listing.';

  const geo = pickGeo(raw.jobGeo);
  const salary = pickSalary(raw);
  return {
    title,
    company,
    companyTone: companyTone(company),
    country: geo.country,
    city: geo.city,
    region: 'Remote',
    workMode: 'remote',
    jobType: pickJobType(raw),
    category: pickCategory(raw, description),
    salaryMin: salary?.min ?? null,
    salaryMax: salary?.max ?? null,
    currency: salary?.currency ?? 'USD',
    salaryPeriod: salary?.salaryPeriod ?? 'year',
    description,
    skills: pickSkills(`${title} ${description}`),
    benefits: [],
    sourceName: IMPORT_SOURCE,
    sourceId,
    sourceUrl,
  };
}

async function fetchJobicy(fetchImpl) {
  const res = await fetchImpl(API_URL, {
    headers: { Accept: 'application/json', 'User-Agent': 'AtlasHire/1.0 (job source: Jobicy)' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Jobicy API returned ${res.status}`);
  const data = await res.json();
  if (!data || !Array.isArray(data.jobs)) throw new Error('Jobicy API response has no jobs list');
  return data.jobs;
}

// Adds up to `limit` new Jobicy jobs for the current UTC day.
export async function importDailyJobs({ now = new Date(), fetchImpl = fetch, limit = DAILY_IMPORT_LIMIT } = {}) {
  if (process.env.JOBS_IMPORT_DISABLED === '1') return { imported: 0, skipped: 'disabled', today: 0 };
  const today = now.toISOString().slice(0, 10);
  const dayCount = () => db.prepare('SELECT COUNT(*) AS n FROM jobs WHERE source_name = ? AND substr(created_at, 1, 10) = ?').get(IMPORT_SOURCE, today).n;

  const before = dayCount();
  const need = limit - before;
  if (need <= 0) return { imported: 0, today: before };

  const rawJobs = await fetchJobicy(fetchImpl);
  const exists = db.prepare('SELECT 1 AS x FROM jobs WHERE source_name = ? AND (source_id = ? OR source_url = ?)');
  const insert = db.prepare(`
    INSERT INTO jobs (
      employer_id, title, company_name, company_tone, country, city, region, work_mode, job_type, category,
      salary_min, salary_max, currency, salary_period, description, skills, benefits, featured, is_demo, status,
      created_at, source_name, source_id, source_url
    ) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'active', ?, ?, ?, ?)
  `);

  let imported = 0;
  const createdAt = now.toISOString();
  db.exec('BEGIN');
  try {
    for (const raw of rawJobs) {
      if (imported >= need) break;
      const job = mapJobicyJob(raw);
      if (!job) continue;
      if (exists.get(IMPORT_SOURCE, job.sourceId, job.sourceUrl)) continue;
      insert.run(
        job.title, job.company, job.companyTone, job.country, job.city, job.region, job.workMode, job.jobType,
        job.category, job.salaryMin, job.salaryMax, job.currency, job.salaryPeriod, job.description,
        JSON.stringify(job.skills), JSON.stringify(job.benefits), createdAt, job.sourceName, job.sourceId, job.sourceUrl,
      );
      imported += 1;
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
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
      if (result.imported > 0) console.log(`[job-import] added ${result.imported} Jobicy jobs (${result.today} today)`);
    } catch (error) {
      console.error('[job-import] failed:', error?.message || error);
    }
  };
  setTimeout(run, 8_000).unref();
  setInterval(run, 3 * 60 * 60 * 1000).unref();
}
