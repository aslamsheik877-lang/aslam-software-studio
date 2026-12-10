# Prisma Migrations

Migration directories and `migration_lock.toml` belong in this folder and must be committed with the schema change that created them.

Generate migrations locally with Prisma ORM 7 against a disposable development database, review the generated SQL, then validate the committed migration history by applying it to a clean PostgreSQL database. CI deploys only committed migrations and verifies migration status and schema parity; it does not generate, commit, or push migrations.

Do not hand-write or edit an applied migration. If a committed migration needs correction after it may have been applied, add a new forward migration instead of rewriting history.
