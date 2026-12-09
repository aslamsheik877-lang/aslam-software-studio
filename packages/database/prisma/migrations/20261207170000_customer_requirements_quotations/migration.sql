-- Versioned customer requirements and quotation lifecycle.
CREATE TYPE "RequirementDocumentStatus" AS ENUM ('CURRENT', 'SUPERSEDED');
CREATE TYPE "QuotationStatus" AS ENUM (
  'DRAFT', 'INTERNAL_REVIEW', 'APPROVED', 'SENT', 'ACCEPTED',
  'DECLINED', 'EXPIRED', 'SUPERSEDED'
);

CREATE TABLE "customer_requirements" (
  "id" UUID NOT NULL,
  "enquiryId" UUID NOT NULL,
  "revision" INTEGER NOT NULL,
  "status" "RequirementDocumentStatus" NOT NULL DEFAULT 'CURRENT',
  "projectOverview" TEXT NOT NULL,
  "businessGoals" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "functionalRequirements" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "nonFunctionalRequirements" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "integrations" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "constraints" TEXT,
  "assumptions" TEXT,
  "acceptanceCriteria" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "requestedAiProviders" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "hostingPreferences" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "dataClassification" TEXT,
  "createdByUserId" UUID NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "customer_requirements_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "customer_requirements_enquiryId_revision_key"
  ON "customer_requirements"("enquiryId", "revision");
CREATE INDEX "customer_requirements_enquiryId_status_createdAt_idx"
  ON "customer_requirements"("enquiryId", "status", "createdAt");
CREATE INDEX "customer_requirements_createdByUserId_createdAt_idx"
  ON "customer_requirements"("createdByUserId", "createdAt");
ALTER TABLE "customer_requirements"
  ADD CONSTRAINT "customer_requirements_enquiryId_fkey"
  FOREIGN KEY ("enquiryId") REFERENCES "customer_enquiries"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "customer_requirements"
  ADD CONSTRAINT "customer_requirements_createdByUserId_fkey"
  FOREIGN KEY ("createdByUserId") REFERENCES "users"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "quotations" (
  "id" UUID NOT NULL,
  "enquiryId" UUID NOT NULL,
  "revision" INTEGER NOT NULL,
  "status" "QuotationStatus" NOT NULL DEFAULT 'DRAFT',
  "title" TEXT NOT NULL,
  "currency" VARCHAR(3) NOT NULL,
  "subtotal" DECIMAL(14,2) NOT NULL,
  "discountAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "taxRateBps" INTEGER NOT NULL DEFAULT 0,
  "taxAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "totalAmount" DECIMAL(14,2) NOT NULL,
  "scopeSummary" TEXT NOT NULL,
  "assumptions" TEXT,
  "exclusions" TEXT,
  "paymentTerms" TEXT,
  "deliveryDays" INTEGER,
  "validUntil" TIMESTAMPTZ(3),
  "createdByUserId" UUID NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "quotations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "quotations_enquiryId_revision_key"
  ON "quotations"("enquiryId", "revision");
CREATE INDEX "quotations_enquiryId_status_createdAt_idx"
  ON "quotations"("enquiryId", "status", "createdAt");
CREATE INDEX "quotations_createdByUserId_createdAt_idx"
  ON "quotations"("createdByUserId", "createdAt");
ALTER TABLE "quotations"
  ADD CONSTRAINT "quotations_enquiryId_fkey"
  FOREIGN KEY ("enquiryId") REFERENCES "customer_enquiries"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "quotations"
  ADD CONSTRAINT "quotations_createdByUserId_fkey"
  FOREIGN KEY ("createdByUserId") REFERENCES "users"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "quotation_items" (
  "id" UUID NOT NULL,
  "quotationId" UUID NOT NULL,
  "position" INTEGER NOT NULL,
  "description" VARCHAR(500) NOT NULL,
  "quantity" INTEGER NOT NULL,
  "unitPrice" DECIMAL(14,2) NOT NULL,
  "lineTotal" DECIMAL(14,2) NOT NULL,
  CONSTRAINT "quotation_items_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "quotation_items_quotationId_position_key"
  ON "quotation_items"("quotationId", "position");
CREATE INDEX "quotation_items_quotationId_idx" ON "quotation_items"("quotationId");
ALTER TABLE "quotation_items"
  ADD CONSTRAINT "quotation_items_quotationId_fkey"
  FOREIGN KEY ("quotationId") REFERENCES "quotations"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "permissions" ("id", "key", "description", "createdAt")
VALUES
  (gen_random_uuid(), 'customer-requirements:read', 'Read customer requirement revisions', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'customer-requirements:manage', 'Create versioned customer requirement records', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'quotation:read', 'Read customer quotations and revisions', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'quotation:manage', 'Create draft customer quotations', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'quotation:approve', 'Approve quotations for customer delivery', CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."key" = 'CEO'
  AND p."key" IN (
    'customer-requirements:read', 'customer-requirements:manage',
    'quotation:read', 'quotation:manage', 'quotation:approve'
  )
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "role_permissions" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."key" = 'CLIENT_RELATIONS'
  AND p."key" IN (
    'customer-requirements:read', 'customer-requirements:manage',
    'quotation:read', 'quotation:manage'
  )
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

-- Add the demo-to-requirement relation only after customer_requirements exists.
ALTER TABLE "demo_workspaces"
  ADD CONSTRAINT "demo_workspaces_requirementId_fkey"
  FOREIGN KEY ("requirementId") REFERENCES "customer_requirements"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
