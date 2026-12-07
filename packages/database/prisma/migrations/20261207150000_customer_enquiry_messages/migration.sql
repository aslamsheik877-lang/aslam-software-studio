-- Employee enquiry workspace: internal conversation notes and scoped permissions.
CREATE TYPE "CustomerEnquiryMessageVisibility" AS ENUM ('INTERNAL', 'CUSTOMER_VISIBLE');

CREATE TABLE "customer_enquiry_messages" (
  "id" UUID NOT NULL,
  "enquiryId" UUID NOT NULL,
  "authorUserId" UUID NOT NULL,
  "body" TEXT NOT NULL,
  "visibility" "CustomerEnquiryMessageVisibility" NOT NULL DEFAULT 'INTERNAL',
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "customer_enquiry_messages_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "customer_enquiry_messages_enquiryId_createdAt_idx"
  ON "customer_enquiry_messages"("enquiryId", "createdAt");
CREATE INDEX "customer_enquiry_messages_authorUserId_createdAt_idx"
  ON "customer_enquiry_messages"("authorUserId", "createdAt");

ALTER TABLE "customer_enquiry_messages"
  ADD CONSTRAINT "customer_enquiry_messages_enquiryId_fkey"
  FOREIGN KEY ("enquiryId") REFERENCES "customer_enquiries"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "customer_enquiry_messages"
  ADD CONSTRAINT "customer_enquiry_messages_authorUserId_fkey"
  FOREIGN KEY ("authorUserId") REFERENCES "users"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "permissions" ("id", "key", "description", "createdAt")
VALUES
  (gen_random_uuid(), 'customer-enquiry:read', 'View customer enquiries and internal discussion notes', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'customer-enquiry:manage', 'Update enquiry status and add internal discussion notes', CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "roles" ("id", "key", "name", "description", "createdAt", "updatedAt")
VALUES (
  gen_random_uuid(), 'CLIENT_RELATIONS', 'Client Relations Team',
  'Handles customer enquiries, demo coordination and customer communication',
  CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
)
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."key" IN ('CEO', 'CLIENT_RELATIONS')
  AND p."key" IN ('customer-enquiry:read', 'customer-enquiry:manage')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
