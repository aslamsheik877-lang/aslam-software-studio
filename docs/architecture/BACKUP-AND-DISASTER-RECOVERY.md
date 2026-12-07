# Backup and Disaster Recovery

**Status:** Design policy; no backup service or deployment configured.

## Data to protect
- PostgreSQL database and migration history;
- task and approval records;
- LangGraph checkpoint data;
- required uploaded project files and generated deliverables;
- configuration that does not contain secrets;
- audit and operational history.

Redis/Valkey queue state may be useful operationally, but durable business work must be reconstructable from PostgreSQL and the outbox/reconciliation process.

## Proposed backup approach
1. Automated PostgreSQL backups with point-in-time recovery where supported by the chosen hosting model.
2. Encrypted off-site backup copy in a separately protected location.
3. Defined retention schedule and access restrictions.
4. Backup success/failure monitoring.
5. Separate backup of required file/object storage.
6. Recovery credentials stored securely outside the repository.

Exact frequency, retention, region and cost require a CEO-approved hosting decision.

## Recovery procedure
1. Declare incident and identify affected services/data.
2. Stop unsafe writes and isolate compromised credentials if needed.
3. Select a verified restore point.
4. Restore database and required files into a controlled environment.
5. Validate schema, record counts, task state, approvals and file integrity.
6. Reconcile outbox events and unfinished tasks before resuming workers.
7. Confirm duplicate protection and external side-effect status.
8. Resume services gradually and monitor errors.
9. Record incident timeline, data-loss window and corrective actions.

## Recovery objectives
Set explicit Recovery Point Objective (RPO) and Recovery Time Objective (RTO) before production. Do not claim a backup is valid until a restore test succeeds.

## Required tests
- restore a backup into an isolated environment;
- verify database and file consistency;
- recover pending tasks without duplicate side effects;
- test missing/corrupt backup detection;
- test credential rotation and restricted restore access;
- record measured restore time and data-loss window.

A backup alone does not make AI work continue automatically. Durable task state, queue reconciliation, worker restart and idempotent execution are all required.
