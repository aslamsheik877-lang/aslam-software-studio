-- Store the auto-generated single-file HTML demo for a live preview link.
ALTER TABLE "demo_workspaces" ADD COLUMN IF NOT EXISTS "demoHtml" TEXT;
