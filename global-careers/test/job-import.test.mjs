import test, { after } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_PATH = ':memory:';
process.env.NODE_ENV = 'test';

const { db } = await import('../src/db.mjs');
const { importDailyJobs, mapJobicyJob, htmlToText, DAILY_IMPORT_LIMIT } = await import('../src/job-import.mjs');

after(() => db.close());

function rawJob(id, extra = {}) {
  return {
    id,
    url: `https://jobicy.com/jobs/${id}-remote-job-${id}`,
    jobTitle: `Senior Support Specialist ${id}`,
    companyName: `Example Co ${id}`,
    jobIndustry: ['Customer Service'],
    jobType: ['Full-Time'],
    jobTypeSlugs: ['full-time'],
    jobGeo: 'USA',
    jobExcerpt: 'Help customers by chat and email.',
    jobDescription: `<h3>About the role</h3><p>Help customers by chat and email every day.</p><ul><li>Answer questions</li></ul><p>Source: Jobicy</p>`,
    pubDate: '2026-12-24T10:00:00+00:00',
    salaryMin: 50000,
    salaryMax: 60000,
    salaryCurrency: 'USD',
    salaryPeriod: 'yearly',
    ...extra,
  };
}

function fakeFetch(jobs) {
  return async () => ({ ok: true, status: 200, json: async () => ({ jobs }) });
}

test('mapJobicyJob turns one Jobicy job into a clean job row', () => {
  const job = mapJobicyJob(rawJob(1));
  assert.ok(job);
  assert.equal(job.title, 'Senior Support Specialist 1');
  assert.equal(job.company, 'Example Co 1');
  assert.equal(job.country, 'United States');
  assert.equal(job.city, 'Remote');
  assert.equal(job.region, 'Remote');
  assert.equal(job.workMode, 'remote');
  assert.equal(job.jobType, 'full-time');
  assert.equal(job.category, 'Customer Support & Admin');
  assert.equal(job.salaryMin, 50000);
  assert.equal(job.salaryMax, 60000);
  assert.equal(job.currency, 'USD');
  assert.equal(job.salaryPeriod, 'year');
  assert.equal(job.sourceName, 'Jobicy');
  assert.equal(job.sourceId, '1');
  assert.equal(job.sourceUrl, 'https://jobicy.com/jobs/1-remote-job-1');
  assert.ok(job.description.includes('Help customers by chat and email'));
  assert.ok(!job.description.includes('<'));
  assert.ok(job.description.includes('Source: Jobicy'));

  // Anywhere / region values become Global remote roles.
  assert.equal(mapJobicyJob(rawJob(2, { jobGeo: 'Anywhere' })).country, 'Global');
  assert.equal(mapJobicyJob(rawJob(3, { jobGeo: 'Germany' })).country, 'Germany');

  // Only real Jobicy job URLs are accepted.
  assert.equal(mapJobicyJob(rawJob(4, { url: 'https://evil.example/job' })), null);
  assert.equal(mapJobicyJob(rawJob(5, { jobTitle: '' })), null);
  // Hourly pay is skipped instead of being shown with the wrong period.
  assert.equal(mapJobicyJob(rawJob(6, { salaryPeriod: 'hourly' })).salaryMin, null);

  assert.equal(htmlToText('<p>A &amp; B</p><ul><li>One</li></ul>'), 'A & B\n- One');
});

test('importDailyJobs adds 5 real jobs a day, skips duplicates and prunes old imports', async () => {
  const pool = Array.from({ length: 20 }, (_, i) => rawJob(100 + i));
  const day1 = new Date('2026-12-24T09:00:00Z');

  const first = await importDailyJobs({ now: day1, fetchImpl: fakeFetch(pool) });
  assert.equal(DAILY_IMPORT_LIMIT, 5);
  assert.equal(first.imported, 5);
  assert.equal(first.today, 5);

  const rows = db.prepare("SELECT * FROM jobs WHERE source_name = 'Jobicy' ORDER BY id").all();
  assert.equal(rows.length, 5);
  assert.ok(rows.every((r) => r.is_demo === 0 && r.employer_id === null && r.status === 'active'));
  assert.ok(rows.every((r) => /^https:\/\/jobicy\.com\/jobs\//.test(r.source_url)));

  // Same UTC day: no more jobs.
  const again = await importDailyJobs({ now: new Date('2026-12-24T22:00:00Z'), fetchImpl: fakeFetch(pool) });
  assert.equal(again.imported, 0);
  assert.equal(again.today, 5);

  // Next day: 5 new jobs, already imported ones are skipped.
  const day2 = new Date('2026-12-25T09:00:00Z');
  const next = await importDailyJobs({ now: day2, fetchImpl: fakeFetch([...pool].reverse()) });
  assert.equal(next.imported, 5);
  assert.equal(next.today, 5);
  const ids = db.prepare("SELECT source_id FROM jobs WHERE source_name = 'Jobicy'").all().map((r) => r.source_id);
  assert.equal(new Set(ids).size, 10);

  // Old imported jobs are removed after the retention window; employer posts stay.
  db.prepare("UPDATE jobs SET created_at = '2026-11-01T00:00:00.000Z' WHERE source_id = '100'").run();
  db.prepare(`
    INSERT INTO jobs (employer_id, title, company_name, company_tone, country, city, region, work_mode, job_type, category,
      description, skills, benefits, featured, is_demo, status, created_at)
    VALUES (NULL, 'Employer role kept', 'Keep Co', 'blue', 'India', 'Pune', 'Asia', 'onsite', 'full-time', 'Engineering',
      'This is an employer posted job that must survive cleanup.', '[]', '[]', 0, 0, 'active', '2026-11-01T00:00:00.000Z')
  `).run();
  const day3 = new Date('2026-12-26T09:00:00Z');
  const third = await importDailyJobs({ now: day3, fetchImpl: fakeFetch(pool) });
  assert.equal(third.imported, 5);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE source_id = '100'").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE title = 'Employer role kept'").get().n, 1);
});
