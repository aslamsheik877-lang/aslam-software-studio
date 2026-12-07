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
- [ ] Install dependencies and generate the lockfile.
- [ ] Validate the Prisma schema and generate the Prisma client.
- [ ] Start PostgreSQL locally, verify the connection and generate/apply the initial migration.
- [ ] Add and run a database health check and automated database tests.
- [ ] Add the remaining API, worker and web runtime entrypoints.

**Current phase status:** Partial. The PostgreSQL package and schema are committed to the feature branch, but Prisma validation, client generation, migration and live database connection are NOT TESTED.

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
