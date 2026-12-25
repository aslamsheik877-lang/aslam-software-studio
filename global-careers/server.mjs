import http from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, resolve, sep, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { db, trialEndIso, addMonthsIso } from './src/db.mjs';
import { hashPassword, verifyPassword, newSessionToken, hashToken } from './src/auth.mjs';
import {
  LANGUAGES, CATEGORIES, CATEGORY_NAMES, REGIONS, COUNTRY_REGIONS, COUNTRIES, CURRENCIES,
  WORK_MODES, JOB_TYPES, PLANS, APPLICATION_STATUSES, TRIAL_DAYS,
} from './src/catalog.mjs';
import { companyTone } from './src/seed-data.mjs';
import { answerChat, normalizeWhatsApp, ownerWhatsApp } from './src/chat.mjs';
import { startJobImport } from './src/job-import.mjs';
import { startJobAlerts, verifyUnsubscribeToken } from './src/job-alerts.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = resolve(HERE, 'public');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const DAY = 24 * 60 * 60 * 1000;
const COOKIE_NAME = 'ah_session';
const SESSION_DAYS = 30;
const MAX_BODY = 64 * 1024;
const LANGUAGE_CODES = LANGUAGES.map((l) => l.code);
const DUMMY_HASH = hashPassword(randomBytes(16).toString('hex'));

class HttpError extends Error {
  constructor(status, code, message = code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const nowIso = () => new Date().toISOString();
const parseArr = (value) => {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};
const norm = (value) => String(value ?? '').trim().toLowerCase();
const escapeLike = (value) => value.replace(/[\\%_]/g, '\\$&');
const isEmail = (value) => typeof value === 'string' && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);

function text(value, { min = 0, max = 200, code = 'invalid_input' } = {}) {
  const str = typeof value === 'string' ? value.trim() : '';
  if (str.length < min || str.length > max) throw new HttpError(400, code, `Text must be ${min}-${max} characters.`);
  return str;
}

function optionalText(value, max, code = 'invalid_input') {
  if (value == null) return '';
  if (typeof value !== 'string') throw new HttpError(400, code);
  const str = value.trim();
  if (str.length > max) throw new HttpError(400, code);
  return str;
}

function listOf(value, { min = 0, max = 20, itemMax = 40, code = 'invalid_input', allowString = false } = {}) {
  let items;
  if (allowString && typeof value === 'string') items = value.split(',');
  else if (Array.isArray(value)) items = value;
  else throw new HttpError(400, code);
  const cleaned = [];
  const seen = new Set();
  for (const raw of items) {
    if (typeof raw !== 'string') throw new HttpError(400, code);
    const item = raw.trim().replace(/\s+/g, ' ');
    if (!item) continue;
    if (item.length > itemMax) throw new HttpError(400, code);
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(item);
  }
  if (cleaned.length < min || cleaned.length > max) throw new HttpError(400, code);
  return cleaned;
}

function intOrNull(value, { min = 0, max = 1e12, code = 'invalid_salary' } = {}) {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max) throw new HttpError(400, code);
  return n;
}

function isOwner(user) {
  const owner = norm(process.env.OWNER_EMAIL);
  return Boolean(owner && user?.email && norm(user.email) === owner);
}

function planFor(user) {
  const now = Date.now();
  if (user.premium_until && Date.parse(user.premium_until) > now) {
    const plan = String(user.premium_plan || '').split('_')[0] || null;
    const billing = String(user.premium_plan || '').split('_')[1] || null;
    return {
      tier: 'premium',
      daysLeft: Math.ceil((Date.parse(user.premium_until) - now) / DAY),
      endsAt: user.premium_until,
      premiumPlan: plan,
      billing,
      limits: { results: null, applications: null, activeJobs: null, talent: null },
    };
  }
  const trialEnd = Date.parse(user.trial_ends_at);
  if (trialEnd > now) {
    return {
      tier: 'launch',
      daysLeft: Math.ceil((trialEnd - now) / DAY),
      endsAt: user.trial_ends_at,
      premiumPlan: null,
      billing: null,
      limits: { results: null, applications: null, activeJobs: null, talent: null },
    };
  }
  return {
    tier: 'free',
    daysLeft: 0,
    endsAt: null,
    premiumPlan: null,
    billing: null,
    limits: { results: 8, applications: 5, activeJobs: 1, talent: 3 },
  };
}

function userPublic(user, { includeEmail = false } = {}) {
  const plan = planFor(user);
  const out = {
    id: user.id,
    name: user.name,
    role: user.role,
    country: user.country,
    whatsapp: user.whatsapp || '',
    language: user.language,
    headline: user.headline,
    bio: user.bio,
    skills: parseArr(user.skills),
    desiredRoles: user.desired_roles,
    desiredSalary: user.desired_salary,
    currency: user.currency,
    workPref: user.work_pref,
    companyName: user.company_name,
    openToWork: Boolean(user.open_to_work),
    jobAlerts: Boolean(user.job_alerts),
    createdAt: user.created_at,
    plan,
    isOwner: isOwner(user),
  };
  if (includeEmail) out.email = user.email;
  return out;
}

function candidatePublic(user) {
  return {
    id: user.id,
    name: user.name,
    headline: user.headline,
    country: user.country,
    bio: user.bio,
    skills: parseArr(user.skills),
    desiredRoles: user.desired_roles,
    desiredSalary: user.desired_salary,
    currency: user.currency,
    workPref: user.work_pref,
    openToWork: Boolean(user.open_to_work),
    createdAt: user.created_at,
  };
}

