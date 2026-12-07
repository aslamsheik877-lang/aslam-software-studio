-- CreateEnum
CREATE TYPE "CustomerEnquiryStatus" AS ENUM ('NEW', 'QUALIFYING', 'DEMO_IN_PROGRESS', 'DEMO_READY', 'QUOTED', 'AWAITING_ADVANCE', 'APPROVED', 'DECLINED', 'CONVERTED', 'CLOSED');

-- CreateTable
CREATE TABLE "customer_enquiries" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "contactEmail" TEXT,
    "contactPhone" TEXT,
    "companyName" TEXT,
    "projectType" TEXT NOT NULL,
    "requirements" TEXT NOT NULL,
    "requestedFeatures" JSONB NOT NULL DEFAULT '[]',
    "status" "CustomerEnquiryStatus" NOT NULL DEFAULT 'NEW',
    "source" TEXT NOT NULL DEFAULT 'WEBSITE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "customer_enquiries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "customer_enquiries_status_createdAt_idx" ON "customer_enquiries"("status", "createdAt");

-- CreateIndex
CREATE INDEX "customer_enquiries_contactEmail_idx" ON "customer_enquiries"("contactEmail");

-- CreateIndex
CREATE INDEX "customer_enquiries_contactPhone_idx" ON "customer_enquiries"("contactPhone");
