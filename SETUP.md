# Setup (new chat or new account)

Run one command:

```bash
npm run setup
```

This installs dependencies, creates `.env` from `.env.example` if missing, builds, and runs tests.

## Secrets (manual, never commit)

Secrets are private. They cannot be stored in Git. Set them in Freebuff: Settings -> Project settings -> Secrets (or in `.env` for local dev). Full list is in `.env.example`.

Minimum for the app to run: `DATABASE_URL`.
For full features also set: `GEMINI_API_KEY`, `HF_TOKEN`, `RESEND_API_KEY`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `FREELANCER_ACCESS_TOKEN`.

## New chat quick start

1. `cloud_git pull` (latest code from GitHub).
2. `npm run setup`.
3. Set the secrets above.
4. `npm run build --workspace @aslam-studio/api` and tests to verify.