function scoreJob(row, user) {
  if (!user || user.role !== 'seeker') return null;
  const userSkills = parseArr(user.skills).map(norm);
  const jobSkills = parseArr(row.skills).map(norm);
  const matchedSkills = jobSkills.filter((s) => userSkills.includes(s));
  const skillScore = jobSkills.length ? Math.round(45 * (Math.min(matchedSkills.length, jobSkills.length) / jobSkills.length)) : 0;

  const roleText = `${norm(user.desired_roles)} ${norm(user.headline)}`;
  const tokens = roleText.split(/[^a-z0-9+#.]+/).filter((t) => t.length >= 3);
  const titleText = norm(`${row.title} ${row.category}`);
  const roleHit = tokens.some((tok) => titleText.includes(tok));
  const roleScore = roleHit ? 20 : 0;

  const pref = user.work_pref || 'any';
  let locationScore = 0;
  if (row.work_mode === 'remote' && (pref === 'remote' || pref === 'any')) locationScore = 10;
  else if (user.country && norm(user.country) === norm(row.country)) locationScore = 10;
  else if (pref === 'any') locationScore = 5;

  let completeness = 0;
  if (user.headline) completeness += 3;
  if (user.bio) completeness += 3;
  if (userSkills.length) completeness += 4;
  if (user.desired_roles) completeness += 3;
  if (user.country) completeness += 2;

  return Math.max(0, Math.min(100, 10 + skillScore + roleScore + locationScore + completeness));
}

function rowToJob(row, { matchScore = null, applied = false, saved = false, applicationStatus = null, applicantCount = undefined } = {}) {
  const job = {
    id: row.id,
    title: row.title,
    company: row.company_name,
    companyTone: row.company_tone || 'blue',
    country: row.country,
    city: row.city,
    region: row.region,
    workMode: row.work_mode,
    jobType: row.job_type,
    category: row.category,
    salaryMin: row.salary_min,
    salaryMax: row.salary_max,
    currency: row.currency,
    salaryPeriod: row.salary_period,
    description: row.description,
    skills: parseArr(row.skills),
    benefits: parseArr(row.benefits),
    featured: Boolean(row.featured),
    isSample: Boolean(row.is_demo),
    source: row.source_name || null,
    sourceUrl: row.source_url || null,
    status: row.status,
    createdAt: row.created_at,
    employerId: row.employer_id ?? null,
    matchScore,
    applied,
    saved,
    applicationStatus,
  };
  if (applicantCount !== undefined) job.applicantCount = applicantCount;
  return job;
}

// ---------- HTTP helpers ----------

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; base-uri 'self'; form-action 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; font-src 'self'; connect-src 'self'; object-src 'none'",
  );
}

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function sendHtml(res, status, html) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(html);
}

function fail(res, status, code, message = code) {
  sendJson(res, status, { error: code, message });
}

const rateBuckets = new Map();

function allowRequest(key, limit, windowMs) {
  const now = Date.now();
  const entry = rateBuckets.get(key);
  if (!entry || entry.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  entry.count += 1;
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets) {
      if (v.resetAt <= now) rateBuckets.delete(k);
      if (rateBuckets.size <= 2500) break;
    }
  }
  return entry.count <= limit;
}

function clientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || req.socket.remoteAddress || 'unknown';
}

async function readJson(req) {
  const type = String(req.headers['content-type'] || '');
  if (!type.toLowerCase().includes('application/json')) throw new HttpError(415, 'json_required', 'Send JSON with Content-Type application/json.');
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, 'too_large', 'Request body is too large.');
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('not object');
    return data;
  } catch {
    throw new HttpError(400, 'invalid_json', 'Body must be valid JSON.');
  }
}

function readCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return null;
}

