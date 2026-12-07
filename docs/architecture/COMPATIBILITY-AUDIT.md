# Compatibility Audit

**Audit date:** 2026-12-07  
**Status:** Preliminary selection approved for prototype evaluation; runtime baseline corrected, dependency installation and integration tests still pending.

## Proposed compatibility baseline

| Component | Proposed baseline | Decision / verification required |
|---|---|---|
| Node.js | 24.11+ (24.x line) | Selected to align with the Prisma ORM 7 supported runtime and current Prisma PostgreSQL quickstart requirements. |
| Prisma ORM | 7.10.1 | Stable 7.x maintenance line selected; Prisma 8 remains a release-candidate line as of this audit. |
| PostgreSQL | 18.7 | Selected local development database; Prisma ORM 7 documents PostgreSQL 18 support. |
| PostgreSQL driver | node-postgres (pg) + Prisma PostgreSQL adapter | Adapter-based connection required by Prisma ORM 7. Pin and test exact driver versions when installing. |
| Next.js | 16.x | Suitable dashboard framework; verify supported Node range and security advisories. |
| TypeScript | Current compatible stable release | Pin exact version with Next.js and runtime packages during prototype. |
| LangGraph.js | Current compatible stable release | Verify checkpoint adapter, persistence and human-interrupt APIs. |
| BullMQ | Current compatible stable release | Redis/Valkey compatibility, retry semantics and worker concurrency must be tested. |
| Redis / Valkey | Redis-compatible supported version | Verify exact BullMQ support and persistence/HA settings before implementation. |
| LiteLLM | Optional later evaluation | Review exact component licenses, deployment model, security and total provider cost. |
| OpenTelemetry | Stable JS SDK/exporters | Verify instrumentation compatibility and avoid collecting sensitive payloads. |
| Grafana | Current supported release | Secure access and retention configuration required. |
| Langfuse | Optional later evaluation | Pin server/SDK versions together; review hosting, data retention and licensing. |
| Docker | Supported stable engine/Compose | Local reproducible environment; production hardening is a separate review. |
| Bull Board | Compatible release | Admin-only queue visibility; never expose publicly without strong access controls. |

## PostgreSQL implementation decision

- Keep the database schema, Prisma configuration, migrations and connection factory in packages/database.
- API and worker applications will consume this shared package rather than defining separate database clients.
- PostgreSQL remains the authoritative store for users, permissions, departments, employee profiles, clients, projects, tasks, approvals, workflow records, audit events and the transactional outbox.
- Store durable business state in PostgreSQL. Valkey will later coordinate BullMQ and transient work; it is not the source of truth.
- Use Prisma ORM 7 with the PostgreSQL driver adapter and checked-in migrations.
- Do not run schema changes against a production database from developer scripts.

## Architecture compatibility findings

- LangGraph and BullMQ solve different problems: LangGraph models stateful AI workflows; BullMQ dispatches and runs asynchronous jobs.
- PostgreSQL stores durable business records and workflow metadata. Redis/Valkey supports queue coordination and temporary cache.
- Queue delivery can be repeated after failures. Application handlers must therefore be idempotent.
- Use an outbox pattern so a database transaction and later queue enqueue cannot silently diverge.
- Provider fallback must respect approved provider allowlists, per-task budgets and spending ceilings.
- Do not add Temporal alongside BullMQ in the first prototype. Reconsider only if long-running durable orchestration requirements justify added complexity.

## License and commercial review

Before adoption, verify the exact license for each package, optional enterprise module, hosted service and transitive dependency. Do not assume open source means every feature is free for commercial self-hosting.

## Required checks before implementation

- [x] Resolve the Node.js version mismatch between the root package and compatibility audit.
- [x] Select a stable Prisma ORM major line rather than the Prisma 8 release-candidate line.
- [ ] Install exact pinned dependencies and create a reproducible lockfile.
- [ ] Run Prisma schema validation and client generation.
- [ ] Start PostgreSQL locally and verify an authenticated connection.
- [ ] Generate and apply the initial migration against an empty local database.
- [ ] Verify PostgreSQL 18 driver/adapter compatibility in the real runtime.
- [ ] Run dependency vulnerability and secret scans.
- [ ] Run database integration tests, including transaction rollback and restart recovery.

## Audit limitation

This is a design and configuration review, not a successful package installation, schema validation, database connection, migration execution, load test, penetration test or production certification. These checks remain explicitly NOT TESTED until executed in a real development environment.
