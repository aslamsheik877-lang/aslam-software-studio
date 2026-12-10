# Prisma Migrations

Prisma migration directories and `migration_lock.toml` are committed with the schema changes that created them.

Do not edit a migration after it has been applied to a persistent database. This repository's current pre-release migration history is being validated on disposable PostgreSQL in CI; the DemoWorkspace foreign-key ordering correction is isolated in the dedicated database-repair branch.

CI must apply the committed migration history with `prisma migrate deploy`, verify migration status, and compare the resulting database schema with `schema.prisma`. Do not generate or commit migrations automatically from CI.
