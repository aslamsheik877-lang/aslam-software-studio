// Daily job alert email for AtlasHire job seekers.
// Once a day (after the daily job import) each seeker with alerts on gets
// the new jobs from the last 24 hours. Every email has a one-click unsubscribe link.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { db } from './db.mjs';
import { mailerConfigured, sendMail } from './mailer.mjs';

const FALLBACK_SECRET = 'atlashire-job-alerts-dev';
const DEFAULT_HOUR_UTC = 6; // 11:00 PKT / 09:00 Saudi time
const STOP_WORDS = new Set(['and', 'the', 'for', 'with', 'jobs', 'job', 'work', 'any', 'all', 'from', 'how', 'etc', 'our', 'you', 'your']);

function alertSecret(env = process.env) {
  return String(env.JOB_ALERTS_SECRET || FALLBACK_SECRET);
}

export function unsubscribeToken(userId, env = process.env) {
  return createHmac('sha256', alertSecret(env)).update(`job-alerts:${userId}`).digest('hex').slice(0, 32);
}

export function verifyUnsubscribeToken(userId, token, env = process.env) {
  if (!token || typeof token !== 'string') return false;
  const expected = unsubscribeToken(userId, env);
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function publicBaseUrl(env = process.env) {
  const raw = String(env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
  if (raw) return raw;
  const domain = String(env.RAILWAY_PUBLIC_DOMAIN || '').trim();
  if (domain) return `https://${domain}`;
  return 'http://localhost:3000';
}

// Text in the reader's language. Order: [en, ar, hi, ur, es, fr, zh, ja] by language code.
const TEXT = {
  en: {
    subject: '{n} new jobs on AtlasHire today',
    greet: 'Hi {name},',
    intro: 'Here are the new jobs added in the last 24 hours:',
    view: 'View job',
    all: 'See all jobs',
    reason: 'You get this email because daily job alerts are on for your AtlasHire account.',
    off: 'Turn off job alerts',
    salary_na: 'Salary not listed',
    per_month: '/ month',
    per_year: '/ year',
    onsite: 'On-site',
    hybrid: 'Hybrid',
    remote: 'Remote',
  },
  ar: {
    subject: '{n} وظائف جديدة على AtlasHire اليوم',
    greet: 'مرحباً {name}،',
    intro: 'إليك الوظائف الجديدة المضافة خلال آخر 24 ساعة:',
    view: 'عرض الوظيفة',
    all: 'شاهد كل الوظائف',
    reason: 'تصلك هذه الرسالة لأن تنبيهات الوظائف اليومية مفعّلة في حسابك على AtlasHire.',
    off: 'إيقاف تنبيهات الوظائف',
    salary_na: 'الراتب غير مذكور',
    per_month: '/ شهرياً',
    per_year: '/ سنوياً',
    onsite: 'في الموقع',
    hybrid: 'هجين',
    remote: 'عن بُعد',
  },
  hi: {
    subject: 'आज AtlasHire पर {n} नई नौकरियाँ',
    greet: 'नमस्ते {name},',
    intro: 'पिछले 24 घंटे में जुड़ी नई नौकरियाँ:',
    view: 'नौकरी देखें',
    all: 'सभी नौकरियाँ देखें',
    reason: 'यह ईमेल आपको मिल रही है क्योंकि आपके AtlasHire खाते में रोज़ की नौकरी अलर्ट चालू हैं।',
    off: 'नौकरी अलर्ट बंद करें',
    salary_na: 'वेतन नहीं दिया',
    per_month: '/ माह',
    per_year: '/ वर्ष',
    onsite: 'ऑफ़िस/साइट पर',
    hybrid: 'हाइब्रिड',
    remote: 'रिमोट',
  },
  ur: {
    subject: 'آج AtlasHire پر {n} نئی نوکریاں',
    greet: 'سلام {name}،',
    intro: 'پچھلے 24 گھنٹوں میں شامل نئی نوکریاں:',
    view: 'نوکری دیکھیں',
    all: 'تمام نوکریاں دیکھیں',
    reason: 'یہ ای میل آپ کو ملی کیونکہ آپ کے AtlasHire اکاؤنٹ میں روزانہ نوکری الرٹ آن ہیں۔',
    off: 'نوکری الرٹ بند کریں',
    salary_na: 'تنخواہ درج نہیں',
    per_month: '/ ماہ',
    per_year: '/ سال',
    onsite: 'سائٹ پر',
    hybrid: 'ہائبرڈ',
    remote: 'ریموٹ',
  },
  es: {
    subject: '{n} empleos nuevos en AtlasHire hoy',
    greet: 'Hola {name}:',
    intro: 'Estos son los empleos nuevos de las últimas 24 horas:',
    view: 'Ver empleo',
    all: 'Ver todos los empleos',
    reason: 'Recibes este correo porque las alertas diarias de empleo están activas en tu cuenta de AtlasHire.',
    off: 'Desactivar alertas de empleo',
    salary_na: 'Salario no indicado',
    per_month: '/ mes',
    per_year: '/ año',
    onsite: 'Presencial',
    hybrid: 'Híbrido',
    remote: 'Remoto',
  },
  fr: {
    subject: '{n} nouvelles offres sur AtlasHire aujourd’hui',
    greet: 'Bonjour {name},',
    intro: 'Voici les nouvelles offres ajoutées ces dernières 24 heures :',
    view: 'Voir l’offre',
    all: 'Voir toutes les offres',
    reason: 'Vous recevez cet e-mail car les alertes quotidiennes d’emploi sont activées sur votre compte AtlasHire.',
    off: 'Désactiver les alertes d’emploi',
    salary_na: 'Salaire non indiqué',
    per_month: '/ mois',
    per_year: '/ an',
    onsite: 'Sur site',
    hybrid: 'Hybride',
    remote: 'À distance',
  },
  zh: {
    subject: '今天 AtlasHire 新增 {n} 个职位',
    greet: '你好，{name}：',
    intro: '以下是过去 24 小时内新增的职位：',
    view: '查看职位',
    all: '查看全部职位',
    reason: '你收到这封邮件，是因为你的 AtlasHire 账户已开启每日职位提醒。',
    off: '关闭职位提醒',
    salary_na: '薪资未列出',
    per_month: '/ 月',
    per_year: '/ 年',
    onsite: '现场办公',
    hybrid: '混合办公',
    remote: '远程',
  },
  ja: {
    subject: '本日AtlasHireに{n}件の新着求人',
    greet: '{name}さん、こんにちは。',
    intro: '過去24時間に追加された新しい求人です：',
    view: '求人を見る',
    all: 'すべての求人を見る',
    reason: 'このメールは、AtlasHireアカウントで毎日の求人アラートが有効になっているため届いています。',
    off: '求人アラートを停止',
    salary_na: '給与未記載',
    per_month: '/ 月',
    per_year: '/ 年',
    onsite: '出社',
    hybrid: 'ハイブリッド',
    remote: 'リモート',
  },
};

function textFor(language) {
  return TEXT[String(language || 'en').toLowerCase()] || TEXT.en;
}

const fill = (template, vars) => template.replace(/\{(\w+)\}/g, (_, key) => (vars[key] ?? `{${key}}`));

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function roleTokens(user) {
  return String(`${user.desired_roles || ''} ${user.headline || ''}`)
    .toLowerCase().split(/[^a-z0-9+#.]+/)
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
}

function parseList(value) {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map((x) => String(x).toLowerCase()) : [];
  } catch {
    return [];
  }
}

function matchesUser(job, user, tokens) {
  const titleText = `${job.title} ${job.category}`.toLowerCase();
  if (tokens.some((tok) => titleText.includes(tok))) return true;
  const skills = parseList(job.skills);
  const userSkills = parseList(user.skills);
  if (userSkills.some((s) => skills.includes(s))) return true;
  if (user.country && String(job.country).toLowerCase() === String(user.country).toLowerCase()) return true;
  if ((user.work_pref === 'remote' || user.work_pref === 'any') && job.work_mode === 'remote') return true;
  return false;
}

// Personal matches come first; if there are too few, newest jobs fill the rest.
export function pickJobsForUser(user, jobs, limit = 8) {
  if (!Array.isArray(jobs) || !jobs.length) return [];
  const tokens = roleTokens(user);
  const matched = [];
  const rest = [];
  for (const job of jobs) {
    if (matchesUser(job, user, tokens)) matched.push(job);
    else rest.push(job);
  }
  if (matched.length >= 3) return matched.slice(0, limit);
  return [...matched, ...rest].slice(0, limit);
}

function salaryLine(job, text) {
  const min = Number(job.salary_min);
  const max = Number(job.salary_max);
  if (!Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || max < min) return text.salary_na;
  const amount = min === max ? `${job.currency} ${min.toLocaleString('en-US')}` : `${job.currency} ${min.toLocaleString('en-US')}–${max.toLocaleString('en-US')}`;
  const period = job.salary_period === 'month' ? text.per_month : job.salary_period === 'year' ? text.per_year : '';
  return `${amount} ${period}`.trim();
}

function modeLabel(job, text) {
  return { onsite: text.onsite, hybrid: text.hybrid, remote: text.remote }[job.work_mode] || job.work_mode;
}

export function buildJobAlertEmail(user, jobs, { baseUrl, env = process.env } = {}) {
  const base = (baseUrl || publicBaseUrl(env)).replace(/\/+$/, '');
  const text = textFor(user.language);
  const firstName = String(user.name || '').trim().split(/\s+/)[0] || String(user.name || 'there');
  const unsubUrl = `${base}/api/job-alerts/unsubscribe?u=${user.id}&t=${unsubscribeToken(user.id, env)}`;
  const subject = fill(text.subject, { n: jobs.length });

  const textLines = [
    fill(text.greet, { name: firstName }),
    '',
    text.intro,
    '',
  ];
  const htmlCards = [];
  jobs.forEach((job, index) => {
    const jobUrl = `${base}/#/job/${job.id}`;
    const place = [job.city, job.country].filter((v) => v && v !== 'Remote').join(', ') || job.country || job.region || '';
    const meta = [place, modeLabel(job, text), salaryLine(job, text)].filter(Boolean).join(' · ');
    textLines.push(`${index + 1}. ${job.title} — ${job.company_name}`);
    textLines.push(`   ${meta}`);
    textLines.push(`   ${jobUrl}`);
    textLines.push('');
    htmlCards.push(
      `<div style="border:1px solid #e5e7eb;border-radius:10px;padding:12px 14px;margin:10px 0">` +
      `<a href="${escapeHtml(jobUrl)}" style="font-weight:700;color:#0f766e;text-decoration:none;font-size:16px">${escapeHtml(job.title)}</a>` +
      `<div style="color:#374151;margin-top:4px">${escapeHtml(job.company_name)}</div>` +
      `<div style="color:#6b7280;font-size:13px;margin-top:2px">${escapeHtml(meta)}</div>` +
      `<div style="margin-top:8px"><a href="${escapeHtml(jobUrl)}" style="color:#0f766e;font-size:14px">${escapeHtml(text.view)} →</a></div>` +
      `</div>`,
    );
  });
  textLines.push(`${text.all}: ${base}/#/jobs`);
  textLines.push('');
  textLines.push('--');
  textLines.push(text.reason);
  textLines.push(`${text.off}: ${unsubUrl}`);

  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;color:#111827;line-height:1.5">` +
    `<h2 style="color:#0f766e;font-size:20px;margin:0 0 12px">${escapeHtml(fill(text.subject, { n: jobs.length }))}</h2>` +
    `<p style="margin:0 0 6px">${escapeHtml(fill(text.greet, { name: firstName }))}</p>` +
    `<p style="margin:0 0 12px">${escapeHtml(text.intro)}</p>` +
    htmlCards.join('') +
    `<p style="margin:16px 0"><a href="${escapeHtml(base)}/#/jobs" style="color:#0f766e;font-weight:700">${escapeHtml(text.all)}</a></p>` +
    `<hr style="border:none;border-top:1px solid #e5e7eb;margin:18px 0">` +
    `<p style="color:#6b7280;font-size:12px;margin:0 0 6px">${escapeHtml(text.reason)}</p>` +
    `<p style="color:#6b7280;font-size:12px;margin:0"><a href="${escapeHtml(unsubUrl)}" style="color:#6b7280">${escapeHtml(text.off)}</a></p>` +
    `</div>`;

  return { subject, text: textLines.join('\n'), html, unsubUrl };
}

export async function sendDailyJobAlerts({ now = new Date(), fetchImpl = fetch, env = process.env, limit = 8 } = {}) {
  if (env.JOB_ALERTS_DISABLED === '1') return { sent: 0, failed: 0, skipped: 'disabled' };
  if (!mailerConfigured(env)) return { sent: 0, failed: 0, skipped: 'not_configured' };

  const today = now.toISOString().slice(0, 10);
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const jobs = db.prepare(
    "SELECT * FROM jobs WHERE status = 'active' AND is_demo = 0 AND created_at >= ? ORDER BY created_at DESC, id DESC LIMIT 100",
  ).all(since);
  if (!jobs.length) return { sent: 0, failed: 0, skipped: 'no_jobs' };

  const users = db.prepare(
    "SELECT * FROM users WHERE role = 'seeker' AND job_alerts = 1 AND (job_alerts_sent_on IS NULL OR job_alerts_sent_on <> ?) ORDER BY id",
  ).all(today);
  if (!users.length) return { sent: 0, failed: 0, skipped: 'no_users', jobs: jobs.length };

  let sent = 0;
  let failed = 0;
  const markSent = db.prepare('UPDATE users SET job_alerts_sent_on = ? WHERE id = ?');
  for (const user of users) {
    const picked = pickJobsForUser(user, jobs, limit);
    if (!picked.length) continue;
    const email = buildJobAlertEmail(user, picked, { env });
    const result = await sendMail({
      to: user.email,
      subject: email.subject,
      text: email.text,
      html: email.html,
      headers: { 'List-Unsubscribe': `<${email.unsubUrl}>` },
      fetchImpl,
      env,
    });
    if (result.status === 'sent') {
      markSent.run(today, user.id);
      sent += 1;
      console.log(`[job-alerts] sent to user ${user.id} (${picked.length} jobs)`);
    } else {
      failed += 1;
      console.error(`[job-alerts] failed for user ${user.id}: ${result.detail || result.status}`);
    }
  }
  return { sent, failed, users: users.length, jobs: jobs.length };
}

export function startJobAlerts() {
  if (process.env.JOB_ALERTS_DISABLED === '1') return;
  const hour = Number(process.env.JOB_ALERTS_HOUR_UTC ?? DEFAULT_HOUR_UTC);
  const alertHour = Number.isFinite(hour) && hour >= 0 && hour <= 23 ? hour : DEFAULT_HOUR_UTC;
  const run = async () => {
    if (new Date().getUTCHours() < alertHour) return;
    try {
      const result = await sendDailyJobAlerts();
      if (result.sent || result.failed) {
        console.log(`[job-alerts] sent ${result.sent}, failed ${result.failed} (users ${result.users || 0}, jobs ${result.jobs || 0})`);
      }
    } catch (error) {
      console.error('[job-alerts] failed:', error?.message || error);
    }
  };
  setTimeout(run, 30_000).unref();
  setInterval(run, 15 * 60 * 1000).unref();
}
