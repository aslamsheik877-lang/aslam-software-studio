-- Add DemoWorkspace foreign keys only after customer requirements and quotations exist.
ALTER TABLE "demo_workspaces"
  ADD CONSTRAINT "demo_workspaces_enquiryId_fkey"
  FOREIGN KEY ("enquiryId") REFERENCES "customer_enquiries"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "demo_workspaces"
  ADD CONSTRAINT "demo_workspaces_requirementId_fkey"
  FOREIGN KEY ("requirementId") REFERENCES "customer_requirements"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "demo_workspaces"
  ADD CONSTRAINT "demo_workspaces_createdByUserId_fkey"
  FOREIGN KEY ("createdByUserId") REFERENCES "users"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "demo_workspaces"
  ADD CONSTRAINT "demo_workspaces_previousDemoId_fkey"
  FOREIGN KEY ("previousDemoId") REFERENCES "demo_workspaces"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
