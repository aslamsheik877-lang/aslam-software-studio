-- CreateEnum
CREATE TYPE "DemoWorkspaceStatus" AS ENUM ('DRAFT', 'BUILDING', 'READY', 'CUSTOMER_REVIEW', 'REVISION_REQUESTED', 'APPROVED', 'FAILED', 'EXPIRED', 'ARCHIVED');

-- CreateTable
CREATE TABLE "demo_workspaces" (
    "id" UUID NOT NULL,
    "enquiryId" UUID NOT NULL,
    "requirementId" UUID NOT NULL,
    "createdByUserId" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "status" "DemoWorkspaceStatus" NOT NULL DEFAULT 'DRAFT',
    "name" VARCHAR(160) NOT NULL,
    "environmentKey" VARCHAR(80) NOT NULL,
    "previewUrl" VARCHAR(2048),
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "maxStorageMb" INTEGER NOT NULL DEFAULT 250,
    "maxRuntimeHours" INTEGER NOT NULL DEFAULT 40,
    "integrationManifest" JSONB NOT NULL DEFAULT '[]',
    "dataPolicy" JSONB NOT NULL,
    "buildNotes" TEXT,
    "feedbackEntries" JSONB NOT NULL DEFAULT '[]',
    "previousDemoId" UUID,
    "approvedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "demo_workspaces_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "demo_workspaces_environmentKey_key" ON "demo_workspaces"("environmentKey");

-- CreateIndex
CREATE INDEX "demo_workspaces_enquiryId_status_createdAt_idx" ON "demo_workspaces"("enquiryId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "demo_workspaces_expiresAt_status_idx" ON "demo_workspaces"("expiresAt", "status");

-- CreateIndex
CREATE INDEX "demo_workspaces_createdByUserId_createdAt_idx" ON "demo_workspaces"("createdByUserId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "demo_workspaces_enquiryId_revision_key" ON "demo_workspaces"("enquiryId", "revision");

-- AddForeignKey

-- AddForeignKey

-- AddForeignKey

-- AddForeignKey
