# System Architecture

**Status:** Proposed, not implemented.

## Logical components
1. **CEO dashboard (Next.js):** company overview, projects, departments, employee roles, task status, approvals and Quick Controls.
2. **Backend API (Node.js/TypeScript):** authentication, authorization, validation, business rules and controlled actions.
3. **Workflow orchestrator (LangGraph.js):** stateful AI workflows, department handoffs, checkpoints and human approval pauses.
4. **Task workers (BullMQ):** execute background work, retry eligible failures and report outcomes.
5. **PostgreSQL:** authoritative business records, task state, approvals, audit events, provider usage and workflow references.
6. **Redis/Valkey:** BullMQ queue coordination, locks and transient cache.
7. **AI provider adapter:** server-side model/provider abstraction, timeouts, allowlists, rate limits and budget enforcement.
8. **Observability:** OpenTelemetry traces/metrics, Grafana dashboards, error reporting and optional Langfuse AI traces.

## High-level request path
CEO or authorised user -> dashboard -> authenticated API -> database transaction/outbox -> BullMQ -> worker -> LangGraph workflow -> approved provider/tool calls -> persisted result -> dashboard status update.

## Data ownership
PostgreSQL is the source of truth. Redis queue contents must never be the sole record of customer commitments, approvals, invoices or task history. Store durable task status before dispatch. Workers update state through validated service methods.

## Initial data domains
- users, roles and permissions;
- departments and fictional AI employee profiles;
- customers and projects (synthetic data during development);
- tasks, task attempts, dependencies and status history;
- workflow runs and checkpoint references;
- approvals and approval decisions;
- Quick Control requests and execution records;
- provider configuration, usage and budget ledgers;
- audit events and operational alerts.

## Deployment topology (future)
The first working prototype should run locally in containers. A later production topology may separate web, API, worker, PostgreSQL, Redis/Valkey and monitoring services. Hosting provider, region, network design, backups and costs require a separate CEO decision.

## Design constraints
- Keep provider credentials server-side.
- Validate every API input and enforce role checks on the server.
- Use least-privilege database and service accounts.
- Apply request IDs and idempotency keys to mutating operations.
- Do not expose queue administration or observability consoles publicly.
- Avoid microservices until a measured scaling or isolation need exists.
- No customer production data or SASCO confidential information in the prototype.
