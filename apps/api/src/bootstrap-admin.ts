import { createDatabaseClient } from "@aslam-studio/database";
import { hashPassword } from "./security.js";

async function main(): Promise<void> {
  const { DATABASE_URL, BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD, BOOTSTRAP_ADMIN_NAME } = process.env;
  if (!DATABASE_URL) throw new Error("DATABASE_URL is required.");

  const database = createDatabaseClient(DATABASE_URL);
  try {
    const skipExisting = process.env.BOOTSTRAP_ADMIN_SKIP_EXISTING === "1";

    // When re-deploying, an admin may already exist. In that case do not
    // require the bootstrap credentials and do not crash the start command.
    if (skipExisting) {
      const existingCeo = await database.user.findFirst({
        where: { roles: { some: { role: { key: "CEO" } } } },
        select: { id: true }
      });
      if (existingCeo) {
        process.stdout.write("Admin account already exists; skipping bootstrap.\n");
        return;
      }
    }

    if (!BOOTSTRAP_ADMIN_EMAIL || !BOOTSTRAP_ADMIN_PASSWORD || !BOOTSTRAP_ADMIN_NAME) {
      throw new Error("BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD and BOOTSTRAP_ADMIN_NAME are required.");
    }

    const email = BOOTSTRAP_ADMIN_EMAIL.trim().toLowerCase();
    if (!email.includes("@")) throw new Error("BOOTSTRAP_ADMIN_EMAIL must be valid.");

    const existing = await database.user.findUnique({ where: { email } });
    if (existing) {
      if (skipExisting) {
        process.stdout.write("Admin account already exists; skipping bootstrap.\n");
        return;
      }
      throw new Error("An account with this email already exists; bootstrap will not modify it.");
    }

    const role = await database.role.findUnique({ where: { key: "CEO" } });
    if (!role) throw new Error("CEO role is missing; apply database migrations first.");

    const passwordHash = await hashPassword(BOOTSTRAP_ADMIN_PASSWORD);
    const user = await database.$transaction(async (tx) => {
      const created = await tx.user.create({ data: { email, displayName: BOOTSTRAP_ADMIN_NAME.trim(), passwordHash } });
      await tx.userRole.create({ data: { userId: created.id, roleId: role.id } });
      await tx.auditEvent.create({ data: { actorType: "SYSTEM", action: "identity.bootstrap.created", entityType: "user", entityId: created.id, metadata: { role: "CEO" } } });
      return created;
    });
    process.stdout.write(`Created initial CEO account: ${user.email}\n`);
  } finally {
    await database.$disconnect();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : "Bootstrap failed."}\n`);
  process.exitCode = 1;
});