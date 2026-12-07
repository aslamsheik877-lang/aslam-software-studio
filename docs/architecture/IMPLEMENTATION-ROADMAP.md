# Implementation Roadmap

**Status:** Staged plan. No deployment or paid service authorised.

## Phase 1 — Architecture and compatibility
- [x] Inspect existing private agency repository and public technical reference library.
- [x] Prepare compatibility audit and architecture blueprint.
- [x] Resolve the Node.js baseline mismatch and select the stable Prisma ORM 7 line for the PostgreSQL foundation.
- [ ] Complete dependency installation, security review and reproducible lockfile.

## Phase 2 — Development foundation
- [x] Create the initial monorepo/workspace scaffold.
- [x] Add local Docker Compose definitions for PostgreSQL and Valkey.
- [x] Add environment examples containing placeholders only.
- [x] Add the shared PostgreSQL database package in packages/database.
- [x] Define the first agency data schema: access roles, departments, employee profiles, clients, projects, tasks, attempts, approvals, workflows, Quick Controls, audit events and outbox.
- [x] Add the shared Valkey client package with bounded connection/reconnect settings.
- [x] Add automated Valkey type-check, build and live integration validation workflow.
- [ ] Install dependencies and generate a reproducible lockfile.
- [x] Validate the Prisma schema, generate the Prisma client, apply the initial migration and verify migration status in the PostgreSQL foundation workflow.
- [ ] Add and run the remaining database health checks and automated database tests.
- [x] Add the background worker runtime entrypoint with graceful shutdown and periodic transactional-outbox dispatch.
- [ ] Add the remaining API and web runtime entrypoints.

**Current phase status:** Partial. PostgreSQL migration and the Valkey foundation have dedicated automated validation workflows. The live Valkey workflow must pass before its stage is accepted; local Docker runtime on a developer machine remains separately unverified.

## Phase 3 — First task workflow
- [x] Create a task using synthetic data with concurrent idempotency protection.
- [x] Persist the task and outbox event in one PostgreSQL transaction.
- [x] Dispatch outbox events to BullMQ with deterministic event-scoped job IDs and bounded retry backoff.
- [x] Execute the bounded `foundation.echo` worker workflow.
- [x] Persist structured output, attempts, workflow runs and task status history.
- [x] Demonstrate human approval pause/resume, rejection blocking and approval audit events.
- [x] Verify transient worker failure retry and persisted attempt history.
- [x] Pass the full PostgreSQL + Valkey + BullMQ + task-workflow + worker CI pipeline.

**Phase 3 status:** Complete for the synthetic first-workflow prototype. This is not a production deployment or a public API; the API and web runtime entrypoints remain pending in Phase 2.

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
