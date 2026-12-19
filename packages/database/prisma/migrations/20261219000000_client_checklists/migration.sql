-- Client checklist collected before a free demo is built (protects demo credits).
DO $$ BEGIN
  CREATE TYPE "ChecklistStatus" AS ENUM ('PENDING', 'SUBMITTED', 'ARCHIVED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "client_checklists" (
  "id" TEXT NOT NULL,
  "enquiryId" UUID NOT NULL,
  "token" VARCHAR(80) NOT NULL,
  "status" "ChecklistStatus" NOT NULL DEFAULT 'PENDING',
  "businessName" VARCHAR(160),
  "ownerName" VARCHAR(120),
  "whatsapp" VARCHAR(40),
  "email" VARCHAR(254),
  "address" VARCHAR(300),
  "timings" TEXT,
  "socialLinks" TEXT,
  "about" TEXT,
  "offerings" TEXT,
  "needs" JSONB NOT NULL DEFAULT '[]',
  "addons" JSONB NOT NULL DEFAULT '[]',
  "paymentGateway" VARCHAR(40),
  "languages" VARCHAR(80),
  "domainHosting" TEXT,
  "budget" VARCHAR(80),
  "timeline" VARCHAR(120),
  "notes" TEXT,
  "uploads" JSONB NOT NULL DEFAULT '[]',
  "submittedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "client_checklists_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "client_checklists_enquiryId_key" ON "client_checklists" ("enquiryId");
CREATE UNIQUE INDEX IF NOT EXISTS "client_checklists_token_key" ON "client_checklists" ("token");
CREATE INDEX IF NOT EXISTS "client_checklists_enquiryId_idx" ON "client_checklists" ("enquiryId");

DO $$ BEGIN
  ALTER TABLE "client_checklists" ADD CONSTRAINT "client_checklists_enquiryId_fkey"
    FOREIGN KEY ("enquiryId") REFERENCES "customer_enquiries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
