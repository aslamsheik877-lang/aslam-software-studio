-- Phase 2/7: task + dashboard permissions and roles (CEO / DEPARTMENT_HEAD / AGENT).
INSERT INTO "permissions" ("id","key","description","createdAt") VALUES
  (gen_random_uuid(),'task:read','View tasks and task board',CURRENT_TIMESTAMP),
  (gen_random_uuid(),'task:create','Create tasks',CURRENT_TIMESTAMP),
  (gen_random_uuid(),'task:update','Change task status',CURRENT_TIMESTAMP),
  (gen_random_uuid(),'task:approve','Request and decide task approvals',CURRENT_TIMESTAMP),
  (gen_random_uuid(),'dashboard:read','View CEO/department dashboard overview',CURRENT_TIMESTAMP),
  (gen_random_uuid(),'employee:read','View AI employee roster by department',CURRENT_TIMESTAMP),
  (gen_random_uuid(),'quick-control:read','View Quick Controls',CURRENT_TIMESTAMP),
  (gen_random_uuid(),'quick-control:execute','Execute Quick Controls (with confirmation + audit)',CURRENT_TIMESTAMP),
  (gen_random_uuid(),'delivery:read','View customer delivery evidence',CURRENT_TIMESTAMP),
  (gen_random_uuid(),'delivery:manage','Prepare customer review/delivery packages',CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "roles" ("id","key","name","description","createdAt","updatedAt") VALUES
  (gen_random_uuid(),'DEPARTMENT_HEAD','Department Head','Leads one department; creates/updates team tasks',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP),
  (gen_random_uuid(),'AGENT','Agent / Employee','Works assigned tasks; updates own task status',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("roleId","permissionId")
SELECT r."id",p."id" FROM "roles" r CROSS JOIN "permissions" p
WHERE r."key"='CEO' AND p."key" IN ('task:read','task:create','task:update','task:approve','dashboard:read','employee:read','quick-control:read','quick-control:execute','delivery:read','delivery:manage')
ON CONFLICT ("roleId","permissionId") DO NOTHING;

INSERT INTO "role_permissions" ("roleId","permissionId")
SELECT r."id",p."id" FROM "roles" r CROSS JOIN "permissions" p
WHERE r."key"='DEPARTMENT_HEAD' AND p."key" IN ('task:read','task:create','task:update','task:approve','dashboard:read','employee:read','quick-control:read','delivery:read')
ON CONFLICT ("roleId","permissionId") DO NOTHING;

INSERT INTO "role_permissions" ("roleId","permissionId")
SELECT r."id",p."id" FROM "roles" r CROSS JOIN "permissions" p
WHERE r."key"='AGENT' AND p."key" IN ('task:read','task:update','employee:read')
ON CONFLICT ("roleId","permissionId") DO NOTHING;
