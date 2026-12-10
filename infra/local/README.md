# Local Development Infrastructure

This folder documents the local-only infrastructure used during development.

## Services

- PostgreSQL is the authoritative store for application and task records.
- Valkey is used for queue coordination and cache data. It is not the source of truth.
- The shared Valkey client and live connection test are in `packages/valkey/`.

The root `docker-compose.yml` defines both services. Ports are explicitly bound to
`127.0.0.1` so they are not exposed on public network interfaces by this configuration.
Valkey uses append-only persistence and the `noeviction` policy so queue keys are not
silently evicted under memory pressure.

## Start locally

1. Install a supported Docker Engine/Desktop environment with Docker Compose.
2. Copy the root `.env.example` to `.env`.
3. Set a strong, unique local `POSTGRES_PASSWORD` in `.env`.
4. Run `docker compose config` to validate the Compose configuration.
5. Run `docker compose up -d` to start the services.
6. Run `docker compose ps` and confirm both health checks report healthy.
7. Run `npm run test --workspace @aslam-studio/valkey` to test the live Valkey connection.

## Stop locally

Run `docker compose down`. To preserve local development data, do not add
`--volumes`. Removing volumes permanently deletes the local database and queue data.

## Security boundaries

- These services are for local development only.
- Do not use real customer, employee, client, or SASCO data.
- Never commit `.env`, passwords, tokens, or connection strings containing secrets.
- Do not expose database or Valkey ports publicly.
- Production hosting, backups, access control, TLS, monitoring and secret management
  require a separate reviewed deployment design and explicit CEO approval.

## Verification status

The Valkey foundation workflow runs type-checking, build and a live integration test
against a disposable Valkey service on GitHub Actions. A committed configuration alone
does not start containers on a developer's phone or machine. Local runtime status must
be checked separately on a machine with Docker available.
