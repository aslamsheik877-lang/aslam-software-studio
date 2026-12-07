# Implementation Roadmap

**Status:** Proposed staged plan. No deployment or paid service authorised.

## Phase 1 — Architecture and compatibility
- [x] Inspect existing private agency repository and public technical reference library.
- [x] Prepare compatibility audit and architecture blueprint.
- [ ] Review and approve these documents.
- [ ] Re-check exact versions, licenses and security advisories before dependency installation.

## Phase 2 — Development foundation
- Create a clean application source structure, separate from employee portraits/docs.
- Add TypeScript, linting, formatting and automated tests.
- Add local Docker Compose for PostgreSQL and Redis/Valkey.
- Add environment examples containing placeholders only.
- Add database migrations and a minimal health endpoint.
- No public deployment.

## Phase 3 — First task workflow
- Create a task using synthetic data.
- Persist it in PostgreSQL and enqueue through an outbox.
- Execute one bounded worker workflow.
- Save structured output and status history.
- Demonstrate approval pause/resume and safe retry.

## Phase 4 — Reliability and security
- Test idempotency, duplicate delivery, retry/backoff and dead-letter handling.
- Test process restart and database/queue outage recovery.
- Add role-based access control, audit logs and budget enforcement.
- Run dependency, secret and security checks.

## Phase 5 — Dashboard
- Build CEO overview, task board, departments, approvals and employee role views.
- Add the four Quick Controls with confirmation, authorization and audit.
- Test mobile responsiveness and accessible status feedback.

## Phase 6 — Department expansion
- Add workflows one department at a time.
- Require acceptance criteria and QA evidence before expanding autonomy.
- Keep sensitive decisions behind human approval.

## Phase 7 — Production readiness review
- Select hosting, region and backup model only after cost/security review.
- Define RPO/RTO, monitoring, access, incident response and support.
- Obtain separate CEO approval for paid services, API purchases, external integrations and deployment.

## Release gates
A phase is not complete because code exists. It must pass its documented tests, review and acceptance criteria. Do not skip a failed gate to move faster.
