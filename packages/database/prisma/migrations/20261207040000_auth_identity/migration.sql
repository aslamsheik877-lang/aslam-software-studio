-- Authenticated identity and durable session foundation
ALTER TABLE "users" ADD COLUMN "passwordHash" TEXT;

CREATE TABLE "auth_sessions" (
  "id" UUID NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "userId" UUID NOT NULL,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "revokedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "auth_sessions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "auth_sessions_tokenHash_key" ON "auth_sessions"("tokenHash");
CREATE INDEX "auth_sessions_userId_expiresAt_idx" ON "auth_sessions"("userId", "expiresAt");
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "employee_profiles" ADD COLUMN "agentRole" TEXT;
CREATE UNIQUE INDEX "employee_profiles_agentRole_key" ON "employee_profiles"("agentRole");

-- Stable AI employee identities; no provider credentials or executors are created here.
INSERT INTO "employee_profiles" ("id","employeeCode","displayName","jobTitle","kind","status","agentRole","createdAt","updatedAt")
VALUES
(gen_random_uuid(),'AI-ARCH-001','Vikram Patel','Project Architect','AI','ACTIVE','PROJECT_ARCHITECT',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP),
(gen_random_uuid(),'AI-FE-001','James Mitchell','Frontend Developer','AI','ACTIVE','FRONTEND_DEVELOPER',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP),
(gen_random_uuid(),'AI-BE-001','Aditya Rao','Backend Developer','AI','ACTIVE','BACKEND_DEVELOPER',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP),
(gen_random_uuid(),'AI-MOB-001','Lucas Reed','Mobile App Developer','AI','ACTIVE','MOBILE_DEVELOPER',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP),
(gen_random_uuid(),'AI-QA-001','Benjamin Lee','Software Tester','AI','ACTIVE','QA_TESTER',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP),
(gen_random_uuid(),'AI-BUG-001','Karan Mehta','Database & SQL Engineer','AI','ACTIVE','BUG_FIXER',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP),
(gen_random_uuid(),'AI-REL-001','David Foster','Build & Release Engineer','AI','ACTIVE','BUILD_RELEASE_ENGINEER',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP);

-- Minimum RBAC bootstrap for the first administrator; the account itself is created explicitly by the bootstrap command.
INSERT INTO "roles" ("id","key","name","description","createdAt","updatedAt")
VALUES ('00000000-0000-4000-8000-000000000001','CEO','Chief Executive Officer','Top-level company administrator',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;
INSERT INTO "permissions" ("id","key","description","createdAt")
VALUES
('00000000-0000-4000-8000-000000000011','identity:read','Read employee and AI identities',CURRENT_TIMESTAMP),
('00000000-0000-4000-8000-000000000012','identity:manage','Create and manage employee user identities',CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;
INSERT INTO "role_permissions" ("roleId","permissionId")
SELECT r."id", p."id" FROM "roles" r CROSS JOIN "permissions" p
WHERE r."key" = 'CEO' AND p."key" IN ('identity:read','identity:manage')
ON CONFLICT ("roleId","permissionId") DO NOTHING;
