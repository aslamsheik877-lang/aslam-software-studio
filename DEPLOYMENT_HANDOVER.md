# Deployment handover — ASLAM SOFTWARE STUDIO

Audit date: 2026-12-14 (UTC).
Audit type: read-only external audit of the live services, plus local test suites.
No secret was read, printed or stored. No production setting was changed. No
customer message was sent. No merge to `main` was made.

## 1. Deployment details

| Item | Value |
| --- | --- |
| Repository | `aslamsheik877-lang/aslam-software-studio` |
| Deployed branch | `feat/keys-and-channels` |
| Deployed commit | `a81072b` — `feat(deploy): prepare Render Free deployment with a zero-cost scheduler` |
| Remote head of that branch | `a81072b` (same commit — verified with `git ls-remote`) |
| Default branch | `main` at `052228d` (`leads: daily update`, one CSV line) |
| Host | Render, free plan |
| Blueprint | `render.yaml` in the repository root |
| Region declared in the Blueprint | Oregon |
| Services declared | `aslam-studio-api` (web), `aslam-studio-web` (web), `aslam-studio-postgres` (Postgres 18), `aslam-studio-valkey` (free Key Value, unused by the free scheduler) |
| Deploy trigger | `autoDeployTrigger: commit` on both web services |

The live service names resolve to the Blueprint names. This is evidence that the
live services were created from this repository and Blueprint.

## 2. Live URLs

| Purpose | URL |
| --- | --- |
| Website and dashboard | https://aslam-studio-web.onrender.com |
| Public enquiry form | https://aslam-studio-web.onrender.com/enquiry |
| Same-origin API proxy used by the browser | https://aslam-studio-web.onrender.com/api-backend/... |
| API service | https://aslam-studio-api.onrender.com |
| API health check | https://aslam-studio-api.onrender.com/health |
| Scheduler trigger (token required) | https://aslam-studio-api.onrender.com/internal/scheduler/run |
| WhatsApp webhook | https://aslam-studio-api.onrender.com/public/whatsapp/webhook |

## 3. Infrastructure status

| Component | Status | Evidence |
| --- | --- | --- |
| Web frontend (Next.js) | UP | `GET /` returned 200 with title `ASLAM SOFTWARE STUDIO — Dashboard`; `GET /enquiry` returned 200 |
| API service | UP | `GET /health` returned 200 `{"status":"ok","service":"aslam-api","requestId":"..."}` |
| PostgreSQL connectivity | UP | `/health` runs `SELECT 1` before it answers; a 200 means the query succeeded. Login also reads the `users` table and returned 401, not 500 |
| API through the web proxy | UP | `GET /api-backend/health` returned 200 with the same JSON body |
| HTTPS redirect | UP | `http://aslam-studio-web.onrender.com/` returned 301 to the HTTPS URL |
| Scheduler token | CONFIGURED | `POST /internal/scheduler/run` with no token or a wrong token returned 401. An unset or short token returns 503, so the token is set and at least 32 characters |
| GitHub Actions scheduler cron | **NOT ACTIVE** | The workflow file exists only on `feat/keys-and-channels`. `git ls-tree origin/main .github/workflows/` shows no `render-scheduler.yml`. GitHub runs schedules only from the default branch |
| Background worker | NOT DEPLOYED (by design) | Free plan path uses the scheduler endpoint, not `apps/worker` |
| Redis / Key Value | UNKNOWN / NOT USED | No public endpoint exists, so its state cannot be checked from outside. The free scheduler path does not use it |
| Free PostgreSQL expiry | **RISK** | Render free databases expire 30 days after creation and have no backups. Creation date needs the Render dashboard |

Free services spin down after 15 minutes without traffic. The first request after
idle is slow (cold start). That is expected, not a fault.

## 4. Test results

All checks below were run on 2026-12-14. Status codes are the real responses.

### 4.1 Live checks

