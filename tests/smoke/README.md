# Foundation Smoke Tests

These checks define the minimum acceptance gate before application features are built.

## Configuration checks

- [ ] `docker compose config` completes without errors using a local `.env`.
- [ ] Both services bind only to loopback interfaces.
- [ ] No secret or real customer data is present in tracked files.

## Runtime checks

- [ ] PostgreSQL container becomes healthy.
- [ ] A test connection can create, read, update, and delete a synthetic test record.
- [ ] Valkey responds to `PING`.
- [ ] A BullMQ test job can be enqueued and processed once.
- [ ] A failed test job follows the configured retry policy.
- [ ] Repeated delivery of the same synthetic job does not repeat its side effect.
- [ ] Restarting the worker does not silently lose a persisted task record.

## Reporting rules

Record each check as PASS, FAIL, or NOT TESTED, with the command, environment,
date, and relevant non-secret output.

A configuration file or a GitHub commit is not evidence that a runtime test passed.
Do not mark a check PASS until it has actually been executed.
