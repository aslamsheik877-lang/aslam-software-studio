# MCP agent platform (Steps 5-9)

## What was built
- `packages/mcp/` — MCP server + client on SDK v2 (pinned: server 2.5.0, client 2.5.0, node 2.1.2, zod 4.6.7).
- Read tools: company-status, list-company-tasks, get-task-details, get-employee-status, get-demo-status.
- Write tools (Step 8): create-task, update-task-status — only with a DB grant where requiresApproval=true,
  an APPROVED McpWriteApproval row, and an idempotency key. Default OFF.
- Auth chain: Bearer token -> McpClient (hash in DB) -> AI EmployeeProfile -> Role -> Permission.
  Grants live in DB (mcp_tool_grants), never from the request or model output.
- Every tool call writes 1 AuditEvent + 1 McpToolCall row. Rate limit 60/min/client, body <= 1 MB, timeout 10 s.
- /mcp is mounted in apps/api BEFORE cookie middleware (plain node:http + toNodeHandler).
- Worker E2E (Step 6): if MCP_URL + MCP_TOKEN are set, the worker calls list-company-tasks once at
  startup after authorizeAgentToolCall passes. Opt-in; no env = no change.
- Dashboard (Step 6/7): login gate on existing /auth/login, task filters, audit page (/audit),
  MCP approvals page (/approvals). Loading, empty and error states on every list; all controls are
  real buttons/inputs reachable by keyboard; disabled buttons carry a reason in nearby text.

## Create an MCP client (owner/CEO, direct SQL — token shown once, only hash stored)
Generate a long random token locally (never commit it). Then, with psql:
  INSERT INTO mcp_clients (id, slug, name, "tokenHash", status, "updatedAt")
  VALUES (gen_random_uuid(), 'coo-worker', 'COO worker', '<sha256-hex-of-token>', 'ACTIVE', now());
  INSERT INTO mcp_tool_grants ("id","clientId","toolName","requiresApproval","enabled","updatedAt")
  SELECT gen_random_uuid(), id, t.tool, false, true, now() FROM mcp_clients c,
    (VALUES ('company-status'),('list-company-tasks'),('get-task-details'),('get-employee-status'),('get-demo-status')) AS t(tool)
  WHERE c.slug='coo-worker';
For write tools add a grant with requiresApproval=true, then approve the pending request in /approvals
(or POST /mcp-approvals/:id/approve with a mcp:approve session). Same idempotency key = 1 execution.

## SDK choice (owner instruction)
v2 preferred and installed. Verified first: server 2.5.0 (node>=20, zod ^4.2.0 dep),
client 2.5.0 (node>=20), node 2.1.2 (node>=20), zod 4.6.7. Local Node v24.22.1 passes.
This repo has no @modelcontextprotocol/express because apps/api is plain node:http.

## Section H note
docs/architecture/COMPATIBILITY-AUDIT.md contains NO "Section H" and no list of 12 tests
(verified by reading the file). The 12 checks in packages/mcp/test/mcp.test.ts (H1-H12) mirror the
Step 5 work order text. If the owner provides the real Section H list, swap them in — do not invent.
