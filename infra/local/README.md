# Local Development Infrastructure

This folder documents the local-only infrastructure used during development.

## Services

- PostgreSQL is the authoritative store for application and task records.
- Valkey is used for queue coordination and cache data. It is not the source of truth.

The root `docker-compose.yml` defines both services. Ports are explicitly bound to
`127.0.0.1` so they are not exposed on public network interfaces by this configuration.

## Start locally

1. Install a supported Docker Engine/Desktop environment with Docker Compose.
2. Copy the root `.env.example` to `.env`.
3. Set a strong, unique local `POSTGRES_PASSWORD` in `.env`.
4. Run `docker compose config` to validate the Compose configuration.
5. Run `docker compose up -d` to start the services.
6. Run `docker compose ps` and confirm both health checks report healthy.

## Stop locally

Run `docker compose down`. To preserve local development data, do not add
`--volumes`. Removing volumes permanently deletes the local database and queue data.

## Security boundaries

- These services are for local development only.
- Do not use real customer, employee, client, or SASCO data.
- Never commit `.env`, passwords, tokens, or connection strings containing secrets.
- Do not expose database or Valkey ports publicly.
- Production hosting, backups, access control, TLS, monitoring, and secret management
  require a separate reviewed deployment design and explicit CEO approval.

## Verification status

Adding this configuration to GitHub does not start containers or prove runtime connectivity.
Runtime checks must be executed in a machine with Docker available and recorded separately.
