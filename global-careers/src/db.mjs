import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATEGORY_NAMES, TRIAL_DAYS } from './catalog.mjs';
import { SEED_JOBS } from './seed-data.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_DB = resolve(HERE, '..', 'data', 'atlashire.db');
const DB_PATH = process.env.DATABASE_PATH || DEFAULT_DB;

if (DB_PATH !== ':memory:') mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('seeker', 'employer', 'recruiter')),
    country TEXT NOT NULL DEFAULT '',
    whatsapp TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT 'en',
    headline TEXT NOT NULL DEFAULT '',
    bio TEXT NOT NULL DEFAULT '',
    skills TEXT NOT NULL DEFAULT '[]',
    desired_roles TEXT NOT NULL DEFAULT '',
    desired_salary INTEGER,
    currency TEXT NOT NULL DEFAULT 'USD',
    work_pref TEXT NOT NULL DEFAULT 'any',
    company_name TEXT NOT NULL DEFAULT '',
    open_to_work INTEGER NOT NULL DEFAULT 1,
    trial_ends_at TEXT NOT NULL,
    premium_until TEXT,
    premium_plan TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employer_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    company_name TEXT NOT NULL,
    company_tone TEXT NOT NULL DEFAULT 'blue',
    country TEXT NOT NULL,
    city TEXT NOT NULL,
    region TEXT NOT NULL,
    work_mode TEXT NOT NULL,
    job_type TEXT NOT NULL,
    category TEXT NOT NULL,
    salary_min INTEGER,
    salary_max INTEGER,
    currency TEXT NOT NULL DEFAULT 'USD',
    salary_period TEXT NOT NULL DEFAULT 'year',
    description TEXT NOT NULL,
    skills TEXT NOT NULL DEFAULT '[]',
    benefits TEXT NOT NULL DEFAULT '[]',
    featured INTEGER NOT NULL DEFAULT 0,
    is_demo INTEGER NOT NULL DEFAULT 0,
    source_name TEXT NOT NULL DEFAULT '',
    source_id TEXT NOT NULL DEFAULT '',
    source_url TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS applications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    cover_note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'submitted',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(job_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS saved_jobs (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, job_id)
  );

  CREATE TABLE IF NOT EXISTS upgrade_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    plan TEXT NOT NULL,
    billing TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    reviewed_at TEXT
  );

  CREATE TABLE IF NOT EXISTS support_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    whatsapp TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open',
    created_at TEXT NOT NULL,
    resolved_at TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_support_user ON support_messages(user_id);
  CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
  CREATE INDEX IF NOT EXISTS idx_jobs_category ON jobs(category);
  CREATE INDEX IF NOT EXISTS idx_jobs_employer ON jobs(employer_id);
  CREATE INDEX IF NOT EXISTS idx_applications_user ON applications(user_id);
  CREATE INDEX IF NOT EXISTS idx_applications_job ON applications(job_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
`);

// Older local databases were created before the WhatsApp columns existed.
function ensureColumn(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    return true;
  }
  return false;
}
ensureColumn('users', 'whatsapp', "TEXT NOT NULL DEFAULT ''");
// Daily job alert email: on for job seekers, off for employers and recruiters.
const addedJobAlerts = ensureColumn('users', 'job_alerts', 'INTEGER NOT NULL DEFAULT 1');
if (addedJobAlerts) db.exec("UPDATE users SET job_alerts = 0 WHERE role <> 'seeker'");
ensureColumn('users', 'job_alerts_sent_on', 'TEXT');
ensureColumn('support_messages', 'whatsapp', "TEXT NOT NULL DEFAULT ''");
ensureColumn('support_messages', 'admin_reply', "TEXT NOT NULL DEFAULT ''");
ensureColumn('support_messages', 'replied_at', 'TEXT');
// Imported real jobs (source) carry their original listing id and URL.
ensureColumn('jobs', 'source_name', "TEXT NOT NULL DEFAULT ''");
ensureColumn('jobs', 'source_id', "TEXT NOT NULL DEFAULT ''");
ensureColumn('jobs', 'source_url', "TEXT NOT NULL DEFAULT ''");
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_source ON jobs(source_name, source_id) WHERE source_name <> ''");

// The early preview shipped fictional sample jobs. Remove them from real databases;
// tests keep their in-memory sample seed for flow checks.
export function removeSampleJobs() {
  return db.prepare('DELETE FROM jobs WHERE is_demo = 1').run().changes;
}
if (process.env.NODE_ENV !== 'test') removeSampleJobs();

export function seedIfEmpty() {
  const count = db.prepare('SELECT COUNT(*) AS n FROM jobs').get().n;
  if (count > 0) return 0;

  const insert = db.prepare(`
    INSERT INTO jobs (
      employer_id, title, company_name, company_tone, country, city, region, work_mode, job_type, category,
      salary_min, salary_max, currency, salary_period, description, skills, benefits, featured, is_demo, status, created_at
    ) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'active', ?)
  `);

  const base = Date.now();
  db.exec('BEGIN');
  try {
    SEED_JOBS.forEach((job, index) => {
      if (!CATEGORY_NAMES.includes(job.category)) {
        throw new Error(`Seed job has unknown category: ${job.category}`);
      }
      // Stagger timestamps so the sample feed has a stable, natural order.
      const createdAt = new Date(base - index * 36e5).toISOString();
      insert.run(
        job.title, job.company_name, job.company_tone, job.country, job.city, job.region,
        job.work_mode, job.job_type, job.category, job.salary_min, job.salary_max, job.currency,
        job.salary_period, job.description, JSON.stringify(job.skills), JSON.stringify(job.benefits),
        job.featured, createdAt,
      );
    });
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return SEED_JOBS.length;
}

export function trialEndIso(from = new Date()) {
  return new Date(from.getTime() + TRIAL_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

export function addMonthsIso(fromIso, months) {
  const d = new Date(fromIso);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d.toISOString();
}
