import test, { after } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_PATH = ':memory:';
process.env.NODE_ENV = 'test';
process.env.OWNER_EMAIL = 'owner@example.test';
process.env.JOB_ALERTS_SECRET = 'test-alert-secret';
process.env.PUBLIC_URL = 'https://atlashire.example.test';

const { createApp } = await import('../server.mjs');
const { db } = await import('../src/db.mjs');
const {
  sendDailyJobAlerts, pickJobsForUser, buildJobAlertEmail, unsubscribeToken, verifyUnsubscribeToken,
} = await import('../src/job-alerts.mjs');

const server = createApp();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
});

const now = new Date();
const nowIso = now.toISOString();
const dayAgo = new Date(now.getTime() - 3 * 60 * 60 * 1000).toISOString();
const oldIso = new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000).toISOString();

function addUser({ name, email, role = 'seeker', language = 'en', alerts = 1, desiredRoles = '', skills = '[]' }) {
  const result = db.prepare(`
    INSERT INTO users (name, email, password_hash, role, country, whatsapp, language, headline, skills, desired_roles, job_alerts, trial_ends_at, created_at)
    VALUES (?, ?, 'x', ?, '', '', ?, '', ?, ?, ?, ?, ?)
  `).run(name, email, role, language, skills, desiredRoles, alerts, nowIso, nowIso);
  return Number(result.lastInsertRowid);
}

function addJob({ title, company, country = 'Saudi Arabia', city = 'Riyadh', workMode = 'onsite', createdAt = dayAgo, skills = '[]' }) {
  const result = db.prepare(`
    INSERT INTO jobs (employer_id, title, company_name, company_tone, country, city, region, work_mode, job_type, category,
      salary_min, salary_max, currency, salary_period, description, skills, benefits, featured, is_demo, status, created_at)
    VALUES (NULL, ?, ?, 'blue', ?, ?, ?, ?, 'full-time', 'Engineering', 4000, 6000, 'SAR', 'month', 'Real job for alert test.', ?, '[]', 0, 0, 'active', ?)
  `).run(title, company, country, city, country, workMode, skills, createdAt);
  return Number(result.lastInsertRowid);
}

// Test data: two seekers with alerts on, one employer (never gets alerts), one seeker opted out.
const seekerA = addUser({ name: 'Ali Khan', email: 'ali@example.test', desiredRoles: 'frontend developer', skills: '["React"]' });
const seekerB = addUser({ name: 'Sara', email: 'sara@example.test', desiredRoles: 'driver' });
const employer = addUser({ name: 'Boss', email: 'boss@example.test', role: 'employer', alerts: 0 });
const optedOut = addUser({ name: 'No Mail', email: 'nomail@example.test', alerts: 0 });
addJob({ title: 'Frontend Developer', company: 'Tech Co', skills: '["React"]' });
addJob({ title: 'Accountant', company: 'Finance Co' });
addJob({ title: 'Light Driver', company: 'Transport Co' });
addJob({ title: 'Old Job', company: 'Old Co', createdAt: oldIso });

function fakeMailjet(calls) {
  return async (url, options) => {
    calls.push({ url, options, body: JSON.parse(options.body) });
    return { ok: true, status: 200, text: async () => JSON.stringify({ Messages: [{ Status: 'success' }] }) };
  };
}

const testEnv = { JOB_ALERTS_SECRET: 'test-alert-secret', MAILJET_API_KEY: 'k', MAILJET_SECRET_KEY: 's', MAILJET_FROM: 'hello@example.test', PUBLIC_URL: 'https://atlashire.example.test' };

