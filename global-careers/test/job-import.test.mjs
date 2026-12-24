import test, { after } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_PATH = ':memory:';
process.env.NODE_ENV = 'test';
delete process.env.JOOBLE_API_KEY;

const { db } = await import('../src/db.mjs');
const {
  importDailyJobs, mapJobicyJob, mapHimalayasJob, mapRemoteOkJob, mapRemotiveJob, mapJoobleJob, joobleSource,
  htmlToText, DAILY_IMPORT_LIMIT,
} = await import('../src/job-import.mjs');

after(() => db.close());

function rawJobicy(id, extra = {}) {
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
    jobDescription: '<h3>About the role</h3><p>Help customers by chat and email every day.</p><ul><li>Answer questions</li></ul><p>Source: Jobicy</p>',
    pubDate: '2026-12-24T10:00:00+00:00',
    salaryMin: 50000,
    salaryMax: 60000,
    salaryCurrency: 'USD',
    salaryPeriod: 'yearly',
    ...extra,
  };
}

function rawHimalayas(id, extra = {}) {
  return {
    guid: `https://himalayas.app/companies/example/jobs/software-engineer-${id}`,
    applicationLink: `https://himalayas.app/companies/example/jobs/software-engineer-${id}?utm_source=api`,
    title: `Software Engineer ${id}`,
    companyName: `Himalaya Co ${id}`,
    excerpt: 'Build web apps with the team.',
    description: '<p>Build web apps with the team every day.</p><ul><li>Write JavaScript</li></ul>',
    employmentType: 'Full Time',
    minSalary: 100000,
    maxSalary: 120000,
    currency: 'USD',
    salaryPeriod: 'annual',
    locationRestrictions: ['Worldwide'],
    categories: ['Software-Engineer'],
    parentCategories: ['Developer'],
    pubDate: 1798139131,
    ...extra,
  };
}

function rawRemoteOk(id, extra = {}) {
  return {
    id: String(id),
    slug: `python-developer-${id}`,
    position: `Python Developer ${id}`,
    company: `Remote Co ${id}`,
    url: `https://remoteOK.com/remote-jobs/python-developer-${id}`,
    apply_url: `https://remoteOK.com/remote-jobs/python-developer-${id}`,
    location: 'Worldwide',
    tags: ['python', 'django'],
    salary_min: 0,
    salary_max: 0,
    description: '<p>Write Python services and tests for customers.</p>',
    date: '2026-12-23T20:00:21+00:00',
    ...extra,
  };
}

function rawRemotive(id, extra = {}) {
  return {
    id,
    url: `https://remotive.com/remote-jobs/software-development/developer-${id}`,
    title: `Frontend Developer ${id}`,
    company_name: `Remotive Co ${id}`,
    category: 'Software Development',
    tags: ['react', 'typescript'],
    job_type: 'full_time',
    candidate_required_location: 'USA, Canada, Europe',
    salary: '$3.5k-$5k/month',
    description: '<p>Build React screens and test them with the team.</p>',
    publication_date: '2026-12-18T17:17:18',
    ...extra,
  };
}

