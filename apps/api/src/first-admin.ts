/**
 * First-admin bootstrap for hosts with no shell (Render Free).
 *
 * If BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD and BOOTSTRAP_ADMIN_NAME
 * are all set AND the database has no user yet, the API creates the CEO
 * account at startup. It then logs the email (never the password).
 *
 * Safety rules:
 * - It never modifies or overwrites an existing account.
 * - It does nothing when any variable is missing.
 * - It does nothing when at least one user already exists.
 * - The password must contain 12 or more characters (hashPassword enforces it).
 *
 * Remove the three variables after the first successful boot.
 */
import type { DatabaseClient } from "@aslam-studio/database";
import { hashPassword } from "./security.js";

export type FirstAdminResult =
  | { status: "disabled" }
  | { status: "skipped"; reason: "users-exist" }
  | { status: "invalid"; reason: string }
  | { status: "created"; email: string };

export async function ensureFirstAdmin(
  database: DatabaseClient,
  env: NodeJS.ProcessEnv = process.env
): Promise<FirstAdminResult> {
  const email = env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase() ?? "";
  const password = env.BOOTSTRAP_ADMIN_PASSWORD ?? "";
  const displayName = env.BOOTSTRAP_ADMIN_NAME?.trim() ?? "";
  if (!email || !password || !displayName) return { status: "disabled" };

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return { status: "invalid", reason: "BOOTSTRAP_ADMIN_EMAIL must be a valid email address." };
  }
  if (displayName.length > 120) {
    return { status: "invalid", reason: "BOOTSTRAP_ADMIN_NAME must contain 120 characters or fewer." };
  }
  if (password.length < 12 || password.length > 256) {
    return { status: "invalid", reason: "BOOTSTRAP_ADMIN_PASSWORD must contain 12-256 characters." };
  }

  const userCount = await database.user.count();
  if (userCount > 0) return { status: "skipped", reason: "users-exist" };

  const role = await database.role.findUnique({ where: { key: "CEO" }, select: { id: true } });
  if (!role) {
    return { status: "invalid", reason: "CEO role is missing; apply database migrations first." };
  }

  const passwordHash = await hashPassword(password);
  const created = await database.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: { email, displayName, passwordHash },
      select: { id: true, email: true }
    });
    await tx.userRole.create({ data: { userId: user.id, roleId: role.id } });
    await tx.auditEvent.create({
      data: {
        actorType: "SYSTEM",
        action: "identity.bootstrap.created",
        entityType: "user",
        entityId: user.id,
        metadata: { role: "CEO", source: "startup-bootstrap" }
      }
    });
    return user;
  });

  return { status: "created", email: created.email ?? email };
}
