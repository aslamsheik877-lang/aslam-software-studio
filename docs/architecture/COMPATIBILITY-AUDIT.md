# Compatibility Audit

**Audit date:** 2026-12-07  
**Status:** Preliminary selection approved for prototype evaluation; exact dependency lockfile not yet tested.

## Proposed compatibility baseline

| Component | Proposed baseline | Decision / verification required |
|---|---|---|
| Node.js | 24 LTS | Conservative runtime baseline; verify current patch and support window at setup. |
| Next.js | 16.x | Suitable dashboard framework; verify supported Node range and security advisories. |
| TypeScript | Current compatible stable release | Pin exact version with Next.js and runtime packages during prototype. |
| LangGraph.js | Current compatible stable release | Verify checkpoint adapter, persistence and human-interrupt APIs. |
| BullMQ | Current compatible stable release | Redis/Valkey compatibility, retry semantics and worker concurrency must be tested. |
| Redis / Valkey | Redis-compatible supported version | Verify exact BullMQ support and persistence/HA settings before deployment. |
| PostgreSQL | 18 | Proposed source-of-truth database; verify extensions and driver/ORM support. |
| LiteLLM | Optional later evaluation | Review exact component licenses, deployment model, security and total provider cost. |
| OpenTelemetry | Stable JS SDK/exporters | Verify instrumentation compatibility and avoid collecting sensitive payloads. |
| Grafana | Current supported release | Secure access and retention configuration required. |
| Langfuse | Optional later evaluation | Pin server/SDK versions together; review hosting, data retention and licensing. |
| Docker | Supported stable engine/Compose | Local reproducible environment; production hardening is a separate review. |
| Bull Board | Compatible release | Admin-only queue visibility; never expose publicly without strong access controls. |

## Architecture compatibility findings
- LangGraph and BullMQ solve different problems: LangGraph models stateful agent workflows; BullMQ dispatches and runs asynchronous jobs.
- PostgreSQL stores durable business records and workflow metadata. Redis/Valkey supports queue coordination and temporary state.
- Queue delivery can be repeated after failures. Application handlers must therefore be idempotent.
- Use an outbox pattern so a database transaction and later queue enqueue cannot silently diverge.
- Provider fallback must respect approved provider allowlists, per-task budgets and spending ceilings.
- Do not add Temporal alongside BullMQ in the first prototype. Reconsider only if long-running durable orchestration requirements justify added complexity.

## License and commercial review
Before adoption, verify the exact license for each package, optional enterprise module, hosted service and transitive dependency. LiteLLM and observability products may have different terms for different components or hosting tiers. Do not assume “open source” means every feature is free for commercial self-hosting.

## Required checks before implementation
- [ ] Verify current Node.js LTS patch and security status.
- [ ] Confirm Next.js and TypeScript compatibility.
- [ ] Confirm LangGraph.js checkpoint storage adapter and interrupt/resume behaviour.
- [ ] Confirm BullMQ version, Redis/Valkey version and retry/lock behaviour.
- [ ] Confirm PostgreSQL driver and migration-tool compatibility.
- [ ] Review all direct and transitive licenses.
- [ ] Run dependency vulnerability and secret scans.
- [ ] Produce a reproducible lockfile.
- [ ] Run integration tests for task persistence, retries, duplicate delivery and restart recovery.

## Audit limitation
This is a design-level compatibility review, not a successful package installation, build, load test, penetration test or production certification. Exact versions must be pinned and tested in the first local prototype.
