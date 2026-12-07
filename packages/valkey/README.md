# Shared Valkey Package

This package provides the shared Valkey connection factory and a connection health check.

## Boundaries

- PostgreSQL remains the durable source of truth.
- Valkey is for queue coordination and cache data only.
- Pass `REDIS_URL` explicitly to `createValkeyClient`; this package does not load secrets.
- Create one client per long-lived API or worker process and reuse it.
- Call `quit()` during graceful shutdown.
- This foundation stage does not add BullMQ workers, queues, retries or job processing.

## Local verification

1. Create the root `.env` from `.env.example` and set a unique local PostgreSQL password.
2. Start the local services with Docker Compose.
3. Run `npm run typecheck --workspace @aslam-studio/valkey`.
4. Run `npm run test --workspace @aslam-studio/valkey`.

The test uses a temporary namespaced key and removes it after the check. Never point development tests at production data.

## Connection behavior

The client uses lazy connection, a 5-second connection timeout, readiness checks, bounded request retries and a capped reconnect delay. BullMQ has additional connection requirements; its dedicated connection configuration will be implemented and tested in the separate queue stage.