// Fake network: answers each board's own URL with that board's payload.
function fakeFetch({ jobicy = [], himalayas = [], remoteok = [], remotive = [] } = {}) {
  return async (url) => {
    if (url.includes('jobicy.com')) return { ok: true, status: 200, json: async () => ({ jobs: jobicy }) };
    if (url.includes('himalayas.app')) return { ok: true, status: 200, json: async () => ({ jobs: himalayas }) };
    if (url.includes('remoteok.com')) return { ok: true, status: 200, json: async () => ([{ last_updated: 1, legal: 'Terms' }, ...remoteok]) };
    if (url.includes('remotive.com')) return { ok: true, status: 200, json: async () => ({ jobs: remotive }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
}

test('mapJobicyJob turns one Jobicy job into a clean job row', () => {
  const job = mapJobicyJob(rawJobicy(1));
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
  assert.equal(mapJobicyJob(rawJobicy(2, { jobGeo: 'Anywhere' })).country, 'Global');
  assert.equal(mapJobicyJob(rawJobicy(3, { jobGeo: 'Germany' })).country, 'Germany');

  // Only real Jobicy job URLs are accepted.
  assert.equal(mapJobicyJob(rawJobicy(4, { url: 'https://evil.example/job' })), null);
  assert.equal(mapJobicyJob(rawJobicy(5, { jobTitle: '' })), null);
  // Hourly pay is skipped instead of being shown with the wrong period.
  assert.equal(mapJobicyJob(rawJobicy(6, { salaryPeriod: 'hourly' })).salaryMin, null);

  assert.equal(htmlToText('<p>A &amp; B</p><ul><li>One</li></ul>'), 'A & B\n- One');
});

test('mapHimalayasJob, mapRemoteOkJob and mapRemotiveJob map their own feeds', () => {
  const him = mapHimalayasJob(rawHimalayas(1));
  assert.ok(him);
  assert.equal(him.sourceName, 'Himalayas');
  assert.equal(him.sourceUrl, 'https://himalayas.app/companies/example/jobs/software-engineer-1?utm_source=api');
  assert.equal(him.sourceId, 'https://himalayas.app/companies/example/jobs/software-engineer-1');
  assert.equal(him.title, 'Software Engineer 1');
  assert.equal(him.country, 'Global');
  assert.equal(him.jobType, 'full-time');
  assert.equal(him.category, 'Technology & IT');
  assert.equal(him.salaryMin, 100000);
  assert.equal(him.salaryMax, 120000);
  assert.equal(him.salaryPeriod, 'year');
  assert.ok(him.description.includes('Source: Himalayas'));
  assert.equal(mapHimalayasJob(rawHimalayas(2, { locationRestrictions: ['United States'] })).country, 'United States');
  assert.equal(mapHimalayasJob(rawHimalayas(3, { applicationLink: 'https://evil.example/job' })), null);

  const rok = mapRemoteOkJob(rawRemoteOk(1));
  assert.ok(rok);
  assert.equal(rok.sourceName, 'Remote OK');
  assert.equal(rok.sourceId, '1');
  assert.equal(rok.sourceUrl, 'https://remoteOK.com/remote-jobs/python-developer-1');
  assert.equal(rok.country, 'Global');
  assert.equal(rok.jobType, 'full-time');
  assert.equal(rok.category, 'Technology & IT');
  assert.equal(rok.salaryMin, null);
  assert.ok(rok.description.includes('Source: Remote OK'));
  assert.equal(mapRemoteOkJob(rawRemoteOk(2, { location: 'US Only' })).country, 'United States');
  // The legal notice item and foreign URLs are never imported.
  assert.equal(mapRemoteOkJob({ last_updated: 1, legal: 'Terms' }), null);
  assert.equal(mapRemoteOkJob(rawRemoteOk(3, { url: 'https://evil.example/job' })), null);

  const rem = mapRemotiveJob(rawRemotive(1));
  assert.ok(rem);
  assert.equal(rem.sourceName, 'Remotive');
  assert.equal(rem.sourceId, '1');
  assert.equal(rem.sourceUrl, 'https://remotive.com/remote-jobs/software-development/developer-1');
  assert.equal(rem.country, 'United States');
  assert.equal(rem.jobType, 'full-time');
  assert.equal(rem.category, 'Technology & IT');
  assert.equal(rem.salaryMin, null);
  assert.ok(rem.description.includes('Source: Remotive'));
  assert.equal(mapRemotiveJob(rawRemotive(2, { candidate_required_location: 'Worldwide' })).country, 'Global');
  assert.equal(mapRemotiveJob(rawRemotive(3, { url: 'https://evil.example/job' })), null);
});

test('mapJoobleJob maps a local Jooble job and joobleSource turns on only with a key', async () => {
  const job = mapJoobleJob({
    title: 'Civil Engineer',
    location: 'Riyadh, Saudi Arabia',
    snippet: 'Manage site works for a contracting company in Riyadh.',
    salary: '8,000 - 12,000 SAR',
    source: 'Bayt',
    type: 'Full-time',
    link: 'https://sa.jooble.org/desc/123456?ckey=abc',
    company: 'Riyadh Contracting Co',
    updated: '2026-12-24T08:00:00Z',
  });
  assert.ok(job);
  assert.equal(job.sourceName, 'Jooble');
  assert.equal(job.sourceId, 'https://sa.jooble.org/desc/123456?ckey=abc');
  assert.equal(job.sourceUrl, 'https://sa.jooble.org/desc/123456?ckey=abc');
  assert.equal(job.country, 'Saudi Arabia');
  assert.equal(job.city, 'Riyadh');
  assert.equal(job.workMode, 'onsite');
  assert.equal(job.jobType, 'full-time');
  assert.equal(job.salaryMin, null);
  assert.ok(job.description.includes('Source: Jooble'));
  assert.equal(mapJoobleJob({ title: 'Bad link job', company: 'X', link: 'https://evil.example/job' }), null);
  assert.equal(mapJoobleJob({ title: '', company: 'X', link: 'https://sa.jooble.org/desc/1' }), null);

  // No key, no Jooble source.
  assert.equal(joobleSource({}), null);
  assert.equal(joobleSource({ JOOBLE_API_KEY: '  ' }), null);

  const calls = [];
  const source = joobleSource({ JOOBLE_API_KEY: 'test-key', JOOBLE_LOCATION: 'Riyadh', JOOBLE_KEYWORDS: 'engineer, accountant' });
  assert.equal(source.name, 'Jooble');
  const jobs = await source.fetch(async (url, init) => {
    calls.push({ url, init });
    return {
      ok: true,
      status: 200,
      json: async () => ({
        totalCount: 1,
        jobs: [{ title: 'Site Engineer', company: 'ACME', location: 'Riyadh', snippet: 'Site work in Riyadh city.', link: 'https://sa.jooble.org/desc/9' }],
      }),
    };
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://sa.jooble.org/api/test-key');
  assert.equal(calls[0].init.method, 'POST');
  assert.deepEqual(JSON.parse(calls[0].init.body), { keywords: 'engineer', location: 'Riyadh' });
  assert.equal(jobs.length, 1);
});

test('importDailyJobs adds 5 jobs a day from all four boards, skips duplicates and prunes old imports', async () => {
  const pools = {
    jobicy: Array.from({ length: 8 }, (_, i) => rawJobicy(`j-${100 + i}`, { jobTitle: `Support Role j-${100 + i}` })),
    himalayas: Array.from({ length: 8 }, (_, i) => rawHimalayas(`h-${100 + i}`, { title: `Engineer Role h-${100 + i}`, companyName: `Himalaya Co h-${100 + i}` })),
    remoteok: Array.from({ length: 8 }, (_, i) => rawRemoteOk(`r-${100 + i}`, { position: `Python Role r-${100 + i}`, company: `Remote Co r-${100 + i}` })),
    remotive: Array.from({ length: 8 }, (_, i) => rawRemotive(`m-${100 + i}`, { title: `Frontend Role m-${100 + i}`, company_name: `Remotive Co m-${100 + i}` })),
  };
  const reversed = Object.fromEntries(Object.entries(pools).map(([k, v]) => [k, [...v].reverse()]));
  const day1 = new Date('2026-12-24T09:00:00Z');

  const first = await importDailyJobs({ now: day1, fetchImpl: fakeFetch(pools) });
  assert.equal(DAILY_IMPORT_LIMIT, 5);
  assert.equal(first.imported, 5);
  assert.equal(first.today, 5);

  const rows = db.prepare("SELECT * FROM jobs WHERE source_name <> '' ORDER BY id").all();
  assert.equal(rows.length, 5);
  assert.ok(rows.every((r) => r.is_demo === 0 && r.employer_id === null && r.status === 'active'));
  const bySource = {};
  for (const row of rows) bySource[row.source_name] = (bySource[row.source_name] || 0) + 1;
  assert.deepEqual(Object.keys(bySource).sort(), ['Himalayas', 'Jobicy', 'Remote OK', 'Remotive']);
  assert.deepEqual(Object.values(bySource).sort(), [1, 1, 1, 2]);
  assert.ok(rows.every((r) => /^https:\/\/(www\.)?(jobicy|himalayas|remoteok|remotive)\.(com|app)\//i.test(r.source_url)));

  // Same UTC day: no more jobs.
  const again = await importDailyJobs({ now: new Date('2026-12-24T22:00:00Z'), fetchImpl: fakeFetch(pools) });
  assert.equal(again.imported, 0);
  assert.equal(again.today, 5);

  // Next day: 5 new jobs, already imported ones are skipped.
  const day2 = new Date('2026-12-25T09:00:00Z');
  const next = await importDailyJobs({ now: day2, fetchImpl: fakeFetch(reversed) });
  assert.equal(next.imported, 5);
  assert.equal(next.today, 5);
  const ids = db.prepare("SELECT source_name, source_id FROM jobs WHERE source_name <> ''").all().map((r) => `${r.source_name}:${r.source_id}`);
  assert.equal(new Set(ids).size, 10);

  // Old imported jobs are removed after the retention window; employer posts stay.
  db.prepare("UPDATE jobs SET created_at = '2026-11-01T00:00:00.000Z' WHERE source_id = 'j-100'").run();
  db.prepare(`
    INSERT INTO jobs (employer_id, title, company_name, company_tone, country, city, region, work_mode, job_type, category,
      description, skills, benefits, featured, is_demo, status, created_at)
    VALUES (NULL, 'Employer role kept', 'Keep Co', 'blue', 'India', 'Pune', 'Asia', 'onsite', 'full-time', 'Engineering',
      'This is an employer posted job that must survive cleanup.', '[]', '[]', 0, 0, 'active', '2026-11-01T00:00:00.000Z')
  `).run();
  const day3Pool = {
    jobicy: Array.from({ length: 5 }, (_, i) => rawJobicy(`j-${300 + i}`, { jobTitle: `Support Role j-${300 + i}` })),
    himalayas: Array.from({ length: 5 }, (_, i) => rawHimalayas(`h-${300 + i}`, { title: `Engineer Role h-${300 + i}`, companyName: `Himalaya Co h-${300 + i}` })),
    remoteok: Array.from({ length: 5 }, (_, i) => rawRemoteOk(`r-${300 + i}`, { position: `Python Role r-${300 + i}`, company: `Remote Co r-${300 + i}` })),
    remotive: Array.from({ length: 5 }, (_, i) => rawRemotive(`m-${300 + i}`, { title: `Frontend Role m-${300 + i}`, company_name: `Remotive Co m-${300 + i}` })),
  };
  const day3 = new Date('2026-12-26T09:00:00Z');
  const third = await importDailyJobs({ now: day3, fetchImpl: fakeFetch(day3Pool) });
  assert.equal(third.imported, 5);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE source_id = 'j-100'").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE title = 'Employer role kept'").get().n, 1);
});
