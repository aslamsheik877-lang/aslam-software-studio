# Render deployment settings

Status: prepared and tested locally. Nothing is deployed. No paid plan is active.

## What changed for Render

- `render.yaml` — Blueprint: API web service, web service, Postgres, Key Value.
- `package.json` — build scripts in dependency order (`build:packages`, `build:api`, `build:worker`, `build:web`).
- `apps/api/src/first-admin.ts` — first CEO account from env, no shell needed.
- `apps/api/src/scheduler.ts` — one pass over both outboxes, with an advisory lock.
- `apps/api/src/routes/internal.ts` — `POST /internal/scheduler/run`, token protected.
- `apps/web/src/app/api-backend/[...path]/route.ts` — same-origin proxy to the API.
- `apps/web/src/app/enquiry/page.tsx` — public enquiry form with Turnstile.
- `.github/workflows/render-scheduler.yml` — free cron that calls the scheduler.
- `packages/notifications/src/senders.ts`, `prisma-store.ts` — moved out of the worker so the API can use them.

## 1. API web service

| Setting | Value |
| --- | --- |
| Type | Web Service |
| Runtime | Node |
| Region | Oregon |
| Plan | Free (0.1 CPU, 512 MB) |
| Root directory | `.` |
| Build command | `npm ci --no-audit --no-fund && npm run build:api && npm run db:migrate:deploy` |
| Start command | `node apps/api/dist/src/server.js` |
| Health check | `/health` |

Environment variables:

| Name | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | from database `aslam-studio-postgres`, `connectionString` |
| `BOOTSTRAP_ADMIN_EMAIL` | your CEO email (remove after first boot) |
| `BOOTSTRAP_ADMIN_PASSWORD` | 12+ characters (remove after first boot) |
| `BOOTSTRAP_ADMIN_NAME` | your name (remove after first boot) |
| `SCHEDULER_TOKEN` | random, 32+ characters |
| `TURNSTILE_SECRET_KEY` | secret |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | secret |
| `WHATSAPP_APP_SECRET` | secret |
| `RESEND_API_KEY` | secret |
| `RESEND_FROM_EMAIL` | verified sender |
| `RESEND_MAX_PER_MINUTE` | `10` |
| `WHATSAPP_ACCESS_TOKEN` | secret |
| `WHATSAPP_PHONE_NUMBER_ID` | secret |

`PORT` is set by Render. The code reads it and binds `0.0.0.0`.

### First CEO account (no shell)

On startup the API checks `BOOTSTRAP_ADMIN_*`. If all three exist and the users
table is empty, it creates the CEO account and writes an audit event. It logs the
email only. It never overwrites an account and does nothing when a user exists.
Remove the three variables after you sign in once.

### Migrations

Free Render services have no pre-deploy command. Render's own guides say to run
migrations in the build command on the free plan, so `db:migrate:deploy` runs
there. The database must be reachable from the build, which it is in the same
region.

## 2. Background work at $0

Render has no free background worker. The replacement is a free GitHub Actions
cron that calls a token-protected endpoint on the API:

1. GitHub Actions (`.github/workflows/render-scheduler.yml`) sends
   `POST /internal/scheduler/run` every 30 minutes.
2. The API takes a PostgreSQL advisory lock, so two runs never overlap.
3. It sends pending email and WhatsApp events through the outbox.
4. It runs pending studio tasks inline and marks the outbox events published.

No Redis and no worker process are needed for this path. A crash releases the
lock automatically, and the retry logic stays in the outbox rows.

Required repository secrets (GitHub -> Settings -> Secrets and variables -> Actions):

- `SCHEDULER_URL` = `https://<api-host>/internal/scheduler/run`
- `SCHEDULER_TOKEN` = the same value as in the API service

The workflow does nothing until both secrets exist. The repository is public, so
GitHub Actions minutes are free. The cron can start a few minutes late.

Free hour budget: Render gives 750 free instance hours per workspace each month.
A free web service spins down after 15 minutes without traffic. A 30-minute cron
keeps the API awake for about half the month, so the web service still has hours.

The paid worker in `apps/worker` still exists for production later. It needs
Redis and a paid instance (`0.5c-512mb`, about $7/month). Do not create it now.

## 3. Web frontend

| Setting | Value |
| --- | --- |
| Type | Web Service |
| Runtime | Node |
| Region | Oregon |
| Plan | Free |
| Root directory | `.` |
| Build command | `npm ci --no-audit --no-fund && npm run build:web` |
| Start command | `npm run start --workspace @aslam-studio/web` |
| Health check | `/` |

Environment variables:

| Name | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `NEXT_PUBLIC_API_BASE` | `/api-backend` |
| `API_INTERNAL_BASE` | from service `aslam-studio-api`, `RENDER_EXTERNAL_URL` |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | the free Turnstile site key (optional) |

The browser calls `/api-backend/...` on the web host. The route handler forwards
the request to `API_INTERNAL_BASE` at request time. This keeps the session cookie
(`SameSite=Strict`) on one host, so no CORS rule is needed.

## 4. Turnstile

`/enquiry` has the public form. It sends `turnstileToken` with the enquiry.
When `NEXT_PUBLIC_TURNSTILE_SITE_KEY` is set, the widget is shown and the submit
button waits for a token. When `TURNSTILE_SECRET_KEY` is set on the API, the API
verifies the token and fails closed. Both values must come from the same
Cloudflare Turnstile widget. Add the web host name to the widget's allowed
hostnames, and set `TURNSTILE_EXPECTED_HOSTNAME` if you want the extra check.

## 5. Database and Redis

### Postgres

| Setting | Value |
| --- | --- |
| Name | `aslam-studio-postgres` |
| Plan | Free |
| Version | `18` |
| Database / user | `aslam_studio` / `aslam_studio` |
| Region | Oregon |

Free limits: 1 GB, no backups, one free database per workspace, and the database
**expires 30 days after creation**. Treat it as a preview. Customer data must not
depend on it. For real customer data, use a paid database with backups, or export
nightly (`db:health` does not back up).

### Key Value (Redis)

| Setting | Value |
| --- | --- |
| Name | `aslam-studio-valkey` |
| Plan | Free (25 MB, 50 connections) |
| Region | Oregon |
| IP allow list | empty (private only) |
| Maxmemory policy | `noeviction` |
| Persistence | off |

The $0 scheduler does not use Redis. Keep this block only if you plan to run the
paid worker. Free Key Value loses its data on restart.

## Verified locally

- All 10 Prisma migrations apply to a clean PostgreSQL 19 database.
- `db:health` passes: schema, migrations and indexes.
- API test suite: 45 pass.
- notifications, agents, provider-openrouter, valkey, queue, task-workflow, mcp
  and web suites: all pass.
- End to end on a clean database: startup bootstrap created the CEO, login
  returned a session cookie, `/auth/me` showed the CEO role.
- Restart with the same bootstrap variables created no second account.
- Scheduler: 401 without a token, 200 with a token.
- Inline task path: task `READY` -> scheduler -> `SUCCEEDED`.
- Enquiry without provider keys: 201, two pending outbox events, scheduler
  reports 0 sent and does not fail.
- Web build lists `/enquiry` and `/api-backend/[...path]`.
- Login through the web proxy returned 200, and `/auth/me` through the proxy
  returned the CEO user.
- `render.yaml` parses as YAML.

Not verified: a real Render deploy, a real Turnstile token, real Resend or
WhatsApp sends, and the GitHub cron schedule.
