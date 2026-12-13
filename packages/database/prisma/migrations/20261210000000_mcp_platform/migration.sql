-- MCP agent platform: clients, grants, tool calls, write approvals (add-only)
CREATE TYPE "McpToolEffect" AS ENUM ('READ_ONLY', 'WRITE');
CREATE TYPE "McpToolCallStatus" AS ENUM ('SUCCEEDED', 'FAILED', 'REJECTED');
CREATE TABLE "mcp_clients" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "slug" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "employeeId" UUID,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "mcp_clients_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "mcp_tool_grants" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "clientId" UUID NOT NULL,
  "toolName" TEXT NOT NULL,
  "requiresApproval" BOOLEAN NOT NULL DEFAULT false,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "mcp_tool_grants_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "mcp_tool_calls" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "clientId" UUID,
  "toolName" TEXT NOT NULL,
  "effect" "McpToolEffect" NOT NULL,
  "status" "McpToolCallStatus" NOT NULL,
  "requiresApproval" BOOLEAN NOT NULL DEFAULT false,
  "approvedByUserId" UUID,
  "idempotencyKey" TEXT,
  "requestId" TEXT,
  "argsSummary" JSONB,
  "resultSummary" JSONB,
  "errorCode" TEXT,
  "durationMs" INTEGER,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mcp_tool_calls_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "mcp_write_approvals" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "clientId" UUID NOT NULL,
  "toolName" TEXT NOT NULL,
  "argsHash" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "requestedByUserId" UUID,
  "decidedByUserId" UUID,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "decidedAt" TIMESTAMPTZ(3),
  CONSTRAINT "mcp_write_approvals_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "mcp_clients_slug_key" ON "mcp_clients"("slug");
CREATE UNIQUE INDEX "mcp_clients_tokenHash_key" ON "mcp_clients"("tokenHash");
CREATE UNIQUE INDEX "mcp_tool_grants_clientId_toolName_key" ON "mcp_tool_grants"("clientId", "toolName");
CREATE UNIQUE INDEX "mcp_tool_calls_idempotencyKey_key" ON "mcp_tool_calls"("idempotencyKey");
CREATE UNIQUE INDEX "mcp_write_approvals_idempotencyKey_key" ON "mcp_write_approvals"("idempotencyKey");
CREATE INDEX "mcp_clients_employeeId_status_idx" ON "mcp_clients"("employeeId", "status");
CREATE INDEX "mcp_tool_calls_toolName_createdAt_idx" ON "mcp_tool_calls"("toolName", "createdAt");
CREATE INDEX "mcp_tool_calls_clientId_createdAt_idx" ON "mcp_tool_calls"("clientId", "createdAt");
CREATE INDEX "mcp_write_approvals_status_createdAt_idx" ON "mcp_write_approvals"("status", "createdAt");
ALTER TABLE "mcp_clients" ADD CONSTRAINT "mcp_clients_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employee_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "mcp_tool_grants" ADD CONSTRAINT "mcp_tool_grants_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "mcp_clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mcp_tool_calls" ADD CONSTRAINT "mcp_tool_calls_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "mcp_clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;
INSERT INTO "permissions" ("id","key","description","createdAt") VALUES
  (gen_random_uuid(),'mcp:read','Use read-only MCP tools',CURRENT_TIMESTAMP),
  (gen_random_uuid(),'mcp:write:request','Request approval-gated MCP write tools',CURRENT_TIMESTAMP),
  (gen_random_uuid(),'mcp:approve','Approve MCP write tools',CURRENT_TIMESTAMP),
  (gen_random_uuid(),'audit:read','Read audit log and MCP tool calls',CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;
INSERT INTO "role_permissions" ("roleId","permissionId")
SELECT r."id",p."id" FROM "roles" r CROSS JOIN "permissions" p
WHERE r."key"='CEO' AND p."key" IN ('mcp:read','mcp:write:request','mcp:approve','audit:read')
ON CONFLICT ("roleId","permissionId") DO NOTHING;
INSERT INTO "role_permissions" ("roleId","permissionId")
SELECT r."id",p."id" FROM "roles" r CROSS JOIN "permissions" p
WHERE r."key" IN ('DEPARTMENT_HEAD','AGENT') AND p."key"='mcp:read'
ON CONFLICT ("roleId","permissionId") DO NOTHING;
