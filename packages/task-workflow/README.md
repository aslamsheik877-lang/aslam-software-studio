# @aslam-studio/task-workflow

The first persisted task workflow for ASLAM SOFTWARE STUDIO.

## Flow

1. `createStudioTaskWithOutbox` stores a task and its `studio.task.requested` event in one PostgreSQL transaction.
2. `dispatchPendingStudioTaskEvents` publishes pending events to BullMQ with an event-scoped deterministic job ID.
3. `createStudioTaskProcessor` runs the bounded `foundation.echo` prototype task.
4. The worker persists attempts, workflow output and task status history in PostgreSQL.
5. `requestStudioTaskApproval` pauses a ready task; `decideStudioTaskApproval` records a human decision and creates a resume outbox event after approval.

## Reliability properties

- A task idempotency key prevents duplicate business-task creation.
- Task and initial outbox event commit atomically.
- A crash after queue publication but before outbox acknowledgement can safely replay the same event job ID.
- Approval resume uses a new outbox event ID, so it is not blocked by the original completed BullMQ job.
- The processor returns without execution while a task is waiting for approval or is cancelled.
- A new attempt marks any previous still-running attempt as abandoned.
- Failed queue publication leaves the outbox event pending for a later dispatcher pass.

## Prototype boundary

Only the synthetic `foundation.echo` task type is executable. This package does not call AI providers, access customer systems, perform purchases, deploy software or release deliverables. The worker must be started explicitly by `apps/worker`.

## Validation

The foundation workflow runs live PostgreSQL + Valkey integration tests for transactional task creation, idempotency, outbox dispatch, persisted worker output, status history and approval pause/resume.
