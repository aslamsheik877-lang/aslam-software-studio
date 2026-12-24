import test, { after } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_PATH = ':memory:';
process.env.OWNER_EMAIL = 'owner@example.test';
process.env.NODE_ENV = 'test';
// Keep chat tests deterministic: no external AI calls.
process.env.GEMINI_API_KEY = '';
process.env.GOOGLE_API_KEY = '';
process.env.GROQ_API_KEY = '';
process.env.OPENROUTER_API_KEY = '';
process.env.OPENAI_API_KEY = '';
process.env.ANTHROPIC_API_KEY = '';

const { createApp } = await import('../server.mjs');
const { db, seedIfEmpty } = await import('../src/db.mjs');
// Tests keep the in-memory sample seed for flow checks; production removes samples.
seedIfEmpty();

const server = createApp();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
});

async function api(path, { method = 'GET', body, token } = {}) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null;
  try { data = await res.json(); } catch { /* not json */ }
  return { status: res.status, data, headers: res.headers };
}

async function register(payload) {
  const body = { whatsapp: '+966501234567', ...payload };
  const res = await api('/api/auth/register', { method: 'POST', body });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data;
}

function expireTrial(email) {
  db.prepare('UPDATE users SET trial_ends_at = ? WHERE email = ?').run(new Date(Date.now() - 5000).toISOString(), email);
}

const accounts = {};

