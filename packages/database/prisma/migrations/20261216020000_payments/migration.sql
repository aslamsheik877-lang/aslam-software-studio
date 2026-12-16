-- Razorpay payment links and payment status per customer enquiry.
DO $$ BEGIN
  CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'PAID', 'FAILED', 'CANCELLED', 'REFUNDED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "payments" (
  "id" TEXT NOT NULL,
  "enquiryId" UUID NOT NULL,
  "provider" VARCHAR(40) NOT NULL DEFAULT 'RAZORPAY',
  "kind" VARCHAR(40) NOT NULL DEFAULT 'FULL',
  "description" VARCHAR(240) NOT NULL,
  "amount" DECIMAL(12, 2) NOT NULL,
  "currency" VARCHAR(8) NOT NULL DEFAULT 'INR',
  "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
  "providerPaymentLinkId" VARCHAR(120),
  "paymentLinkUrl" VARCHAR(2048),
  "providerPaymentId" VARCHAR(120),
  "paidAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "payments_providerPaymentLinkId_key" ON "payments" ("providerPaymentLinkId");
CREATE INDEX IF NOT EXISTS "payments_enquiryId_createdAt_idx" ON "payments" ("enquiryId", "createdAt");

DO $$ BEGIN
  ALTER TABLE "payments" ADD CONSTRAINT "payments_enquiryId_fkey"
    FOREIGN KEY ("enquiryId") REFERENCES "customer_enquiries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
