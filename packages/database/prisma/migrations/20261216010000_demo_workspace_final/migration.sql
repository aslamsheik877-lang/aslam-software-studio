-- Store the auto-generated final product HTML and its delivery time.
ALTER TABLE "demo_workspaces" ADD COLUMN IF NOT EXISTS "finalHtml" TEXT;
ALTER TABLE "demo_workspaces" ADD COLUMN IF NOT EXISTS "deliveredAt" TIMESTAMPTZ(3);