test('catalog, visitor gating and static delivery work', async () => {
  const health = await api('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.ok, true);

  const meta = await api('/api/meta');
  assert.equal(meta.status, 200);
  assert.equal(meta.data.categories.length, 36);
  assert.equal(meta.data.languages.length, 8);
  assert.equal(meta.data.stats.jobs, 72);
  assert.ok(meta.data.stats.countries >= 20);
  assert.equal(meta.data.trialDays, 30);

  const visitorJobs = await api('/api/jobs?sort=featured');
  assert.equal(visitorJobs.status, 200);
  assert.equal(visitorJobs.data.total, 72);
  assert.equal(visitorJobs.data.visible, 6);
  assert.equal(visitorJobs.data.locked, true);
  assert.equal(visitorJobs.data.tier, 'visitor');

  const supervisor = await api('/api/jobs?q=supervisor');
  assert.ok(supervisor.data.total >= 4);
  assert.ok(supervisor.data.jobs.every((j) => `${j.title} ${j.category}`.toLowerCase().includes('supervisor')));

  const remote = await api('/api/jobs?mode=remote&category=' + encodeURIComponent('Design & Creative'));
  assert.ok(remote.data.total >= 1);
  assert.ok(remote.data.jobs.every((j) => j.workMode === 'remote' && j.category === 'Design & Creative'));

  const home = await fetch(base + '/');
  assert.equal(home.status, 200);
  const csp = home.headers.get('content-security-policy') || '';
  assert.ok(csp.includes("default-src 'self'"));
  assert.ok((await home.text()).includes('AtlasHire'));

  const js = await fetch(base + '/app.js');
  assert.equal(js.status, 200);
  assert.ok((js.headers.get('content-type') || '').includes('javascript'));

  const css = await fetch(base + '/styles.css');
  assert.equal(css.status, 200);
  assert.ok((css.headers.get('content-type') || '').includes('text/css'));

  const traversal = await fetch(base + '/..%2fserver.mjs');
  assert.ok([403, 404].includes(traversal.status));
  assert.ok(!(await traversal.text()).includes('createApp'));
});

test('job seeker: free month, gating after trial, applications, saves and profile', async () => {
  accounts.seeker = await register({ name: 'Amina Seeker', email: 'seeker@example.test', password: 'password123', role: 'seeker', country: 'Saudi Arabia', language: 'en' });
  const token = accounts.seeker.token;
  assert.equal(accounts.seeker.user.plan.tier, 'launch');
  assert.equal(accounts.seeker.user.plan.daysLeft, 30);
  assert.equal(accounts.seeker.user.plan.limits.results, null);

  const me = await api('/api/auth/me', { token });
  assert.equal(me.data.user.email, 'seeker@example.test');

  const launchJobs = await api('/api/jobs?sort=match', { token });
  assert.equal(launchJobs.data.visible, 72);
  assert.equal(launchJobs.data.locked, false);
  assert.equal(launchJobs.data.tier, 'launch');
  assert.ok(launchJobs.data.jobs[0].matchScore != null);

  const profile = await api('/api/me', {
    method: 'PATCH', token,
    body: { headline: 'Warehouse supervisor', skills: ['Inventory control', 'Team leadership', 'WMS'], desiredRoles: 'Warehouse Supervisor', desiredSalary: 9000, currency: 'SAR', workPref: 'onsite' },
  });
  assert.equal(profile.status, 200);
  assert.deepEqual(profile.data.user.skills, ['Inventory control', 'Team leadership', 'WMS']);

  const matched = await api('/api/jobs?sort=match&q=warehouse', { token });
  assert.ok(matched.data.jobs[0].matchScore > 30);
  const warehouseJob = matched.data.jobs[0];

  const save = await api(`/api/jobs/${warehouseJob.id}/save`, { method: 'POST', token });
  assert.equal(save.status, 200);
  assert.equal(save.data.saved, true);
  const savedList = await api('/api/me/saved', { token });
  assert.equal(savedList.data.jobs.length, 1);
  const unsave = await api(`/api/jobs/${warehouseJob.id}/save`, { method: 'DELETE', token });
  assert.equal(unsave.data.saved, false);

  expireTrial('seeker@example.test');
  const freeMe = await api('/api/auth/me', { token });
  assert.equal(freeMe.data.user.plan.tier, 'free');
  assert.equal(freeMe.data.user.plan.limits.applications, 5);

  const freeJobs = await api('/api/jobs', { token });
  assert.equal(freeJobs.data.visible, 8);
  assert.equal(freeJobs.data.total, 72);
  assert.equal(freeJobs.data.locked, true);

  const applyIds = [];
  for (let id = 1; id <= 6; id += 1) applyIds.push(id);
  let last;
  for (const id of applyIds) {
    last = await api(`/api/jobs/${id}/apply`, { method: 'POST', token, body: { coverNote: 'I fit this role.' } });
    if (id <= 5) assert.equal(last.status, 201, `apply ${id}: ${JSON.stringify(last.data)}`);
  }
  assert.equal(last.status, 403);
  assert.equal(last.data.error, 'quota_applications');

  const duplicate = await api(`/api/jobs/${applyIds[0]}/apply`, { method: 'POST', token, body: {} });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.data.error, 'already_applied');

  const apps = await api('/api/me/applications', { token });
  assert.equal(apps.data.applications.length, 5);
  assert.ok(apps.data.applications[0].job.title);

  const forbiddenPost = await api('/api/jobs', { method: 'POST', token, body: { title: 'Test role' } });
  assert.equal(forbiddenPost.status, 403);
  assert.equal(forbiddenPost.data.error, 'employer_only');
  const forbiddenTalent = await api('/api/talent', { token });
  assert.equal(forbiddenTalent.status, 403);

  const badLogin = await api('/api/auth/login', { method: 'POST', body: { email: 'seeker@example.test', password: 'wrong-password' } });
  assert.equal(badLogin.status, 401);
  assert.equal(badLogin.data.error, 'invalid_credentials');

  const dupEmail = await api('/api/auth/register', { method: 'POST', body: { name: 'Dup', email: 'SEEKER@example.test', password: 'password123', role: 'seeker', whatsapp: '+966501234567' } });
  assert.equal(dupEmail.status, 409);
  assert.equal(dupEmail.data.error, 'email_taken');

  // WhatsApp number is required on sign-up and can be updated in the profile.
  const noWhatsapp = await api('/api/auth/register', { method: 'POST', body: { name: 'No Phone', email: 'nophone@example.test', password: 'password123', role: 'seeker' } });
  assert.equal(noWhatsapp.status, 400);
  assert.equal(noWhatsapp.data.error, 'invalid_whatsapp');
  const badWhatsapp = await api('/api/auth/register', { method: 'POST', body: { name: 'Bad Phone', email: 'badphone@example.test', password: 'password123', role: 'seeker', whatsapp: '123' } });
  assert.equal(badWhatsapp.status, 400);
  assert.equal(badWhatsapp.data.error, 'invalid_whatsapp');
  assert.equal(accounts.seeker.user.whatsapp, '+966501234567');
  const waUpdate = await api('/api/me', { method: 'PATCH', token, body: { whatsapp: '+971 50 111 2233' } });
  assert.equal(waUpdate.status, 200);
  assert.equal(waUpdate.data.user.whatsapp, '+971501112233');
  const waBadUpdate = await api('/api/me', { method: 'PATCH', token, body: { whatsapp: 'abc' } });
  assert.equal(waBadUpdate.status, 400);
  assert.equal(waBadUpdate.data.error, 'invalid_whatsapp');

  const seeker2 = await register({ name: 'Second Seeker', email: 'seeker2@example.test', password: 'password123', role: 'seeker', country: 'India' });
  accounts.seeker2 = seeker2;
  await api(`/api/jobs/1/save`, { method: 'POST', token: seeker2.token });
  const logout = await api('/api/auth/logout', { method: 'POST', token: seeker2.token });
  assert.equal(logout.status, 200);
  const afterLogout = await api('/api/auth/me', { token: seeker2.token });
  assert.equal(afterLogout.data.user, null);
});

