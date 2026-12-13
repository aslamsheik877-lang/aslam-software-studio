-- Phase 11: customer approval & delivery. Token-based review link with expiry.
-- Nothing auto-sends. Delivery happens only after customer APPROVED + staff mark delivered.
CREATE TYPE "CustomerDeliveryPackageStatus" AS ENUM ('DRAFT','PENDING_CUSTOMER_REVIEW','APPROVED','CHANGES_REQUESTED','REJECTED','EXPIRED','DELIVERED');
CREATE TYPE "CustomerDeliveryDecisionType" AS ENUM ('APPROVED','CHANGES_REQUESTED','REJECTED');

CREATE TABLE "customer_delivery_packages" (
  "id" UUID NOT NULL,
  "enquiryId" UUID NOT NULL,
  "demoWorkspaceId" UUID,
  "quotationId" UUID,
  "createdByUserId" UUID NOT NULL,
  "status" "CustomerDeliveryPackageStatus" NOT NULL DEFAULT 'DRAFT',
  "title" VARCHAR(200) NOT NULL,
  "evidence" JSONB NOT NULL DEFAULT '[]',
  "reviewTokenHash" TEXT NOT NULL,
  "reviewExpiresAt" TIMESTAMPTZ(3) NOT NULL,
  "approvedAt" TIMESTAMPTZ(3),
  "deliveredAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "customer_delivery_packages_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "customer_delivery_packages_reviewTokenHash_key" ON "customer_delivery_packages"("reviewTokenHash");
CREATE INDEX "customer_delivery_packages_enquiryId_status_createdAt_idx" ON "customer_delivery_packages"("enquiryId","status","createdAt");
CREATE INDEX "customer_delivery_packages_reviewExpiresAt_status_idx" ON "customer_delivery_packages"("reviewExpiresAt","status");
ALTER TABLE "customer_delivery_packages" ADD CONSTRAINT "customer_delivery_packages_enquiryId_fkey" FOREIGN KEY ("enquiryId") REFERENCES "customer_enquiries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "customer_delivery_packages" ADD CONSTRAINT "customer_delivery_packages_demoWorkspaceId_fkey" FOREIGN KEY ("demoWorkspaceId") REFERENCES "demo_workspaces"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "customer_delivery_packages" ADD CONSTRAINT "customer_delivery_packages_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES "quotations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "customer_delivery_packages" ADD CONSTRAINT "customer_delivery_packages_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "customer_delivery_decisions" (
  "id" UUID NOT NULL,
  "packageId" UUID NOT NULL,
  "decision" "CustomerDeliveryDecisionType" NOT NULL,
  "note" TEXT,
  "decidedBy" VARCHAR(200),
  "deciderUserId" UUID,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "customer_delivery_decisions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "customer_delivery_decisions_packageId_createdAt_idx" ON "customer_delivery_decisions"("packageId","createdAt");
ALTER TABLE "customer_delivery_decisions" ADD CONSTRAINT "customer_delivery_decisions_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "customer_delivery_packages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "customer_delivery_decisions" ADD CONSTRAINT "customer_delivery_decisions_deciderUserId_fkey" FOREIGN KEY ("deciderUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
