# Shared Database Package

This package owns the PostgreSQL data model, Prisma configuration, migrations and shared database client for ASLAM SOFTWARE STUDIO.

## Boundaries

- PostgreSQL is the durable source of truth.
- API and worker processes must use this shared package; do not create separate Prisma clients in each app.
- The package does not load secrets implicitly. The caller passes DATABASE_URL to createDatabaseClient.
- The Prisma CLI reads the repository-root .env file through prisma7.config.ts.
- Only local development databases may be migrated from developer commands.
- Do not put real customer, SASCO or other confidential data in development fixtures.

## Local development commands

Run these from the repository root after dependencies are installed and a local .env file has been created from .env.example:

- npm run db:validate --workspace @aslam-studio/database
- npm run db:generate --workspace @aslam-studio/database
- npm run db:migrate:dev --workspace @aslam-studio/database
- npm run db:migrate:status --workspace @aslam-studio/database

The migration command requires the local PostgreSQL container to be running. It must never be pointed at a production database.

## Connection lifecycle

Create one client per long-lived API or worker process, reuse it for that process, and call $disconnect during graceful shutdown. Do not create a new client for every request or job.

The connection factory configures a bounded pool and connection timeout. Pool sizing must be revisited before production based on the number of API/worker replicas and PostgreSQL connection limits.

## Schema domains

The initial schema covers users and role permissions, departments and employee profiles, clients and projects, tasks and dependencies, task attempts and status history, approvals, workflow runs, the four approved Quick Control request types, audit events and transactional outbox events.

Authentication credentials, billing records, provider secrets and customer production data are intentionally not part of this first schema pass.
