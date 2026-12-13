# MCP agent platform (Steps 5-10)

## What was built
- `packages/mcp/` — MCP server + client on SDK v2 (pinned: `@modelcontextprotocol/server@2.5.0`,
  `@modelcontextprotocol/client@2.5.0`, `@modelcontextprotocol/node@2.1.2`, `zod@4.6.7`).
- Read tools: company-status, list-company-tasks, get-task-details, get-employee-status, get-demo-status.
- Write tools: create-task, update-task-status. OFF by default. They need a DB grant with
  `requiresApproval=true`, an APPROVED `McpWriteApproval` row whose `argsHash` matches, and an
  idempotency key. Same key = one execution (the second call returns `deduplicated: true`).
- Auth chain: Bearer token -> `McpClient` (only the SHA-256 hash is stored) -> optional AI
  `EmployeeProfile` -> that user's Role -> Permission. Grants come from `mcp_tool_grants` only,
  never from the request body or model output.
- `/mcp` is mounted in `apps/api` BEFORE cookie auth (plain `node:http` + `toNodeHandler`).
  One runtime and one limiter per API process; the limiter is created in `createApiServer`, not per request.

## Limits (enforced in code, tested)
| Limit | Default | Where | Behaviour over limit |
| --- | --- | --- | --- |
| Requests per client per minute | 60 | `McpLimiter.tryAcquire`, HTTP entry | HTTP `429` + `retry-after: 60` |
| Tool calls in flight (process) | 5 | `McpLimiter.tryEnter/leave`, tool handler | tool error `CONCURRENCY_LIMIT`, audited |
| Tool runtime | 10 s | `AbortController` in the tool handler | tool error `TOOL_ERROR`, audited |
| Request body | 1 MB | `toNodeHandler({ maxRequestBodySize })` | `413` |
| Tool result | 1 MB | tool handler | `RESULT_TOO_LARGE`, audited |
| Arguments | strict zod `strictObject` | tool handler | `INVALID_ARGUMENTS`, audited |

Argument schemas are advertised as loose objects on purpose: the SDK would reject an extra field
before our handler runs, and then the rejection could not be audited. The handler re-validates with
the strict schema, so extra arguments are rejected AND written to the audit log.

## AI employee authorization gate
A client linked to an AI employee is limited by that employee's coding-agent profile:
- read tools need the `mcp.read` tool id and the profile permission `task:read`;
- write tools need `mcp.write`, which **no** profile has — an AI employee cannot write through MCP;
- an unknown `agentRole` fails closed (`AGENT_NOT_AUTHORIZED`);
- passing a path to an MCP tool id is always denied.

## Audit
Every handler call writes 1 `AuditEvent` + 1 `McpToolCall` in one transaction: `SUCCEEDED`, `FAILED`
or `REJECTED` with an error code. The audit write never changes the tool result and never logs a token.

## Tests (real output)
`npm run test --workspace @aslam-studio/mcp` -> 26/26 pass with `DATABASE_URL` set (CI):
- H1-H12: the suite the owner accepted as the proposed replacement for the missing Section H.
- H13-H20: rate window refill, concurrency cap and release, advertised vs strict schema, agent gate
  for all 7 profiles, fail-closed unknown role, over-long token, missing grant.
- 5 HTTP end-to-end tests (`test/e2e.test.ts`): start a real `node:http` server with
  `createMcpRuntime`, connect the real MCP client over loopback, and prove tools/list, tools/call,
  audit rows, `401` for a bad token, `429` after the rate limit, one rejected call at the concurrency
  cap, strict-argument rejection with a REJECTED audit row, write blocked before approval, write
  allowed once after approval, dedupe on the same idempotency key, and the agent gate DENY path.
  The database is an in-memory fake, so no PostgreSQL is needed. This is a real protocol test, not a mock.
- 1 live PostgreSQL test (`test/live-db.test.ts`, skipped when `DATABASE_URL` is unset): creates a client
  and grants in the real database, calls read tools, checks the `mcp_tool_calls` and `audit_events`
  rows, proves the write is blocked before approval, then approved once, and that the same idempotency
  key does not create a second task.

Verified locally against a temporary PostgreSQL 19 instance started from the `embedded-postgres`
dev tool in /tmp (not added to this repository): all migrations applied, the exact CI drift command
printed "No difference detected", `db:health` passed, and the live test passed (26/26).

## Full local integration run (real PostgreSQL 19 + Redis 7.4.2)
Run with `DATABASE_URL` and `REDIS_URL` set, after applying all migrations:
| Suite | Result |
| --- | --- |
| valkey | 1/1 |
| queue (BullMQ on real Redis) | 2/2 |
| api | 27/27 |
| agents | 18/18 |
| mcp (unit + HTTP E2E + live DB) | 26/26 |
| provider-openrouter (fake HTTP) | 6/6 |
| web | 4/4 |
| db:health | OK |

`task-workflow` 8/8 after one real fix: the unknown-task-type test read the echo task status
immediately after dispatch, which is asynchronous, so it sometimes saw READY. It now waits for the
terminal state (same 15 s deadline the same test already used for the unknown type). No assertion was
removed or weakened.

Not tested here: OpenRouter model calls (no key).

## Create an MCP client (secure, token shown once)
Preferred: run the helper with the real database URL in your own shell (never paste the token in chat):

```bash
DATABASE_URL='postgresql://...' node packages/mcp/scripts/create-client.mjs coo-worker "COO worker"
```

It prints the token once and stores only its hash. Default grants are the 5 read tools. To add a write
tool, pass it explicitly, for example `...,create-task`. Then store the token in your host secret
manager as `MCP_TOKEN` and set `MCP_URL`.

Manual SQL alternative is in git history; the script is preferred because it generates a 256-bit token.

## Owner GitHub actions (cannot be done from this sandbox)
1. Settings -> General -> Danger Zone -> Change visibility -> **Private**. The API reports
   `private: false` for this repository right now.
2. Settings -> Code security: turn on **Secret scanning** and **Push protection**.
   Note: on a private repository these features are part of GitHub Secret Protection, a paid product.
   If your plan shows a paid upgrade, do **not** enable it — the hard rule is no paid activation.
   In that case keep the repository private and rely on the local secret-pattern check in CI.
3. Branch protection on `main`: require the `foundation` check and require a pull request.
4. Repository secrets (only if you want live model or MCP tests): `OPENROUTER_API_KEY`.

## CI configuration
`.github/workflows/postgres-foundation.yml` now runs on pushes and pull requests for
`feat/mcp-agent-platform`, and includes the MCP typecheck, build and test steps. The workflow also
applies the committed migrations to a disposable PostgreSQL 18.7, then runs
`prisma migrate diff --exit-code` to prove the database matches `schema.prisma`. The MCP migration
`20261210000000_mcp_platform` was checked locally against `prisma migrate diff --from-empty` output:
18 of 18 statements match exactly (types, tables, indexes, foreign keys, timestamps).

Pre-existing drift fixed: `20261209000000_customer_delivery_approval` gave
`customer_delivery_packages.updatedAt` a database default that `schema.prisma` does not declare, so
`prisma migrate diff --exit-code` failed for every branch. A new migration
`20261211000000_customer_delivery_updated_at_default` drops that default. This was found by running
the exact CI command against a real PostgreSQL, not by guessing.
