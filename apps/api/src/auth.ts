import type { IncomingMessage } from "node:http";
import type { DatabaseClient } from "@aslam-studio/database";
import { digestSessionToken, parseCookies } from "./security.js";

export const SESSION_COOKIE = "aslam_session";
export const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

export type AuthContext = {
  userId: string;
  email: string | null;
  displayName: string;
  roles: string[];
  permissions: string[];
  employee: { id: string; employeeCode: string; kind: string; agentRole: string | null } | null;
};

export async function authenticate(database: DatabaseClient, request: IncomingMessage): Promise<AuthContext | null> {
  const token = parseCookies(request.headers.cookie)[SESSION_COOKIE];
  if (!token || token.length > 128) return null;
  const session = await database.authSession.findUnique({
    where: { tokenHash: digestSessionToken(token) },
    include: {
      user: {
        include: {
          roles: {
            include: {
              role: { include: { permissions: { include: { permission: true } } } }
            }
          },
          employeeProfile: true
        }
      }
    }
  });
  if (!session || session.revokedAt || session.expiresAt <= new Date() || session.user.status !== "ACTIVE") return null;
  return {
    userId: session.user.id,
    email: session.user.email,
    displayName: session.user.displayName,
    roles: session.user.roles.map((entry) => entry.role.key),
    permissions: session.user.roles.flatMap((entry) => entry.role.permissions.map((item) => item.permission.key)),
    employee: session.user.employeeProfile ? {
      id: session.user.employeeProfile.id,
      employeeCode: session.user.employeeProfile.employeeCode,
      kind: session.user.employeeProfile.kind,
      agentRole: session.user.employeeProfile.agentRole
    } : null
  };
}

export function requirePermission(auth: AuthContext | null, permission: string): boolean {
  return Boolean(auth && auth.permissions.includes(permission));
}