function readBearer(req) {
  const header = String(req.headers.authorization || '');
  if (!header.toLowerCase().startsWith('bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
}

function cookieHeader(token, req, maxAge) {
  const secure = process.env.COOKIE_SECURE === '1' || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

function getAuth(req) {
  const token = readBearer(req) || readCookie(req, COOKIE_NAME);
  if (!token) return null;
  const tokenHash = hashToken(token);
  const row = db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(tokenHash);
  if (!row) return null;
  if (Date.parse(row.expires_at) <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(row.user_id);
  if (!user) return null;
  return { user, tokenHash };
}

function requireAuth(auth) {
  if (!auth) throw new HttpError(401, 'unauthorized', 'Please sign in to continue.');
  return auth.user;
}

function createSession(userId, req, res) {
  const token = newSessionToken();
  const now = new Date();
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now.toISOString());
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
    hashToken(token), userId, new Date(now.getTime() + SESSION_DAYS * DAY).toISOString(), now.toISOString(),
  );
  res.setHeader('Set-Cookie', cookieHeader(token, req, SESSION_DAYS * 24 * 60 * 60));
  return token;
}

function refreshUser(id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

// ---------- API handlers ----------

function handleMeta() {
  const stats = db.prepare(`
    SELECT
      COUNT(*) AS jobs,
      COUNT(DISTINCT CASE WHEN country <> 'Global' THEN country END) AS countries,
      COUNT(DISTINCT company_name) AS companies,
      COUNT(DISTINCT category) AS categories
    FROM jobs WHERE status = 'active'
  `).get();
  const countryRows = db.prepare("SELECT DISTINCT country FROM jobs WHERE status = 'active' ORDER BY country").all();
  const categoryRows = db.prepare("SELECT DISTINCT category FROM jobs WHERE status = 'active' ORDER BY category").all();
  return {
    trialDays: TRIAL_DAYS,
    categories: CATEGORIES,
    countries: COUNTRIES,
    countryRegions: COUNTRY_REGIONS,
    regions: REGIONS,
    workModes: WORK_MODES,
    jobTypes: JOB_TYPES,
    currencies: CURRENCIES,
    languages: LANGUAGES,
    plans: PLANS,
    stats: {
      jobs: stats.jobs,
      countries: stats.countries,
      companies: stats.companies,
      categories: stats.categories,
      languages: LANGUAGES.length,
    },
    filters: {
      countries: countryRows.map((r) => r.country),
      categories: categoryRows.map((r) => r.category),
    },
  };
}

async function handleRegister(req, res) {
  const body = await readJson(req);
  const name = text(body.name, { min: 2, max: 80, code: 'invalid_name' });
  const email = norm(body.email);
  if (!isEmail(email)) throw new HttpError(400, 'invalid_email', 'Enter a valid email address.');
  const password = typeof body.password === 'string' ? body.password : '';
  if (password.length < 8 || password.length > 128) throw new HttpError(400, 'weak_password', 'Password must be 8-128 characters.');
  const role = ['seeker', 'employer', 'recruiter'].includes(body.role) ? body.role : null;
  if (!role) throw new HttpError(400, 'invalid_role', 'Choose job seeker, employer or recruiter.');
  const country = body.country == null || body.country === '' ? '' : String(body.country);
  if (country && !COUNTRIES.includes(country)) throw new HttpError(400, 'invalid_country', 'Choose a country from the list.');
  const language = LANGUAGE_CODES.includes(body.language) ? body.language : 'en';
  const companyName = optionalText(body.companyName, 100, 'invalid_company');
  const headline = optionalText(body.headline, 120, 'invalid_headline');
  const whatsapp = normalizeWhatsApp(body.whatsapp);
  if (!whatsapp) throw new HttpError(400, 'invalid_whatsapp', 'Enter your WhatsApp number with country code.');

  if (db.prepare('SELECT id FROM users WHERE email = ?').get(email)) {
    throw new HttpError(409, 'email_taken', 'This email is already registered. Try signing in.');
  }

  const now = nowIso();
  let userId;
  try {
    const result = db.prepare(`
      INSERT INTO users (name, email, password_hash, role, country, whatsapp, language, headline, company_name, job_alerts, trial_ends_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(name, email, hashPassword(password), role, country, whatsapp, language, headline, companyName, role === 'seeker' ? 1 : 0, trialEndIso(), now);
    userId = Number(result.lastInsertRowid);
  } catch (error) {
    if (String(error?.message || '').includes('UNIQUE')) throw new HttpError(409, 'email_taken', 'This email is already registered. Try signing in.');
    throw error;
  }
  const user = refreshUser(userId);
  const token = createSession(userId, req, res);
  return sendJson(res, 201, { user: userPublic(user, { includeEmail: true }), token });
}

async function handleLogin(req, res) {
  const body = await readJson(req);
  const email = norm(body.email);
  const password = typeof body.password === 'string' ? body.password : '';
  const user = email ? db.prepare('SELECT * FROM users WHERE email = ?').get(email) : null;
  const ok = verifyPassword(password, user?.password_hash || DUMMY_HASH);
  if (!user || !ok || !email || !password) throw new HttpError(401, 'invalid_credentials', 'Email or password is not correct.');
  const token = createSession(user.id, req, res);
  return sendJson(res, 200, { user: userPublic(user, { includeEmail: true }), token });
}

function handleLogout(req, res, auth) {
  const token = readBearer(req) || readCookie(req, COOKIE_NAME);
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
  res.setHeader('Set-Cookie', cookieHeader('', req, 0));
  return sendJson(res, 200, { ok: true });
}

function handleMe(auth) {
  return { user: auth ? userPublic(auth.user, { includeEmail: true }) : null };
}

async function handleUpdateMe(req, res, auth) {
  const user = requireAuth(auth);
  const body = await readJson(req);
  const fields = [];
  const values = [];
  const set = (col, value) => { fields.push(`${col} = ?`); values.push(value); };

  if ('name' in body) set('name', text(body.name, { min: 2, max: 80, code: 'invalid_name' }));
  if ('country' in body) {
    const country = body.country == null ? '' : String(body.country);
    if (country && !COUNTRIES.includes(country)) throw new HttpError(400, 'invalid_country');
    set('country', country);
  }
  if ('whatsapp' in body) {
    const whatsapp = normalizeWhatsApp(body.whatsapp);
    if (!whatsapp) throw new HttpError(400, 'invalid_whatsapp', 'Enter your WhatsApp number with country code.');
    set('whatsapp', whatsapp);
  }
  if ('language' in body) {
    if (!LANGUAGE_CODES.includes(body.language)) throw new HttpError(400, 'invalid_language');
    set('language', body.language);
  }
  if ('headline' in body) set('headline', optionalText(body.headline, 120, 'invalid_headline'));
  if ('bio' in body) set('bio', optionalText(body.bio, 1000, 'invalid_bio'));
  if ('skills' in body) set('skills', JSON.stringify(listOf(body.skills, { min: 0, max: 20, itemMax: 40, code: 'invalid_skills', allowString: true })));
  if ('desiredRoles' in body) set('desired_roles', optionalText(body.desiredRoles, 160, 'invalid_roles'));
  if ('desiredSalary' in body) set('desired_salary', intOrNull(body.desiredSalary, { min: 0, max: 1e9, code: 'invalid_salary' }));
  if ('currency' in body) {
    if (!CURRENCIES.includes(body.currency)) throw new HttpError(400, 'invalid_currency');
    set('currency', body.currency);
  }
  if ('workPref' in body) {
    if (!['any', 'onsite', 'hybrid', 'remote'].includes(body.workPref)) throw new HttpError(400, 'invalid_input');
    set('work_pref', body.workPref);
  }
  if ('companyName' in body) set('company_name', optionalText(body.companyName, 100, 'invalid_company'));
  if ('openToWork' in body) {
    if (typeof body.openToWork !== 'boolean') throw new HttpError(400, 'invalid_input');
    set('open_to_work', body.openToWork ? 1 : 0);
  }
  if ('jobAlerts' in body) {
    if (typeof body.jobAlerts !== 'boolean') throw new HttpError(400, 'invalid_input');
    set('job_alerts', body.jobAlerts ? 1 : 0);
  }
  if (!fields.length) throw new HttpError(400, 'invalid_input', 'No profile fields to update.');
  values.push(user.id);
  db.prepare(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`).run(...values);
  return { user: userPublic(refreshUser(user.id), { includeEmail: true }) };
}

function handleListJobs(url, auth) {
  const q = url.searchParams.get('q') || '';
  const category = url.searchParams.get('category') || '';
  const country = url.searchParams.get('country') || '';
  const region = url.searchParams.get('region') || '';
  const mode = url.searchParams.get('mode') || '';
  const type = url.searchParams.get('type') || '';
  const sort = url.searchParams.get('sort') || 'featured';

  const where = ["j.status = 'active'"];
  const params = [];
  const tokens = q.trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
  for (const token of tokens) {
    where.push("LOWER(j.title || ' ' || j.company_name || ' ' || j.category || ' ' || j.city || ' ' || j.country || ' ' || j.skills || ' ' || j.job_type || ' ' || j.work_mode) LIKE ? ESCAPE '\\'");
    params.push(`%${escapeLike(token)}%`);
  }
  for (const [column, value] of [['j.category', category], ['j.country', country], ['j.region', region], ['j.work_mode', mode], ['j.job_type', type]]) {
    if (value) { where.push(`${column} = ?`); params.push(value); }
  }

  let order = 'j.featured DESC, j.created_at DESC, j.id ASC';
  if (sort === 'newest') order = 'j.created_at DESC, j.id DESC';
  const rows = db.prepare(`SELECT j.* FROM jobs j WHERE ${where.join(' AND ')} ORDER BY ${order}`).all(...params);

  const plan = auth ? planFor(auth.user) : null;
  const limit = auth ? plan.limits.results : 6;
  let matched = rows.map((row) => ({
    row,
    matchScore: auth && auth.user.role === 'seeker' ? scoreJob(row, auth.user) : null,
  }));
  if (sort === 'match' && auth?.user.role === 'seeker') {
    matched.sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0) || b.row.featured - a.row.featured || b.row.id - a.row.id);
  }

  const total = matched.length;
  const visibleRows = limit == null ? matched : matched.slice(0, limit);
  const appliedMap = new Map();
  const savedSet = new Set();
  if (auth) {
    for (const app of db.prepare('SELECT job_id, status FROM applications WHERE user_id = ?').all(auth.user.id)) appliedMap.set(app.job_id, app.status);
    for (const saved of db.prepare('SELECT job_id FROM saved_jobs WHERE user_id = ?').all(auth.user.id)) savedSet.add(saved.job_id);
  }
  const jobs = visibleRows.map(({ row, matchScore }) => rowToJob(row, {
    matchScore,
    applied: appliedMap.has(row.id),
    saved: savedSet.has(row.id),
    applicationStatus: appliedMap.get(row.id) || null,
  }));

  return {
    jobs,
    total,
    visible: jobs.length,
    locked: total > jobs.length,
    limit,
    tier: plan?.tier || 'visitor',
  };
}

function handleGetJob(id, auth) {
  const row = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
  if (!row || (row.status !== 'active' && row.employer_id !== auth?.user.id)) throw new HttpError(404, 'job_not_found', 'This role is not available.');
  let applied = false;
  let saved = false;
  let applicationStatus = null;
  if (auth) {
    const app = db.prepare('SELECT status FROM applications WHERE job_id = ? AND user_id = ?').get(id, auth.user.id);
    applied = Boolean(app);
    applicationStatus = app?.status || null;
    saved = Boolean(db.prepare('SELECT 1 AS x FROM saved_jobs WHERE job_id = ? AND user_id = ?').get(id, auth.user.id));
  }
  const matchScore = auth?.user.role === 'seeker' ? scoreJob(row, auth.user) : null;
  const job = rowToJob(row, { matchScore, applied, saved, applicationStatus });
  if (auth && row.employer_id === auth.user.id) {
    job.applicantCount = db.prepare('SELECT COUNT(*) AS n FROM applications WHERE job_id = ?').get(id).n;
  }
  return { job };
}

async function handleCreateJob(req, res, auth) {
  const user = requireAuth(auth);
  if (!['employer', 'recruiter'].includes(user.role)) throw new HttpError(403, 'employer_only', 'Only employer and recruiter accounts can post jobs.');
  const plan = planFor(user);
  const activeCount = db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE employer_id = ? AND status = 'active'").get(user.id).n;
  if (plan.limits.activeJobs != null && activeCount >= plan.limits.activeJobs) {
    throw new HttpError(403, 'quota_jobs', 'Your free plan allows 1 active job. Upgrade to post more.');
  }
  const body = await readJson(req);
  const title = text(body.title, { min: 3, max: 100, code: 'invalid_title' });
  const company = text(body.companyName ?? body.company, { min: 2, max: 80, code: 'invalid_company' });
  const country = String(body.country || '');
  if (!COUNTRIES.includes(country)) throw new HttpError(400, 'invalid_country', 'Choose a country from the list.');
  const workMode = WORK_MODES.includes(body.workMode) ? body.workMode : null;
  if (!workMode) throw new HttpError(400, 'invalid_work_mode', 'Choose onsite, hybrid or remote.');
  const city = text(body.city, { min: 2, max: 80, code: 'invalid_city' });
  const jobType = JOB_TYPES.includes(body.jobType) ? body.jobType : null;
  if (!jobType) throw new HttpError(400, 'invalid_job_type', 'Choose a valid job type.');
  const category = CATEGORY_NAMES.includes(body.category) ? body.category : null;
  if (!category) throw new HttpError(400, 'invalid_category', 'Choose a category from the list.');
  let salaryMin = intOrNull(body.salaryMin);
  let salaryMax = intOrNull(body.salaryMax);
  if ((salaryMin == null) !== (salaryMax == null)) throw new HttpError(400, 'invalid_salary', 'Add both minimum and maximum salary, or leave both empty.');
  if (salaryMin != null && salaryMin > salaryMax) throw new HttpError(400, 'invalid_salary', 'Minimum salary cannot be higher than maximum salary.');
  const currency = CURRENCIES.includes(body.currency) ? body.currency : 'USD';
  const salaryPeriod = ['month', 'year'].includes(body.salaryPeriod) ? body.salaryPeriod : 'year';
  const description = text(body.description, { min: 30, max: 4000, code: 'invalid_description' });
  const skills = listOf(body.skills, { min: 1, max: 12, itemMax: 40, code: 'invalid_skills', allowString: true });
  const benefits = 'benefits' in body && body.benefits != null
    ? listOf(body.benefits, { min: 0, max: 8, itemMax: 120, code: 'invalid_benefits', allowString: true })
    : ['Learning and development budget', 'Supportive, global team', 'Clear path for growth'];
  const region = workMode === 'remote' ? 'Remote' : (COUNTRY_REGIONS[country] || 'Europe');
  const now = nowIso();
  const result = db.prepare(`
    INSERT INTO jobs (
      employer_id, title, company_name, company_tone, country, city, region, work_mode, job_type, category,
      salary_min, salary_max, currency, salary_period, description, skills, benefits, featured, is_demo, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'active', ?)
  `).run(
    user.id, title, company, companyTone(company), country, city, region, workMode, jobType, category,
    salaryMin, salaryMax, currency, salaryPeriod, description, JSON.stringify(skills), JSON.stringify(benefits), now,
  );
  const row = db.prepare('SELECT * FROM jobs WHERE id = ?').get(Number(result.lastInsertRowid));
  return sendJson(res, 201, { job: rowToJob(row, { applicantCount: 0 }) });
}

async function handleUpdateJob(req, res, auth, id) {
  const user = requireAuth(auth);
  const row = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
  if (!row || row.employer_id !== user.id) throw new HttpError(404, 'job_not_found', 'Job not found.');
  const body = await readJson(req);
  const status = body.status;
  if (!['active', 'closed'].includes(status)) throw new HttpError(400, 'invalid_status', 'Status must be active or closed.');
  if (status === 'active' && row.status !== 'active') {
    const plan = planFor(user);
    const activeCount = db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE employer_id = ? AND status = 'active'").get(user.id).n;
    if (plan.limits.activeJobs != null && activeCount >= plan.limits.activeJobs) {
      throw new HttpError(403, 'quota_jobs', 'Your free plan allows 1 active job. Upgrade to post more.');
    }
  }
  db.prepare('UPDATE jobs SET status = ? WHERE id = ?').run(status, id);
  const updated = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
  return { job: rowToJob(updated) };
}

async function handleApply(req, res, auth, jobId) {
  const user = requireAuth(auth);
  if (user.role !== 'seeker') throw new HttpError(403, 'seeker_only', 'Only job seeker accounts can apply.');
  const job = db.prepare("SELECT * FROM jobs WHERE id = ? AND status = 'active'").get(jobId);
  if (!job) throw new HttpError(404, 'job_not_found', 'This role is not available.');
  if (job.source_name) throw new HttpError(400, 'external_job', `This job is listed on ${job.source_name}. Apply on the original listing.`);
  if (db.prepare('SELECT id FROM applications WHERE job_id = ? AND user_id = ?').get(jobId, user.id)) {
    throw new HttpError(409, 'already_applied', 'You already applied to this role.');
  }
  const plan = planFor(user);
  if (plan.limits.applications != null) {
    const cutoff = new Date(Date.now() - 30 * DAY).toISOString();
    const used = db.prepare('SELECT COUNT(*) AS n FROM applications WHERE user_id = ? AND created_at >= ?').get(user.id, cutoff).n;
    if (used >= plan.limits.applications) throw new HttpError(403, 'quota_applications', 'You reached the free plan limit of 5 applications in 30 days.');
  }
  const body = await readJson(req);
  const coverNote = optionalText(body.coverNote, 600, 'invalid_cover_note');
  const now = nowIso();
  const result = db.prepare('INSERT INTO applications (job_id, user_id, cover_note, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(jobId, user.id, coverNote, 'submitted', now, now);
  return sendJson(res, 201, { application: { id: Number(result.lastInsertRowid), jobId, status: 'submitted', coverNote, createdAt: now } });
}

function handleSaveJob(auth, jobId, saved) {
  const user = requireAuth(auth);
  const job = db.prepare("SELECT id FROM jobs WHERE id = ? AND status = 'active'").get(jobId);
  if (!job) throw new HttpError(404, 'job_not_found', 'This role is not available.');
  if (saved) db.prepare('INSERT OR IGNORE INTO saved_jobs (user_id, job_id, created_at) VALUES (?, ?, ?)').run(user.id, jobId, nowIso());
  else db.prepare('DELETE FROM saved_jobs WHERE user_id = ? AND job_id = ?').run(user.id, jobId);
  return { saved };
}

function handleSavedJobs(auth) {
  const user = requireAuth(auth);
  const rows = db.prepare(`
    SELECT j.*, s.created_at AS saved_at, a.status AS app_status
    FROM saved_jobs s
    JOIN jobs j ON j.id = s.job_id
    LEFT JOIN applications a ON a.job_id = j.id AND a.user_id = s.user_id
    WHERE s.user_id = ? AND j.status = 'active'
    ORDER BY s.created_at DESC, j.id DESC
  `).all(user.id);
  const jobs = rows.map((row) => rowToJob(row, {
    matchScore: user.role === 'seeker' ? scoreJob(row, user) : null,
    applied: Boolean(row.app_status),
    saved: true,
    applicationStatus: row.app_status || null,
  }));
  return { jobs };
}

function handleMyApplications(auth) {
  const user = requireAuth(auth);
  if (user.role !== 'seeker') throw new HttpError(403, 'seeker_only', 'Only job seeker accounts have applications.');
  const apps = db.prepare('SELECT * FROM applications WHERE user_id = ? ORDER BY created_at DESC, id DESC').all(user.id);
  const applications = apps.map((app) => {
    const row = db.prepare('SELECT * FROM jobs WHERE id = ?').get(app.job_id);
    return {
      id: app.id,
      status: app.status,
      coverNote: app.cover_note,
      createdAt: app.created_at,
      updatedAt: app.updated_at,
      job: row ? rowToJob(row, { applied: true, applicationStatus: app.status, matchScore: scoreJob(row, user) }) : null,
    };
  }).filter((a) => a.job);
  return { applications };
}

function handleMyJobs(auth) {
  const user = requireAuth(auth);
  if (!['employer', 'recruiter'].includes(user.role)) throw new HttpError(403, 'employer_only', 'Only employer and recruiter accounts have job posts.');
  const rows = db.prepare(`
    SELECT j.*, (SELECT COUNT(*) FROM applications a WHERE a.job_id = j.id) AS applicant_count
    FROM jobs j WHERE j.employer_id = ? ORDER BY j.created_at DESC, j.id DESC
  `).all(user.id);
  const plan = planFor(user);
  return {
    jobs: rows.map((row) => rowToJob(row, { applicantCount: row.applicant_count })),
    limits: {
      activeJobs: plan.limits.activeJobs,
      activeCount: rows.filter((r) => r.status === 'active').length,
    },
  };
}

function handleJobApplicants(auth, jobId) {
  const user = requireAuth(auth);
  const job = db.prepare('SELECT id, employer_id, title FROM jobs WHERE id = ?').get(jobId);
  if (!job || job.employer_id !== user.id) throw new HttpError(404, 'job_not_found', 'Job not found.');
  const rows = db.prepare(`
    SELECT a.id AS app_id, a.status AS app_status, a.cover_note, a.created_at AS app_created,
           u.id, u.name, u.email, u.headline, u.country, u.skills, u.desired_roles, u.bio
    FROM applications a JOIN users u ON u.id = a.user_id
    WHERE a.job_id = ? ORDER BY a.created_at DESC, a.id DESC
  `).all(jobId);
  return {
    jobTitle: job.title,
    applicants: rows.map((row) => ({
      id: row.app_id,
      status: row.app_status,
      coverNote: row.cover_note,
      createdAt: row.app_created,
      candidate: {
        id: row.id,
        name: row.name,
        email: row.email,
        headline: row.headline,
        country: row.country,
        skills: parseArr(row.skills),
        desiredRoles: row.desired_roles,
        bio: row.bio,
      },
    })),
  };
}

async function handleUpdateApplication(req, res, auth, appId) {
  const user = requireAuth(auth);
  const row = db.prepare(`
    SELECT a.id, a.job_id, j.employer_id FROM applications a JOIN jobs j ON j.id = a.job_id WHERE a.id = ?
  `).get(appId);
  if (!row || row.employer_id !== user.id) throw new HttpError(404, 'application_not_found', 'Application not found.');
  const body = await readJson(req);
  if (!APPLICATION_STATUSES.includes(body.status)) throw new HttpError(400, 'invalid_status', 'Choose a valid application status.');
  const now = nowIso();
  db.prepare('UPDATE applications SET status = ?, updated_at = ? WHERE id = ?').run(body.status, now, appId);
  return { application: { id: appId, status: body.status, updatedAt: now } };
}

function handleTalent(url, auth) {
  const user = requireAuth(auth);
  if (!['employer', 'recruiter'].includes(user.role)) throw new HttpError(403, 'employer_only', 'Only employer and recruiter accounts can search talent.');
  const q = url.searchParams.get('q') || '';
  const country = url.searchParams.get('country') || '';
  const skill = (url.searchParams.get('skill') || '').trim();
  const where = ["role = 'seeker'", 'open_to_work = 1'];
  const params = [];
  const tokens = q.trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
  for (const token of tokens) {
    where.push("LOWER(name || ' ' || headline || ' ' || bio || ' ' || country || ' ' || skills || ' ' || desired_roles) LIKE ? ESCAPE '\\'");
    params.push(`%${escapeLike(token)}%`);
  }
  if (country) { where.push('country = ?'); params.push(country); }
  if (skill) { where.push("LOWER(skills) LIKE ? ESCAPE '\\'"); params.push(`%${escapeLike(skill.toLowerCase())}%`); }
  const rows = db.prepare(`SELECT * FROM users WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id DESC`).all(...params);
  const plan = planFor(user);
  const limit = plan.limits.talent;
  const visible = limit == null ? rows : rows.slice(0, limit);
  return {
    candidates: visible.map(candidatePublic),
    total: rows.length,
    visible: visible.length,
    locked: rows.length > visible.length,
    limit,
    tier: plan.tier,
  };
}

async function handleUpgradeRequest(req, res, auth) {
  const user = requireAuth(auth);
  const body = await readJson(req);
  const expectedPlan = user.role === 'seeker' ? 'seeker' : 'hiring';
  if (body.plan !== expectedPlan) throw new HttpError(400, 'invalid_plan', 'This plan is not available for your account type.');
  if (!['monthly', 'yearly'].includes(body.billing)) throw new HttpError(400, 'invalid_billing', 'Choose monthly or yearly billing.');
  const note = optionalText(body.note, 300, 'invalid_note');
  if (planFor(user).tier === 'premium') throw new HttpError(409, 'already_premium', 'Your Premium plan is already active.');
  const existing = db.prepare("SELECT * FROM upgrade_requests WHERE user_id = ? AND plan = ? AND billing = ? AND status = 'pending'").get(user.id, body.plan, body.billing);
  if (existing) {
    return sendJson(res, 200, {
      alreadyPending: true,
      request: { id: existing.id, plan: existing.plan, billing: existing.billing, status: existing.status, createdAt: existing.created_at },
    });
  }
  const now = nowIso();
  const result = db.prepare("INSERT INTO upgrade_requests (user_id, plan, billing, note, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)").run(user.id, body.plan, body.billing, note, now);
  return sendJson(res, 201, {
    alreadyPending: false,
    request: { id: Number(result.lastInsertRowid), plan: body.plan, billing: body.billing, status: 'pending', createdAt: now },
  });
}

function handleOwnerRequests(auth) {
  const user = requireAuth(auth);
  if (!isOwner(user)) throw new HttpError(403, 'forbidden', 'Admin access only.');
  const rows = db.prepare(`
    SELECT r.*, u.name AS user_name, u.email AS user_email, u.role AS user_role,
           u.premium_plan, u.premium_until, u.trial_ends_at
    FROM upgrade_requests r JOIN users u ON u.id = r.user_id
    ORDER BY CASE r.status WHEN 'pending' THEN 0 ELSE 1 END, r.created_at DESC, r.id DESC
  `).all();
  return {
    requests: rows.map((r) => ({
      id: r.id,
      plan: r.plan,
      billing: r.billing,
      note: r.note,
      status: r.status,
      createdAt: r.created_at,
      reviewedAt: r.reviewed_at,
      user: {
        id: r.user_id, name: r.user_name, email: r.user_email, role: r.user_role,
        plan: planFor({ premium_until: r.premium_until, trial_ends_at: r.trial_ends_at, premium_plan: r.premium_plan }),
      },
    })),
  };
}

async function handleOwnerReview(req, res, auth, requestId) {
  const user = requireAuth(auth);
  if (!isOwner(user)) throw new HttpError(403, 'forbidden', 'Admin access only.');
  const body = await readJson(req);
  if (!['approve', 'decline'].includes(body.action)) throw new HttpError(400, 'invalid_action', 'Action must be approve or decline.');
  const request = db.prepare('SELECT * FROM upgrade_requests WHERE id = ?').get(requestId);
  if (!request) throw new HttpError(404, 'request_not_found', 'Request not found.');
  if (request.status !== 'pending') throw new HttpError(409, 'already_reviewed', 'This request was already reviewed.');
  const now = nowIso();
  if (body.action === 'decline') {
    db.prepare("UPDATE upgrade_requests SET status = 'declined', reviewed_at = ? WHERE id = ?").run(now, requestId);
    return { request: { id: requestId, status: 'declined', reviewedAt: now } };
  }
  const target = refreshUser(request.user_id);
  if (!target) throw new HttpError(404, 'user_not_found', 'User not found.');
  const baseMs = Math.max(
    Date.now(),
    Date.parse(target.trial_ends_at) || 0,
    target.premium_until && Date.parse(target.premium_until) > Date.now() ? Date.parse(target.premium_until) : 0,
  );
  const months = request.billing === 'yearly' ? 12 : 1;
  const premiumUntil = addMonthsIso(new Date(baseMs).toISOString(), months);
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE users SET premium_until = ?, premium_plan = ? WHERE id = ?').run(premiumUntil, `${request.plan}_${request.billing}`, target.id);
    db.prepare("UPDATE upgrade_requests SET status = 'approved', reviewed_at = ? WHERE id = ?").run(now, requestId);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { request: { id: requestId, status: 'approved', reviewedAt: now }, premiumUntil };
}

async function handleSupportMessage(req, res, auth) {
  const user = requireAuth(auth);
  const body = await readJson(req);
  const message = text(body.message, { min: 5, max: 2000, code: 'invalid_message' });
  let whatsapp = user.whatsapp || '';
  if (body.whatsapp != null && String(body.whatsapp).trim() !== '') {
    const normalized = normalizeWhatsApp(String(body.whatsapp));
    if (!normalized) throw new HttpError(400, 'invalid_whatsapp', 'Enter your WhatsApp number with country code.');
    whatsapp = normalized;
    if (whatsapp !== user.whatsapp) db.prepare('UPDATE users SET whatsapp = ? WHERE id = ?').run(whatsapp, user.id);
  }
  const now = nowIso();
  const result = db.prepare("INSERT INTO support_messages (user_id, body, whatsapp, status, created_at) VALUES (?, ?, ?, 'open', ?)").run(user.id, message, whatsapp, now);
  return sendJson(res, 201, {
    message: { id: Number(result.lastInsertRowid), status: 'open', whatsapp, createdAt: now },
  });
}

function handleAdminMessages(auth) {
  const user = requireAuth(auth);
  if (!isOwner(user)) throw new HttpError(403, 'forbidden', 'Admin access only.');
  const rows = db.prepare(`
    SELECT m.*, u.name AS user_name, u.email AS user_email, u.role AS user_role, u.whatsapp AS user_whatsapp
    FROM support_messages m JOIN users u ON u.id = m.user_id
    ORDER BY CASE m.status WHEN 'open' THEN 0 ELSE 1 END, m.created_at DESC, m.id DESC
  `).all();
  return {
    messages: rows.map((m) => ({
      id: m.id,
      body: m.body,
      adminReply: m.admin_reply || '',
      whatsapp: m.whatsapp || m.user_whatsapp || '',
      status: m.status,
      createdAt: m.created_at,
      resolvedAt: m.resolved_at,
      user: { id: m.user_id, name: m.user_name, email: m.user_email, role: m.user_role, whatsapp: m.whatsapp || m.user_whatsapp || '' },
    })),
  };
}

async function handleAdminMessage(req, res, auth, messageId) {
  const user = requireAuth(auth);
  if (!isOwner(user)) throw new HttpError(403, 'forbidden', 'Admin access only.');
  const body = await readJson(req);
  if (!['resolve', 'reply'].includes(body.action)) throw new HttpError(400, 'invalid_action', 'Action must be resolve or reply.');
  const row = db.prepare('SELECT * FROM support_messages WHERE id = ?').get(messageId);
  if (!row) throw new HttpError(404, 'message_not_found', 'Message not found.');
  if (row.status !== 'open') throw new HttpError(409, 'already_resolved', 'This message is already resolved.');
  const now = nowIso();
  if (body.action === 'reply') {
    const reply = text(body.reply, { min: 2, max: 2000, code: 'invalid_reply' });
    db.prepare('UPDATE support_messages SET admin_reply = ?, replied_at = ? WHERE id = ?').run(reply, now, messageId);
    return { message: { id: messageId, status: row.status, adminReply: reply, repliedAt: now } };
  }
  db.prepare("UPDATE support_messages SET status = 'resolved', resolved_at = ? WHERE id = ?").run(now, messageId);
  return { message: { id: messageId, status: 'resolved', resolvedAt: now } };
}

function handleMyMessages(auth) {
  const user = requireAuth(auth);
  const rows = db.prepare('SELECT * FROM support_messages WHERE user_id = ? ORDER BY created_at DESC, id DESC').all(user.id);
  return {
    messages: rows.map((m) => ({
      id: m.id,
      body: m.body,
      status: m.status,
      adminReply: m.admin_reply || '',
      createdAt: m.created_at,
      repliedAt: m.replied_at,
      resolvedAt: m.resolved_at,
    })),
  };
}

async function handleChat(req, res, auth) {
  const body = await readJson(req);
  const message = text(body.message, { min: 1, max: 1000, code: 'invalid_message' });
  const lang = LANGUAGE_CODES.includes(body.lang) ? body.lang : (auth?.user?.language || 'en');
  const hint = typeof body.intent === 'string' && body.intent ? body.intent : null;
  const history = Array.isArray(body.history)
    ? body.history.slice(-8).filter((m) => m && typeof m.text === 'string').map((m) => ({
        role: m.role === 'user' ? 'user' : 'bot', text: m.text.slice(0, 400),
      }))
    : [];
  const result = await answerChat({ message, lang, history, hint });
  let handoffUrl = null;
  if (result.handoff) {
    const wa = ownerWhatsApp();
    if (wa) {
      const who = auth?.user ? `\nI am ${auth.user.name} (${auth.user.email}).` : '';
      const textOut = `Hello, I need help from AtlasHire.${who}\n${result.summary || message}`;
      handoffUrl = `https://wa.me/${wa}?text=${encodeURIComponent(textOut.slice(0, 800))}`;
    }
    if (auth) {
      const now = nowIso();
      const summary = `[Chat] ${result.summary || message}\nLast message: ${message}`.slice(0, 2000);
      db.prepare("INSERT INTO support_messages (user_id, body, whatsapp, status, created_at) VALUES (?, ?, ?, 'open', ?)")
        .run(auth.user.id, summary, auth.user.whatsapp || '', now);
      result.ticketSaved = true;
    }
  }
  return sendJson(res, 200, {
    reply: result.reply,
    intent: result.intent,
    handoff: Boolean(result.handoff),
    handoffUrl,
    ticketSaved: Boolean(result.ticketSaved),
  });
}

// One-click unsubscribe link from the daily job alert email. No login needed;
// the link carries a signed token for that user.
function handleJobAlertUnsubscribe(res, url) {
  const userId = Number(url.searchParams.get('u'));
  const token = url.searchParams.get('t') || '';
  const ok = Number.isInteger(userId) && userId > 0 && verifyUnsubscribeToken(userId, token);
  if (!ok) {
    return sendHtml(res, 400, '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AtlasHire</title></head><body style="font-family:Arial,sans-serif;max-width:520px;margin:40px auto;padding:0 16px;color:#111827"><h1 style="font-size:20px">Link is not valid</h1><p>This unsubscribe link is not correct or has expired.</p><p><a href="/#/profile">Open your AtlasHire profile</a></p></body></html>');
  }
  db.prepare('UPDATE users SET job_alerts = 0 WHERE id = ?').run(userId);
  return sendHtml(res, 200, '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AtlasHire</title></head><body style="font-family:Arial,sans-serif;max-width:520px;margin:40px auto;padding:0 16px;color:#111827"><h1 style="font-size:20px">Job alerts are off</h1><p>You will not get the daily job email any more. You can turn it back on anytime in your profile.</p><p><a href="/#/profile">Open your AtlasHire profile</a></p></body></html>');
}

function handleAdminUsers(auth) {
  const user = requireAuth(auth);
  if (!isOwner(user)) throw new HttpError(403, 'forbidden', 'Admin access only.');
  const rows = db.prepare(`
    SELECT u.*,
           (SELECT COUNT(*) FROM applications a WHERE a.user_id = u.id) AS application_count,
           (SELECT COUNT(*) FROM jobs j WHERE j.employer_id = u.id) AS job_count
    FROM users u ORDER BY u.created_at DESC, u.id DESC
  `).all();
  const counts = { total: rows.length, seeker: 0, employer: 0, recruiter: 0, premium: 0 };
  const users = rows.map((u) => {
    const plan = planFor(u);
    counts[u.role] = (counts[u.role] || 0) + 1;
    if (plan.tier === 'premium') counts.premium += 1;
    return {
      id: u.id, name: u.name, email: u.email, role: u.role, country: u.country, whatsapp: u.whatsapp || '', createdAt: u.created_at,
      plan, applicationCount: u.application_count, jobCount: u.job_count,
    };
  });
  return { users, counts };
}

// ---------- Router ----------

async function handleApi(req, res, url, pathname, auth) {
  const method = req.method || 'GET';
  const ip = clientIp(req);
  if (method !== 'GET' && !allowRequest(`write:${ip}`, 600, 5 * 60 * 1000)) {
    res.setHeader('Retry-After', '120');
    throw new HttpError(429, 'rate_limited', 'Too many requests. Please wait a moment.');
  }
  if ((pathname === '/api/auth/register' || pathname === '/api/auth/login') && method === 'POST') {
    if (!allowRequest(`auth:${ip}`, 120, 15 * 60 * 1000)) {
      res.setHeader('Retry-After', '300');
      throw new HttpError(429, 'rate_limited', 'Too many sign-in attempts. Please wait a few minutes.');
    }
  }

  let m;

  if (pathname === '/api/health' && method === 'GET') return sendJson(res, 200, { ok: true, app: 'AtlasHire', time: nowIso() });
  if (pathname === '/api/job-alerts/unsubscribe' && method === 'GET') return handleJobAlertUnsubscribe(res, url);
  if (pathname === '/api/meta' && method === 'GET') return sendJson(res, 200, handleMeta());
  if (pathname === '/api/auth/register' && method === 'POST') return handleRegister(req, res);
  if (pathname === '/api/auth/login' && method === 'POST') return handleLogin(req, res);
  if (pathname === '/api/auth/logout' && method === 'POST') return handleLogout(req, res, auth);
  if (pathname === '/api/auth/me' && method === 'GET') return sendJson(res, 200, handleMe(auth));
  if (pathname === '/api/me' && method === 'PATCH') return sendJson(res, 200, await handleUpdateMe(req, res, auth));
  if (pathname === '/api/me/saved' && method === 'GET') return sendJson(res, 200, handleSavedJobs(auth));
  if (pathname === '/api/me/applications' && method === 'GET') return sendJson(res, 200, handleMyApplications(auth));
  if (pathname === '/api/me/jobs' && method === 'GET') return sendJson(res, 200, handleMyJobs(auth));
  if (pathname === '/api/me/messages' && method === 'GET') return sendJson(res, 200, handleMyMessages(auth));
  if (pathname === '/api/jobs' && method === 'GET') return sendJson(res, 200, handleListJobs(url, auth));
  if (pathname === '/api/jobs' && method === 'POST') return handleCreateJob(req, res, auth);
  if (pathname === '/api/talent' && method === 'GET') return sendJson(res, 200, handleTalent(url, auth));
  if (pathname === '/api/billing/upgrade-request' && method === 'POST') return handleUpgradeRequest(req, res, auth);
  if (pathname === '/api/support/messages' && method === 'POST') return handleSupportMessage(req, res, auth);
  if (pathname === '/api/chat' && method === 'POST') {
    if (!allowRequest(`chat:${ip}`, 40, 10 * 60 * 1000)) {
      res.setHeader('Retry-After', '120');
      throw new HttpError(429, 'rate_limited', 'Too many requests. Please wait a moment.');
    }
    return handleChat(req, res, auth);
  }
  if (pathname === '/api/admin/upgrade-requests' && method === 'GET') return sendJson(res, 200, handleOwnerRequests(auth));
  if (pathname === '/api/admin/messages' && method === 'GET') return sendJson(res, 200, handleAdminMessages(auth));
  if (pathname === '/api/admin/users' && method === 'GET') return sendJson(res, 200, handleAdminUsers(auth));

  if ((m = pathname.match(/^\/api\/jobs\/(\d+)$/)) && method === 'GET') return sendJson(res, 200, handleGetJob(Number(m[1]), auth));
  if ((m = pathname.match(/^\/api\/jobs\/(\d+)$/)) && method === 'PATCH') return sendJson(res, 200, await handleUpdateJob(req, res, auth, Number(m[1])));
  if ((m = pathname.match(/^\/api\/jobs\/(\d+)\/apply$/)) && method === 'POST') return handleApply(req, res, auth, Number(m[1]));
  if ((m = pathname.match(/^\/api\/jobs\/(\d+)\/save$/)) && method === 'POST') return sendJson(res, 200, handleSaveJob(auth, Number(m[1]), true));
  if ((m = pathname.match(/^\/api\/jobs\/(\d+)\/save$/)) && method === 'DELETE') return sendJson(res, 200, handleSaveJob(auth, Number(m[1]), false));
  if ((m = pathname.match(/^\/api\/jobs\/(\d+)\/applicants$/)) && method === 'GET') return sendJson(res, 200, handleJobApplicants(auth, Number(m[1])));
  if ((m = pathname.match(/^\/api\/applications\/(\d+)$/)) && method === 'PATCH') return sendJson(res, 200, await handleUpdateApplication(req, res, auth, Number(m[1])));
  if ((m = pathname.match(/^\/api\/admin\/upgrade-requests\/(\d+)$/)) && method === 'POST') return sendJson(res, 200, await handleOwnerReview(req, res, auth, Number(m[1])));
  if ((m = pathname.match(/^\/api\/admin\/messages\/(\d+)$/)) && method === 'POST') return sendJson(res, 200, await handleAdminMessage(req, res, auth, Number(m[1])));

  throw new HttpError(404, 'not_found', 'API route not found.');
}

// ---------- Static files ----------

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, 'method_not_allowed', 'Method not allowed.');
  let rel = pathname === '/' ? '/index.html' : pathname;
  if (rel.includes('\0')) return fail(res, 400, 'bad_request', 'Bad request.');
  let filePath = resolve(PUBLIC_DIR, '.' + rel);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + sep)) return fail(res, 403, 'forbidden', 'Forbidden.');
  if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
    // Unknown page paths fall back to the single-page app. Missing assets stay 404.
    if (!extname(pathname)) filePath = resolve(PUBLIC_DIR, 'index.html');
    else {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
  }
  const ext = extname(filePath).toLowerCase();
  const data = readFileSync(filePath);
  const isHtml = ext === '.html';
  const isWorker = filePath.endsWith('sw.js');
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': data.length,
    'Cache-Control': isHtml || isWorker || ['.js', '.css', '.webmanifest'].includes(ext) ? 'no-cache' : (ext === '.woff2' ? 'public, max-age=604800' : 'public, max-age=3600'),
  });
  res.end(req.method === 'HEAD' ? undefined : data);
}

// ---------- Server ----------

async function requestHandler(req, res) {
  setSecurityHeaders(res);
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    let pathname;
    try { pathname = decodeURIComponent(url.pathname); } catch { throw new HttpError(400, 'bad_request', 'Bad request.'); }
    if (pathname.startsWith('/api/')) {
      const auth = getAuth(req);
      await handleApi(req, res, url, pathname, auth);
    } else {
      serveStatic(req, res, pathname);
    }
  } catch (error) {
    if (error instanceof HttpError) {
      if (!res.headersSent) fail(res, error.status, error.code, error.message);
      return;
    }
    console.error('[atlashire] request failed:', error?.message || error);
    if (!res.headersSent) fail(res, 500, 'server_error', 'Something went wrong. Please try again.');
  }
}

export function createApp() {
  return http.createServer(requestHandler);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startJobImport();
  startJobAlerts();
  const server = createApp();
  server.listen(PORT, HOST, () => {
    console.log(`AtlasHire is running on http://${HOST}:${PORT}`);
  });
  const shutdown = () => server.close(() => process.exit(0));
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