| # | Check | Command effect | Result | Verdict |
| --- | --- | --- | --- | --- |
| 1 | Web home page | `GET /` | 200, correct title | PASS |
| 2 | Enquiry page | `GET /enquiry` | 200, heading “Send a project enquiry” | PASS |
| 3 | API health + DB query | `GET /health` | 200 `{"status":"ok"}` | PASS |
| 4 | API health through web proxy | `GET /api-backend/health` | 200, same body | PASS |
| 5 | Anonymous session | `GET /auth/me` | 401 `Authentication required.` | PASS |
| 6 | Login validation | `POST /auth/login` with `{}` | 400 | PASS |
| 7 | Login with unknown user (live DB read) | `POST /auth/login` with a fake email | 401 `Invalid email or password.` | PASS |
| 8 | Login through the web proxy | `POST /api-backend/auth/login` | 401, same message | PASS |
| 9 | Login error shown in the browser UI | Filled the form at `/` and submitted | UI showed “Invalid email or password.” | PASS |
| 10 | Scheduler without a token | `POST /internal/scheduler/run` | 401 `Scheduler token is invalid.` | PASS |
| 11 | Scheduler with a wrong token | Same, `Bearer wrong-…` | 401 | PASS |
| 12 | Scheduler wrong method | `GET /internal/scheduler/run` | 401 (auth gate) | PASS (as designed) |
| 13 | Turnstile server secret configured | `POST /public/customer-enquiries` with a valid body shape, an invalid email and no Turnstile token | 400 `Verification failed` before validation | PASS — the secret is set and the API fails closed |
| 14 | Enquiry validation still reachable | Same route, no side effects | Rejected before any database write | PASS (no data written) |
| 15 | WhatsApp webhook configured | `GET` and `POST /public/whatsapp/webhook` | 503 `WhatsApp webhook is not configured.` | **FAIL** — not configured |
| 16 | Turnstile site key in the web build | Fetched all `/enquiry` JS chunks | Site key (public, `0x4AAAAAAG…`) found in one chunk; widget container `data-testid="turnstile-widget"` rendered | PASS (configuration present) |
| 17 | Turnstile token in a real browser | Opened `/enquiry` in a cloud browser | The Turnstile script loaded and `window.turnstile` existed, but the widget showed “Unable to connect to website” and issued no token; “Send enquiry” stayed disabled | **UNVERIFIED** — see 5.4 |

No enquiry row, outbox event, email or WhatsApp message was created by this audit.

### 4.2 Local automated checks

Run in this workspace against a local PostgreSQL 19 and Redis 7.

| Suite | Result |
| --- | --- |
| `npm run typecheck` (all workspaces) | PASS, exit 0 |
| API (`@aslam-studio/api`) | **45 / 45 pass**, exit 0 |
| notifications | 7 / 7 pass |
| agents | 22 / 22 pass |
| provider-openrouter | 6 / 6 pass |
| valkey | 1 / 1 pass |
| queue | 2 / 2 pass |
| task-workflow | 8 / 8 pass |
| mcp | 26 / 26 pass |
| web | 4 / 4 pass |
| **Total** | **121 tests, 0 failures** |
| `db:health` | `DATABASE HEALTH: OK` (tables, indexes, migrations) |
| `db:migrate:status` | 11 migrations found; `Database schema is up to date!` |
| `@aslam-studio/database`, `@aslam-studio/worker` | No `test` script — nothing to run. The database is checked with `db:health` |

Note: `docs/RENDER-DEPLOYMENT.md` says “10 migrations”; the repository now has
11. The handover number is correct.

### 4.3 Not testable from this machine

- Admin login with the real CEO account (no credentials, and none were requested
  in chat).
- A successful scheduler pass (needs `SCHEDULER_TOKEN`, which is a secret).
- Queued task processing on the live service (needs a session or the scheduler token).
- A real Resend email or WhatsApp message (would send a real message, which is out of scope).
- Render dashboard facts: plan, database creation date, environment variable
  list, deploy logs, cron runs.

## 5. Working features

These are backed by the evidence in section 4.

1. Public website loads over HTTPS, and HTTP redirects to HTTPS.
2. Login page renders and accepts input; the sign-in button stays disabled until
   both fields have text.
3. The browser reaches the API only through the same-origin `/api-backend` proxy.
   Login and session checks work through it (section 4.1, rows 8, 9).
4. API health check passes and proves database connectivity.
5. Login rejects bad credentials with the correct 401 message and no session cookie.
6. Scheduler endpoint is deployed and refuses every request without the correct token.
7. Turnstile server-side verification is active on the API and fails closed.
8. The Turnstile site key is part of the deployed web build, and the widget loads.
9. The public enquiry form has all fields, a honeypot field, and a submit guard.
10. The enquiry route validates input and writes enquiry, audit and outbox rows in
    one transaction (proven by the API test suite).
11. WhatsApp webhook signature verification and message extraction are implemented
    and unit-tested (they are not configured live).
12. All 121 automated tests and the full typecheck pass.
13. Database schema is fully migrated (11 migrations).

## 6. Incomplete features and blockers

### Blocker 1 — Scheduled work never runs (HIGH)

The scheduler cron workflow is committed only on `feat/keys-and-channels`.
GitHub runs scheduled workflows from the default branch only, so nothing calls
`/internal/scheduler/run` on a schedule. Result: email and WhatsApp outbox events
stay `PENDING` and queued studio tasks stay `READY`. The API endpoint itself is
live and protected.