test('alert emails go to seekers with alerts on, not to employers or opted-out users, once a day', async () => {
  const calls = [];
  const first = await sendDailyJobAlerts({ now, fetchImpl: fakeMailjet(calls), env: testEnv });
  assert.equal(first.sent, 2);
  assert.equal(first.failed, 0);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://api.mailjet.com/v3.1/send');

  const recipients = calls.map((c) => c.body.Messages[0].To[0].Email).sort();
  assert.deepEqual(recipients, ['ali@example.test', 'sara@example.test']);
  assert.ok(!recipients.includes('boss@example.test'));
  assert.ok(!recipients.includes('nomail@example.test'));

  const aliMail = calls.find((c) => c.body.Messages[0].To[0].Email === 'ali@example.test').body.Messages[0];
  assert.match(aliMail.Subject, /3 new jobs/);
  assert.ok(aliMail.TextPart.startsWith('Frontend Developer') || aliMail.TextPart.indexOf('1. Frontend Developer') !== -1, 'role match should come first');
  assert.ok(aliMail.TextPart.includes('Old Job') === false, 'old jobs are not included');
  assert.ok(aliMail.HTMLPart.includes('Frontend Developer'));
  assert.ok(aliMail.TextPart.includes('/api/job-alerts/unsubscribe?u=' + seekerA));
  assert.ok(aliMail.Headers['List-Unsubscribe'].includes('/api/job-alerts/unsubscribe'));

  // Same UTC day: no duplicate email.
  const second = await sendDailyJobAlerts({ now, fetchImpl: fakeMailjet(calls), env: testEnv });
  assert.equal(second.sent, 0);
  assert.equal(calls.length, 2);

  // Next day: alerts go out again.
  const nextDay = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const third = await sendDailyJobAlerts({ now: nextDay, fetchImpl: fakeMailjet(calls), env: testEnv });
  assert.equal(third.sent, 0, 'no new jobs in the last 24h of the next day, so no email');
});

test('pickJobsForUser puts matches first and fills with newest jobs; email is in the user language', () => {
  const jobs = db.prepare("SELECT * FROM jobs WHERE is_demo = 0 AND status = 'active' ORDER BY created_at DESC, id DESC").all();
  const user = { id: 1, name: 'Ali', desired_roles: 'frontend developer', skills: '["React"]', country: '', work_pref: 'any' };
  const picked = pickJobsForUser(user, jobs, 8);
  assert.equal(picked[0].title, 'Frontend Developer');
  assert.equal(picked.length, jobs.length);

  const saJobs = jobs.filter((j) => j.title !== 'Old Job');
  const urdu = buildJobAlertEmail({ id: 5, name: 'Ali', language: 'ur' }, saJobs, { env: testEnv });
  assert.match(urdu.subject, /نئی نوکریاں/);
  assert.ok(urdu.unsubUrl.endsWith(`u=5&t=${unsubscribeToken(5, testEnv)}`));
  assert.equal(verifyUnsubscribeToken(5, unsubscribeToken(5, testEnv), testEnv), true);
  assert.equal(verifyUnsubscribeToken(5, 'bad-token', testEnv), false);
  assert.equal(verifyUnsubscribeToken(6, unsubscribeToken(5, testEnv), testEnv), false);
});

test('unsubscribe link turns alerts off and bad tokens are rejected', async () => {
  const bad = await fetch(`${base}/api/job-alerts/unsubscribe?u=${seekerB}&t=wrong`);
  assert.equal(bad.status, 400);
  assert.equal(db.prepare('SELECT job_alerts FROM users WHERE id = ?').get(seekerB).job_alerts, 1);

  const good = await fetch(`${base}/api/job-alerts/unsubscribe?u=${seekerB}&t=${unsubscribeToken(seekerB, testEnv)}`);
  assert.equal(good.status, 200);
  assert.match(await good.text(), /Job alerts are off/);
  assert.equal(db.prepare('SELECT job_alerts FROM users WHERE id = ?').get(seekerB).job_alerts, 0);

  // Unsubscribed user no longer gets the daily email.
  db.prepare('UPDATE users SET job_alerts_sent_on = NULL WHERE id = ?').run(seekerA);
  const calls = [];
  const res = await sendDailyJobAlerts({ now, fetchImpl: fakeMailjet(calls), env: testEnv });
  assert.equal(res.sent, 1);
  assert.equal(calls[0].body.Messages[0].To[0].Email, 'ali@example.test');
  assert.equal(db.prepare('SELECT job_alerts FROM users WHERE id = ?').get(employer).job_alerts, 0);
  assert.equal(db.prepare('SELECT job_alerts FROM users WHERE id = ?').get(optedOut).job_alerts, 0);
});