test('employer and recruiter flow, talent privacy, trial limits and owner-approved upgrades', async () => {
  accounts.employer = await register({ name: 'Omar Hiring', email: 'employer@example.test', password: 'password123', role: 'employer', country: 'United Arab Emirates', companyName: 'Desert Bloom Retail' });
  const employer = accounts.employer.token;

  const badJob = await api('/api/jobs', { method: 'POST', token: employer, body: { title: 'x' } });
  assert.equal(badJob.status, 400);

  const jobPayload = {
    title: 'Inventory Control Supervisor', companyName: 'Desert Bloom Retail', country: 'United Arab Emirates', city: 'Dubai',
    workMode: 'onsite', jobType: 'full-time', category: 'Logistics & Supply Chain', salaryMin: 9000, salaryMax: 12000,
    currency: 'AED', salaryPeriod: 'month', description: 'Lead the inventory team across three busy stores and keep stock accurate every day.',
    skills: ['Inventory control', 'Team leadership', 'WMS'], benefits: ['Housing support', 'Annual flight'],
  };
  const created = await api('/api/jobs', { method: 'POST', token: employer, body: jobPayload });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const job = created.data.job;
  assert.equal(job.isSample, false);
  assert.equal(job.applicantCount, 0);
  assert.equal(job.featured, false);

  const newest = await api('/api/jobs?sort=newest');
  assert.equal(newest.data.jobs[0].id, job.id);
  assert.equal(newest.data.jobs[0].isSample, false);

  const newSeeker = await register({ name: 'Priya Candidate', email: 'priya@example.test', password: 'password123', role: 'seeker', country: 'India' });
  accounts.newSeeker = newSeeker;
  const sk = newSeeker.token;
  await api('/api/me', { method: 'PATCH', token: sk, body: { headline: 'Inventory supervisor', skills: ['Inventory control', 'WMS'], desiredRoles: 'Inventory Supervisor', openToWork: true } });
  const apply = await api(`/api/jobs/${job.id}/apply`, { method: 'POST', token: sk, body: { coverNote: 'Five years in retail stock control.' } });
  assert.equal(apply.status, 201);

  const applicants = await api(`/api/jobs/${job.id}/applicants`, { token: employer });
  assert.equal(applicants.status, 200);
  assert.equal(applicants.data.applicants.length, 1);
  assert.equal(applicants.data.applicants[0].candidate.email, 'priya@example.test');
  assert.equal(applicants.data.applicants[0].coverNote, 'Five years in retail stock control.');
  const appId = applicants.data.applicants[0].id;
  const moved = await api(`/api/applications/${appId}`, { method: 'PATCH', token: employer, body: { status: 'interview' } });
  assert.equal(moved.status, 200);
  const myApps = await api('/api/me/applications', { token: sk });
  assert.equal(myApps.data.applications[0].status, 'interview');

  const talent = await api('/api/talent?skill=Inventory', { token: employer });
  assert.equal(talent.status, 200);
  assert.equal(talent.data.candidates[0].email, undefined);
  assert.ok(talent.data.candidates.some((c) => c.id === newSeeker.user.id));

  await api('/api/me', { method: 'PATCH', token: sk, body: { openToWork: false } });
  const hidden = await api('/api/talent?skill=Inventory', { token: employer });
  assert.ok(!hidden.data.candidates.some((c) => c.id === newSeeker.user.id));

  // Launch Pass allows unlimited posts.
  const second = await api('/api/jobs', { method: 'POST', token: employer, body: { ...jobPayload, title: 'Store Manager' } });
  assert.equal(second.status, 201);
  const secondId = second.data.job.id;
  const closedFirst = await api(`/api/jobs/${job.id}`, { method: 'PATCH', token: employer, body: { status: 'closed' } });
  assert.equal(closedFirst.data.job.status, 'closed');
  const publicClosed = await api(`/api/jobs/${job.id}`);
  assert.equal(publicClosed.status, 404);
  const closedApplicants = await api(`/api/jobs/${job.id}/applicants`, { token: employer });
  assert.equal(closedApplicants.status, 200);

  // After the trial, only one active job is allowed on the free plan.
  expireTrial('employer@example.test');
  const freeMe = await api('/api/auth/me', { token: employer });
  assert.equal(freeMe.data.user.plan.tier, 'free');
  const third = await api('/api/jobs', { method: 'POST', token: employer, body: { ...jobPayload, title: 'Area Manager' } });
  assert.equal(third.status, 403);
  assert.equal(third.data.error, 'quota_jobs');
  const reopen = await api(`/api/jobs/${job.id}`, { method: 'PATCH', token: employer, body: { status: 'active' } });
  assert.equal(reopen.status, 403);
  assert.equal(reopen.data.error, 'quota_jobs');
  const closeSecond = await api(`/api/jobs/${secondId}`, { method: 'PATCH', token: employer, body: { status: 'closed' } });
  assert.equal(closeSecond.status, 200);

  // Upgrade request and owner approval.
  const req = await api('/api/billing/upgrade-request', { method: 'POST', token: employer, body: { plan: 'hiring', billing: 'monthly', note: 'Bank transfer ready.' } });
  assert.equal(req.status, 201);
  const reqAgain = await api('/api/billing/upgrade-request', { method: 'POST', token: employer, body: { plan: 'hiring', billing: 'monthly' } });
  assert.equal(reqAgain.status, 200);
  assert.equal(reqAgain.data.alreadyPending, true);
  const wrongPlan = await api('/api/billing/upgrade-request', { method: 'POST', token: sk, body: { plan: 'hiring', billing: 'monthly' } });
  assert.equal(wrongPlan.status, 400);

  accounts.owner = await register({ name: 'Atlas Owner', email: 'owner@example.test', password: 'password123', role: 'employer' });
  assert.equal(accounts.owner.user.isOwner, true);
  const notOwner = await api('/api/admin/upgrade-requests', { token: employer });
  assert.equal(notOwner.status, 403);
  const requests = await api('/api/admin/upgrade-requests', { token: accounts.owner.token });
  assert.equal(requests.status, 200);
  const pending = requests.data.requests.find((r) => r.id === req.data.request.id);
  assert.equal(pending.status, 'pending');
  assert.equal(pending.user.email, 'employer@example.test');
  const approve = await api(`/api/admin/upgrade-requests/${req.data.request.id}`, { method: 'POST', token: accounts.owner.token, body: { action: 'approve' } });
  assert.equal(approve.status, 200);
  assert.ok(Date.parse(approve.data.premiumUntil) > Date.now());
  const paidMe = await api('/api/auth/me', { token: employer });
  assert.equal(paidMe.data.user.plan.tier, 'premium');
  assert.equal(paidMe.data.user.plan.premiumPlan, 'hiring');
  assert.ok(paidMe.data.user.plan.daysLeft >= 28);
  const thirdNow = await api('/api/jobs', { method: 'POST', token: employer, body: { ...jobPayload, title: 'Area Manager' } });
  assert.equal(thirdNow.status, 201);
  const reviewAgain = await api(`/api/admin/upgrade-requests/${req.data.request.id}`, { method: 'POST', token: accounts.owner.token, body: { action: 'decline' } });
  assert.equal(reviewAgain.status, 409);
  const requestPaidAgain = await api('/api/billing/upgrade-request', { method: 'POST', token: employer, body: { plan: 'hiring', billing: 'monthly' } });
  assert.equal(requestPaidAgain.status, 409);
  assert.equal(requestPaidAgain.data.error, 'already_premium');

  // Decline flow for a seeker request.
  expireTrial('priya@example.test');
  const seekerReq = await api('/api/billing/upgrade-request', { method: 'POST', token: sk, body: { plan: 'seeker', billing: 'yearly' } });
  assert.equal(seekerReq.status, 201);
  const decline = await api(`/api/admin/upgrade-requests/${seekerReq.data.request.id}`, { method: 'POST', token: accounts.owner.token, body: { action: 'decline' } });
  assert.equal(decline.status, 200);
  assert.equal(decline.data.request.status, 'declined');
  const afterDecline = await api('/api/auth/me', { token: sk });
  assert.equal(afterDecline.data.user.plan.tier, 'free');

  // Free-plan talent search shows only 3 profiles and hides the rest behind the lock state.
  await register({ name: 'Fourth Seeker', email: 'seeker4@example.test', password: 'password123', role: 'seeker', country: 'Qatar' });
  await api('/api/me', { method: 'PATCH', token: sk, body: { openToWork: true } });
  db.prepare("UPDATE users SET open_to_work = 1 WHERE role = 'seeker'").run();
  accounts.employer2 = await register({ name: 'Free Employer', email: 'employer2@example.test', password: 'password123', role: 'employer', country: 'Qatar' });
  expireTrial('employer2@example.test');
  const freeTalent = await api('/api/talent', { token: accounts.employer2.token });
  assert.equal(freeTalent.status, 200);
  assert.equal(freeTalent.data.tier, 'free');
  assert.ok(freeTalent.data.total >= 4);
  assert.equal(freeTalent.data.candidates.length, 3);
  assert.equal(freeTalent.data.locked, true);
  // Seeker accounts cannot access talent search at all.
  const seekerTalent = await api('/api/talent', { token: sk });
  assert.equal(seekerTalent.status, 403);

  // Support messages: any signed-in user can send one; only the admin can list and resolve them.
  const anonMsg = await api('/api/support/messages', { method: 'POST', body: { message: 'Cannot apply to a job, please help.' } });
  assert.equal(anonMsg.status, 401);
  const shortMsg = await api('/api/support/messages', { method: 'POST', token: sk, body: { message: 'hi' } });
  assert.equal(shortMsg.status, 400);
  const sentMsg = await api('/api/support/messages', { method: 'POST', token: sk, body: { message: 'I cannot apply to a job. Please help.', whatsapp: '+91 98800 12345' } });
  assert.equal(sentMsg.status, 201);
  assert.equal(sentMsg.data.message.status, 'open');
  assert.equal(sentMsg.data.message.whatsapp, '+919880012345');
  const notAdminMsgs = await api('/api/admin/messages', { token: employer });
  assert.equal(notAdminMsgs.status, 403);
  const adminMsgs = await api('/api/admin/messages', { token: accounts.owner.token });
  assert.equal(adminMsgs.status, 200);
  const openMsg = adminMsgs.data.messages.find((m) => m.id === sentMsg.data.message.id);
  assert.equal(openMsg.status, 'open');
  assert.equal(openMsg.user.email, 'priya@example.test');
  assert.equal(openMsg.whatsapp, '+919880012345');
  const notAdminResolve = await api(`/api/admin/messages/${openMsg.id}`, { method: 'POST', token: employer, body: { action: 'resolve' } });
  assert.equal(notAdminResolve.status, 403);
  // Admin reply: stored on the ticket and shown to its owner only.
  const notAdminReply = await api(`/api/admin/messages/${openMsg.id}`, { method: 'POST', token: employer, body: { action: 'reply', reply: 'We are checking this.' } });
  assert.equal(notAdminReply.status, 403);
  const emptyReply = await api(`/api/admin/messages/${openMsg.id}`, { method: 'POST', token: accounts.owner.token, body: { action: 'reply', reply: '' } });
  assert.equal(emptyReply.status, 400);
  const replied = await api(`/api/admin/messages/${openMsg.id}`, { method: 'POST', token: accounts.owner.token, body: { action: 'reply', reply: 'Please try again now.' } });
  assert.equal(replied.status, 200);
  assert.equal(replied.data.message.adminReply, 'Please try again now.');
  assert.equal(replied.data.message.status, 'open');
  const adminMsgsAfterReply = await api('/api/admin/messages', { token: accounts.owner.token });
  assert.equal(adminMsgsAfterReply.data.messages.find((m) => m.id === openMsg.id).adminReply, 'Please try again now.');
  const myMsgs = await api('/api/me/messages', { token: sk });
  assert.equal(myMsgs.status, 200);
  assert.equal(myMsgs.data.messages.find((m) => m.id === openMsg.id).adminReply, 'Please try again now.');
  const otherMsgs = await api('/api/me/messages', { token: employer });
  assert.ok(!otherMsgs.data.messages.some((m) => m.id === openMsg.id));
  const anonMsgs = await api('/api/me/messages');
  assert.equal(anonMsgs.status, 401);
  const resolved = await api(`/api/admin/messages/${openMsg.id}`, { method: 'POST', token: accounts.owner.token, body: { action: 'resolve' } });
  assert.equal(resolved.status, 200);
  assert.equal(resolved.data.message.status, 'resolved');
  const resolvedAgain = await api(`/api/admin/messages/${openMsg.id}`, { method: 'POST', token: accounts.owner.token, body: { action: 'resolve' } });
  assert.equal(resolvedAgain.status, 409);
  const replyAfterResolve = await api(`/api/admin/messages/${openMsg.id}`, { method: 'POST', token: accounts.owner.token, body: { action: 'reply', reply: 'Late reply.' } });
  assert.equal(replyAfterResolve.status, 409);

  // Admin users list: only the admin sees all users with counts.
  const notAdminUsers = await api('/api/admin/users', { token: sk });
  assert.equal(notAdminUsers.status, 403);
  const adminUsers = await api('/api/admin/users', { token: accounts.owner.token });
  assert.equal(adminUsers.status, 200);
  assert.ok(adminUsers.data.users.length >= 4);
  assert.equal(adminUsers.data.counts.total, adminUsers.data.users.length);
  const seekerRow = adminUsers.data.users.find((u) => u.email === 'priya@example.test');
  assert.equal(seekerRow.role, 'seeker');
  assert.ok(seekerRow.applicationCount >= 1);
  const employerRow = adminUsers.data.users.find((u) => u.email === 'employer@example.test');
  assert.equal(employerRow.plan.tier, 'premium');
  assert.ok(employerRow.jobCount >= 2);
  assert.equal(employerRow.whatsapp, '+966501234567');

  // Helper chat: instant FAQ answers, WhatsApp handoff and admin ticket on handoff.
  const chatAnonEmpty = await api('/api/chat', { method: 'POST', body: { message: '' } });
  assert.equal(chatAnonEmpty.status, 400);
  const chatHow = await api('/api/chat', { method: 'POST', body: { message: 'How does AtlasHire work?', lang: 'en' } });
  assert.equal(chatHow.status, 200);
  assert.equal(chatHow.data.intent, 'how');
  assert.equal(chatHow.data.handoff, false);
  assert.ok(chatHow.data.reply.includes('AtlasHire'));

  const chatPriceHi = await api('/api/chat', { method: 'POST', body: { message: 'Premium plan kitna price hai?', lang: 'hi' } });
  assert.equal(chatPriceHi.status, 200);
  assert.equal(chatPriceHi.data.intent, 'pricing');
  assert.ok(chatPriceHi.data.reply.includes('$9'));
  assert.ok(/[\u0900-\u097F]/.test(chatPriceHi.data.reply));

  const chatQuick = await api('/api/chat', { method: 'POST', body: { message: 'Free trial', lang: 'en', intent: 'trial' } });
  assert.equal(chatQuick.data.intent, 'trial');
  assert.ok(chatQuick.data.reply.includes('30'));

  const chatHandoff = await api('/api/chat', { method: 'POST', token: sk, body: { message: 'My account is not working and I want to talk to a human.', lang: 'en' } });
  assert.equal(chatHandoff.status, 200);
  assert.equal(chatHandoff.data.handoff, true);
  assert.equal(chatHandoff.data.ticketSaved, true);
  assert.ok(chatHandoff.data.handoffUrl.startsWith('https://wa.me/'));
  assert.ok(chatHandoff.data.handoffUrl.includes('priya'));
  const adminMsgsAfterChat = await api('/api/admin/messages', { token: accounts.owner.token });
  const chatTicket = adminMsgsAfterChat.data.messages.find((m) => m.body.startsWith('[Chat]'));
  assert.ok(chatTicket, 'chat handoff creates a support message');
  assert.equal(chatTicket.user.email, 'priya@example.test');
  assert.equal(chatTicket.whatsapp, '+919880012345');

  const chatUnknown = await api('/api/chat', { method: 'POST', body: { message: 'What is the weather on Mars?', lang: 'en' } });
  assert.equal(chatUnknown.status, 200);
  assert.equal(chatUnknown.data.handoff, true);
  assert.equal(chatUnknown.data.ticketSaved, false);
});
