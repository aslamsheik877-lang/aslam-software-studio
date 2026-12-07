# @aslam-studio/queue

The shared BullMQ task queue foundation for ASLAM SOFTWARE STUDIO.

## Responsibilities

- Add typed studio tasks to a named BullMQ queue.
- Process tasks through explicitly started workers.
- Use deterministic job IDs derived from validated task IDs.
- Apply bounded default retry settings with exponential backoff.
- Retain a bounded history of completed and failed jobs.
- Use Valkey-compatible Redis connection settings, including the blocking connection retry requirement.

## Safety boundaries

This package does not start a worker automatically, call an AI provider, access PostgreSQL, or perform production work. The caller must explicitly create a worker and supply its processor. Persisting business task state and transactional outbox delivery remain part of the next task-workflow stage.

## Configuration

Set REDIS_URL to a redis:// or rediss:// connection string. No credentials are committed to this repository.

## Validation

- npm run typecheck --workspace @aslam-studio/queue
- npm run build --workspace @aslam-studio/queue
- REDIS_URL=redis://127.0.0.1:6379 npm run test --workspace @aslam-studio/queue
