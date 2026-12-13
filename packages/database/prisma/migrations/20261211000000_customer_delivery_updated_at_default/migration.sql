-- Align the live database with schema.prisma: customer_delivery_packages.updatedAt
-- has @updatedAt in Prisma but no database default. The earlier migration gave it
-- DEFAULT CURRENT_TIMESTAMP, which made `prisma migrate diff --exit-code` fail.
ALTER TABLE "customer_delivery_packages" ALTER COLUMN "updatedAt" DROP DEFAULT;
