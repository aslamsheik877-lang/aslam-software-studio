# Task Queue and Reliability

**Status:** Required design controls; not yet implemented.

## Responsibilities
- PostgreSQL stores durable task and business state.
- BullMQ dispatches asynchronous work and tracks execution attempts.
- LangGraph manages the state of multi-step AI workflows.
- Workers execute bounded tasks and report state transitions through the backend.

## Task lifecycle
- queued -> running -> succeeded
- queued/running -> retry_wait -> running
- running -> awaiting_approval -> running
- running -> failed/dead_letter

Every transition must be validated and recorded with timestamp, actor/worker, attempt and reason.

## Reliability controls
1. **Transactional outbox:** commit task and outbox event together; a dispatcher publishes pending events to BullMQ and marks them delivered.
2. **Idempotency:** each external side effect uses a stable operation key. Check the operation record before repeating.
3. **Bounded retries:** retry only transient failures; use exponential backoff with jitter and a maximum attempt count.
4. **Dead-letter handling:** retain exhausted jobs and failure details for authorised review and controlled replay.
5. **Timeouts:** set worker, provider and overall workflow deadlines.
6. **Concurrency limits:** prevent one project or provider from consuming all worker capacity.
7. **Back-pressure:** pause or throttle new work when queue depth, provider limits or system health exceed thresholds.
8. **Duplicate protection:** deduplicate enqueue requests and make handlers safe if a job is delivered more than once.
9. **Graceful shutdown:** stop accepting new work, finish or safely release active work and persist progress.
10. **Recovery reconciliation:** periodically compare durable pending tasks/outbox events with queue state.

## AI workflow limits
Every run must have maximum step count, wall-clock duration, token budget and monetary budget. Stop on repeated identical tool calls, circular handoffs, invalid outputs or exhausted limits. Escalate rather than looping indefinitely.

## Provider fallback
Fallback is allowed only to CEO-approved providers and models. Enforce per-task and monthly caps before each request. A fallback provider may be more expensive; no unapproved spending is permitted.

## Operational alerts
Alert on growing queue backlog, repeated failures, dead-letter growth, worker heartbeat loss, database errors, Redis/Valkey availability, provider rate limits, budget threshold breaches and backup failures.

## Failure tests before production
- worker process killed during a task;
- duplicate enqueue and duplicate delivery;
- Redis restart and reconnect;
- database temporarily unavailable;
- provider timeout/rate limit;
- outbox dispatcher crash;
- approval pause and resume;
- exhausted retry and dead-letter replay;
- system restart with unfinished tasks.

BullMQ generally provides at-least-once execution semantics in failure scenarios. The application must not assume exactly-once side effects.