Fix: merge the branch to `main` (or copy the workflow to `main`), then set the
repository secrets `SCHEDULER_URL` and `SCHEDULER_TOKEN` and run the workflow once
with `workflow_dispatch`.

### Blocker 2 — WhatsApp intake is off (HIGH for that channel)

`GET` and `POST /public/whatsapp/webhook` return 503. `WHATSAPP_WEBHOOK_VERIFY_TOKEN`
and, for POST, `WHATSAPP_APP_SECRET` are not set on the API service. Also
unverified: `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID` for outbound
messages. No WhatsApp message can arrive or leave until these are set and the Meta
webhook is subscribed to the live URL.

### Blocker 3 — Admin login not proven (HIGH)

The code path works (section 4.1 rows 6–9), but no real CEO login was performed.
Two things are unproven: that the first admin account was created, and that the
password is correct. A wrong password and a missing account give the same 401.
Owner action is needed. If no account exists, set `BOOTSTRAP_ADMIN_*` (the users
table must be empty), restart the API, then remove the three variables.

### Blocker 4 — Turnstile token not obtained (MEDIUM)

In this audit browser the widget showed “Unable to connect to website” and gave no
token, so the form could not be submitted and the end-to-end Turnstile flow is
unverified. A cloud browser is often rejected by Turnstile. This may be a browser
detection issue, or the widget hostnames may not include the live host. Open
`/enquiry` in a normal browser to confirm. If it still fails, add
`aslam-studio-web.onrender.com` to the Turnstile widget hostnames in Cloudflare,
and confirm the site key and `TURNSTILE_SECRET_KEY` belong to the same widget.

### Blocker 5 — Resend email not proven (MEDIUM)

No public endpoint shows whether `RESEND_API_KEY` and `RESEND_FROM_EMAIL` are set.
No test email was sent. Until the cron works (Blocker 1) and a sender is verified
in Resend, no acknowledgement email can be delivered.

### Blocker 6 — Data safety on the free database (HIGH for real customers)

The free Render PostgreSQL database has no backups and expires 30 days after
creation. Real customer enquiries must not depend on it. See section 8.

### Blocker 7 — Branch is not merged, and `main` has diverged

`feat/keys-and-channels` is 16 commits ahead of `main`; `main` has one commit
(`052228d`, a `leads.csv` line) that is not on the branch. A merge will need a
merge commit or a rebase. No merge was made, as instructed.

### Minor items

- The API session cookie is set without the `Secure` attribute (section 7).
- No `Strict-Transport-Security`, `Content-Security-Policy` or `X-Frame-Options`
  header was observed on the web host.
- `HEAD /health` returns 401 because the health handler matches `GET` only. Render
  health checks use `GET`, so this is cosmetic.
- Unknown routes on the API return 401, not 404, because authentication runs first.
  This is the existing design.
- `demo-dashboard.png` and `packages/mcp-server/` are untracked local files and are
  not part of the deployment.
- Workers have no automated tests, so the paid worker path is unproven.

## 7. Remaining user actions

Only these need the owner's account access.

1. **Render dashboard** — confirm the current plan, the database creation date, and
   the environment variable list for both services. Record the date the free
   database expires.
2. **First login** — open https://aslam-studio-web.onrender.com and sign in with the
   CEO email and password. If it fails, set or reset `BOOTSTRAP_ADMIN_*` as in
   Blocker 3, restart the API, sign in, then delete the three variables.
3. **GitHub** — merge `feat/keys-and-channels` into `main` (resolve the one `main`
   commit), then add repository secrets `SCHEDULER_URL` and `SCHEDULER_TOKEN` and
   run the “Render scheduler tick” workflow once by hand.
4. **Cloudflare Turnstile** — open `/enquiry` in a normal browser. If the widget
   fails, add the web hostname to the widget and check that the site key and secret
   are from the same widget.
5. **Resend** — verify the sending domain, set `RESEND_FROM_EMAIL`, and send one test
   email to your own address after the cron works.
6. **Meta / WhatsApp** — set `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`,
   `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID`, then subscribe the live
   webhook URL and complete Meta's verification challenge.
7. **Backups** — take one manual export now (section 8), and decide the paid database
   plan before real customer data arrives.

## 8. Security checklist

