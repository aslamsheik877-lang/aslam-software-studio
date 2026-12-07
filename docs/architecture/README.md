# ASLAM SOFTWARE STUDIO — Architecture Documentation

**Status:** Proposed architecture; implementation not yet started.  
**Prepared:** 2026-12-07  
**Owner:** Founder & CEO

## Purpose
Define the first version of the internal agency operating system: CEO dashboard, department workflows, AI-assisted task execution, approvals, reliability, security and operational controls.

## Scope
- Company dashboard and department/task views.
- AI employee workflow orchestration and human approval checkpoints.
- Durable task records and background execution.
- Four CEO-approved Quick Controls.
- Monitoring, backups, recovery and audit records.

## Current repository state
The repository currently contains the fictional AI employee roster, department documentation and portraits. These documents are planning artifacts; no application runtime, database, queue, deployment or provider integration is included yet.

## Proposed initial technology
- Dashboard: Next.js 16.x + TypeScript.
- Runtime/API/workers: Node.js 24 LTS + TypeScript.
- AI workflow orchestration: LangGraph.js.
- Background execution: BullMQ with Redis/Valkey.
- System of record: PostgreSQL 18.
- Observability: OpenTelemetry, Grafana and later Langfuse.
- Development packaging: Docker.
- AI provider access: server-side provider adapter initially; evaluate LiteLLM separately after license, security and budget review.

Versions are planning baselines, not locked dependencies. Verify exact supported versions and security advisories before installing anything.

## Architecture rules
1. PostgreSQL is the authoritative record for business state.
2. Queue messages are execution signals, not the only copy of a task.
3. All side-effecting operations must be idempotent.
4. Every AI workflow has bounded steps, time and token/cost budgets.
5. Human approval is required for sensitive or irreversible decisions.
6. Secrets stay in server-side secret storage/environment variables, never source control.
7. Use synthetic data in development and testing.
8. No deployment, paid service, provider connection or customer integration without CEO approval.

## Documents
- [Compatibility audit](COMPATIBILITY-AUDIT.md)
- [System architecture](SYSTEM-ARCHITECTURE.md)
- [AI employee workflows](AI-EMPLOYEE-WORKFLOWS.md)
- [Task queue reliability](TASK-QUEUE-RELIABILITY.md)
- [Security and permissions](SECURITY-AND-PERMISSIONS.md)
- [Quick Controls](QUICK-CONTROLS.md)
- [Backup and disaster recovery](BACKUP-AND-DISASTER-RECOVERY.md)
- [Implementation roadmap](IMPLEMENTATION-ROADMAP.md)

## Approval boundary
Approval to add these documents does not authorize software deployment, paid subscriptions, API purchases, external account connections, production data processing or autonomous financial/customer actions.
