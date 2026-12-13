# Deployment (Phase 10), Android (Phase 9), Production (Phase 12)

## Phase 10 — Website deployment (preview first)
- Web (`apps/web`, Next.js) → **Vercel** (preview deploy per branch/PR).
- API + worker → one small VPS (Docker Compose: Postgres, Valkey, api, worker).
- Preview URL first. Production only after separate CEO approval.
- Secrets: host env vars only (Vercel env / VPS `.env` outside repo). Never commit.
- Root `.env.example` + `apps/web/.env.example` hold placeholders only.

## Phase 9 — Android APK
Decision first: **Capacitor wrapper** around the web dashboard (fastest, same UI)
vs native (later, if performance/features need it). Start with Capacitor.
- Reproducible build: locked deps (`npm ci`), pinned Node 24 (`.nvmrc`), same JDK.
- Signing key: generated offline, stored outside GitHub (password manager/hardware),
  never in repo or CI secrets. Separate CEO approval gate before signing/distribution.
- Gate: web dashboard accepted → Capacitor scaffold → signed APK only after approval.

## Phase 12 — Production hosting (last step)
Cost estimate (monthly, starting small — confirm before buying):
| Item | Starter | Note |
|---|---|---|
| VPS (API+worker+DB+Valkey) | $10–25 | 2 vCPU / 4 GB class |
| Vercel (web) | $0–20 | Hobby/Pro for preview+prod |
| Postgres backups (off-site) | $5–15 | Encrypted, separate location |
| OpenRouter model usage | pay-per-use | enforce per-call + monthly budget in adapter |
| Monitoring/error alerts | $0–25 | e.g. healthchecks + log alerts |
Total starter: roughly **$20–80/month** before model usage. Re-price at purchase.

- Backup: automated nightly `pg_dump` + WAL/PITR if host offers it; encrypted off-site copy.
- Restore test: quarterly into isolated env; verify counts, tasks, approvals, audit.
- **RPO (max data loss): 24h** initial target (nightly backup) → tighten to 1h with PITR.
- **RTO (max restore time): 4h** initial target → measure in restore test, then set.
- Monitoring: uptime check on `/health`, DB health script (`db:health`), disk + backup-failure alerts.
- Do not claim backup valid until a restore test passes (see BACKUP-AND-DISASTER-RECOVERY.md).

Order rule: steps 1–7 of the brief complete before production hosting.