| Item | Status | Evidence |
| --- | --- | --- |
| HTTPS | PASS | HTTP returns 301 to HTTPS on the web host; the API answers on HTTPS |
| Secrets in the repository | PASS | `git grep` for API-key patterns found none; only `.env.example` files are tracked; the local `.env` is untracked |
| Secrets in the client bundle | PASS | Only the public Turnstile site key is present, which is by design |
| Login requires email + password | PASS | 400 on `{}`; 401 on unknown user |
| Session cookie `HttpOnly` | PASS | `Set-Cookie` includes `HttpOnly` and `SameSite=Strict` |
| Session cookie `Secure` | **FAIL** | `Set-Cookie` has no `Secure` attribute. Add it when the cookie code is next changed; HTTPS-only hosts still need it |
| Session cookie `SameSite=Strict` | PASS | Same value observed |
| Cross-origin API access | PASS | The browser uses the same-origin `/api-backend` proxy; no CORS allow-all header was observed |
| API security headers | PARTIAL | `x-content-type-options: nosniff`, `referrer-policy: no-referrer`, `cache-control: no-store` present |
| Web security headers | **GAP** | No HSTS, CSP or frame protection observed |
| Scheduler endpoint protection | PASS | 32-character token minimum, constant-time compare, 401 without a valid token |
| Scheduler overlap protection | PASS (code + tests) | PostgreSQL advisory lock; 409 when a run is active |
| Turnstile fails closed | PASS | 400 `Verification failed` when the token is missing |
| Enquiry honeypot | PASS (code) | Bot submissions get a generic 202 and are not stored |
| Rate limits | PASS (code) | Login and public enquiry rate limiters exist in `apps/api/src/http.ts` |
| WhatsApp HMAC check | PASS (code + tests) | Wrong or missing signature returns 401 when configured |
| Audit trail | PASS | Login, enquiry and status changes write `audit_events` |
| Least privilege | PASS (code) | Route permissions are enforced with `requirePermission`; 403 tests pass |
| No plaintext passwords | PASS | Salted scrypt hashes; only SHA-256 session digests are stored |
| Bootstrap variables removed after first login | **ACTION NEEDED** | Cannot be checked from outside |
| Free database expiry | **RISK** | 30 days, no backups |

## 9. Backup and recovery

Current state: **no backups**. Free Render PostgreSQL has no backup service and
expires. This section is the minimum safe procedure; it has not been tested because
this machine has no database credentials.

### 9.1 Manual export (run this now)

Get the **external** connection string from Render → `aslam-studio-postgres` →
Connect. Keep it out of shell history if possible.

```bash
# Run on a trusted machine with pg_dump 18 and network access.
export PGURL='postgresql://USER:PASSWORD@HOST:PORT/aslam_studio?sslmode=require'
pg_dump --no-owner --no-acl --format=custom --file="aslam-$(date -u +%Y%m%dT%H%MZ).dump" "$PGURL"
```

Store the file encrypted, off the Render account, with at least two copies in
different places. Verify the dump:

```bash
pg_restore --list aslam-YYYYMMDDTHHMMZ.dump | head
```

Schedule this export nightly (cron or GitHub Actions with the connection string in
a secret). Keep 14 daily and 8 weekly copies.

### 9.2 Restore

```bash
# Empty target database only. Never restore over live data.
export TARGET='postgresql://USER:PASSWORD@HOST:PORT/RESTORE_DB?sslmode=require'
pg_restore --no-owner --no-acl --clean --if-exists --dbname="$TARGET" aslam-YYYYMMDDTHHMMZ.dump
DATABASE_URL="$TARGET" npm run db:health
```

Then sign in with the CEO account, check `/dashboard/overview`, the latest
`customer_enquiries`, `tasks`, `approvals` and `audit_events` rows, and confirm row
counts against the source. Record the recovery time.

### 9.3 Targets and rules

- RPO (maximum data loss): 24 hours with nightly exports.
- RTO (maximum restore time): 4 hours until a restore test measures it.
- Do not call a backup valid until one restore into a separate database passes.
- Move to a paid Render PostgreSQL plan, or an external managed Postgres with
  backups and point-in-time recovery, before real customer data is stored.
- Free Key Value has no persistence. It holds no data that needs backup.

## 10. Exact next development milestone

**Milestone: verified live customer intake on a backed-up database.**

Definition of done, in this order:

1. Merge `feat/keys-and-channels` into `main` (merge commit; keep the `main` CSV line).
2. Set GitHub secrets `SCHEDULER_URL` and `SCHEDULER_TOKEN`; run the cron workflow
   once by hand and record a 200 with a non-zero or zero-count result.
3. Prove one CEO login on the live site, and one `/auth/me` response with the CEO role.
4. Submit one test enquiry from a normal browser with Turnstile, then confirm one
   `customer_enquiries` row, two outbox events, and one scheduler pass that publishes
   them.
5. Configure WhatsApp webhook variables and pass Meta's verification challenge.
6. Take one manual `pg_dump` export and restore it into a separate database.
7. Upgrade the database to a plan with backups, or connect an external managed
   Postgres, before the free database reaches day 30.

After that milestone, the next feature milestone is the paid worker
(`apps/worker`) on a paid instance, to replace the inline scheduler with a queue
that survives longer tasks.
