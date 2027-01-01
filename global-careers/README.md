# AtlasHire — Work without borders.

AtlasHire is a standalone global hiring web app for job seekers, employers and recruiters. It lives in its own folder and shares no code with the older platform in this repo.

- Zero dependencies: Node 24 built-in `http`, `node:sqlite` and a vanilla ES-module single-page app.
- 8 languages (English, Arabic, Hindi, Urdu, Spanish, French, Chinese, Japanese) with RTL for Arabic and Urdu.
- Real listings: 5 real remote jobs are imported automatically each day from the free public job feeds of Jobicy, Himalayas, Remote OK and Remotive (the source board is shown and the Apply button opens the original listing on that board). Employers and recruiters can also post jobs in the app. Sample listings are no longer used in production.
- 36 categories and 26 countries plus "Global" regions. Job descriptions stay in English when the UI language changes.
- Installable PWA with offline shell cache.

## Run locally

```bash
cd global-careers
npm start          # http://localhost:3000
npm run dev        # auto-restart on changes
npm test           # API smoke tests (in-memory database)
npm run check      # syntax checks
```

Node 24.11+ is required. There is nothing to install (`npm install` is not needed).

## Environment variables

Copy `.env.example` to `.env` if you want to change defaults. `npm start` loads `.env` when present.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `HOST` | `0.0.0.0` | Bind address |
| `DATABASE_PATH` | `data/atlashire.db` | SQLite file. Use a persistent disk in production. |
| `OWNER_EMAIL` | empty | Email of the account allowed to open the `/admin` tab (admin panel) and approve upgrades |
| `OWNER_WHATSAPP` | `919880991294` | Admin WhatsApp number (digits only, with country code). Used for the corner chat handoff and admin contact links |
| `GEMINI_API_KEY` / `GROQ_API_KEY` | empty | Optional free AI keys. The helper chat already answers common questions without them; AI is used only for other questions |
| `COOKIE_SECURE` | auto | Set `1` to force `Secure` session cookies behind HTTPS |

## Accounts and plans

- Roles: **job seeker**, **employer**, **recruiter**. Employers and recruiters post jobs, see applicants and search talent. Seekers apply, save jobs and track applications.
- Every new account gets a 30-day **Launch Pass** with unlimited results, applications, jobs and talent profiles. No card.
- After the pass: **Explorer (free)** gives 8 job results, 5 applications per 30 days, 1 active job and 3 talent profiles. Visitors see 6 jobs.
- **Premium**: Seeker $9/month or $79/year; Hiring Pro $39/month or $299/year.
- Payment gateway is not connected. A signed-in user sends an "Upgrade request"; the account whose email matches `OWNER_EMAIL` opens the Admin tab and approves or declines it. Approved paid time is added after any remaining free days.
- The Admin tab has three sections: upgrade requests, support messages and all users. Signed-in users can send a support message from "Need help?" (profile page or footer). The admin can write a reply on an open message, and the user sees that reply in the same "Need help?" window.
- Every account collects a **WhatsApp number** at sign-up (with country code) and can edit it in Profile. Admin messages and the user list show WhatsApp and email buttons so the admin can reply in one tap.
- **Corner help chat**: a chat button sits in the corner on every page. It replies at once to common questions (how it works, plans, free trial, job seeker, employer, privacy) in the app language. For complaints, account or payment problems, or any question it cannot answer, it hands the chat to the admin's WhatsApp and saves a support ticket for signed-in users.

## Security notes

- Passwords use scrypt; session tokens are random and stored hashed in SQLite.
- Session cookie is HttpOnly + SameSite=Lax, with a Bearer token fallback for embedded previews.
- Contract-sensitive data (iqama, passport, IBAN, salary, employer contacts) is never requested or stored. Do not paste such data into applications or profiles.
- The talent directory never returns emails. Employers only see an applicant's email after that person applies to their job.

## Deploy notes

- `Dockerfile` runs the app on port 3000. Mount a persistent volume at `/app/data` so the SQLite database survives restarts.
- Set `OWNER_EMAIL` and, behind HTTPS, `COOKIE_SECURE=1`.
- Jobs come from two places: employer posts and imports from Jobicy, Himalayas, Remote OK, Remotive and Jooble (`source_name`, `source_id`, `source_url`). The importer runs inside the server every 3 hours, adds at most 5 jobs per UTC day (spread across the boards, deduplicated), and removes imported jobs older than 21 days. Each feed is fetched at most once per UTC day. Users cannot apply in-app to imported jobs; the app blocks that and opens the original listing on the source board instead. Set `JOBS_IMPORT_DISABLED=1` to turn the importer off.
- Saudi / Gulf local jobs (Jooble): set `JOOBLE_API_KEY` (free Jooble REST API key from sa.jooble.org/api/about). The Jooble source turns on only when this key is set. Optional `JOOBLE_LOCATION` (default `Saudi Arabia`) and `JOOBLE_KEYWORDS` (comma list, default 10 common roles) control the daily search. Jooble allows 100 requests per day.
- Daily job alert email: every job seeker with alerts on gets one email per day (after the daily import, from `JOB_ALERTS_HOUR_UTC`, default 06:00 UTC = 09:00 Saudi time / 11:30 IST) with the new jobs from the last 24 hours, matched to their roles/skills/country first. It uses Mailjet: set `MAILJET_API_KEY`, `MAILJET_SECRET_KEY`, `MAILJET_FROM` (verified sender, default `hello@aslam-studio.cc.cd`), `PUBLIC_URL` (site URL for job links), and `JOB_ALERTS_SECRET` (signs the one-click unsubscribe link). Each email has a `List-Unsubscribe` header and a signed unsubscribe link (`/api/job-alerts/unsubscribe`). Job seekers can turn alerts on or off in Profile (`job_alerts` column); employers and recruiters do not get alerts. Set `JOB_ALERTS_DISABLED=1` to turn alerts off.
- Old sample jobs (`is_demo = 1`) are deleted on startup in production. Tests seed samples into an in-memory database only.
