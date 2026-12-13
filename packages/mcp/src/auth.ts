import { createHash, timingSafeEqual } from "node:crypto";
import type { DatabaseClient } from "@aslam-studio/database";
import type { McpPrincipal } from "./types.js";

export function hashMcpToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function extractBearerToken(header: string | string[] | undefined): string | null {
  if (!header || Array.isArray(header)) return null;
  const m = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!m) return null;
  const token = m[1]!.trim();
  if (token.length < 32 || token.length > 256) return null;
  return token;
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a); const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/**
 * Fail-closed principal resolution.
 * Chain: bearer token -> McpClient (DB, hashed) -> optional AI EmployeeProfile -> that user's Role -> Permission.
 * Grants come from DB only. Unknown/expired/revoked/inactive token = null.
 * Note: McpClient has no expiry column, so expiry is status-based (ACTIVE only).
 */
export async function authenticateMcpToken(database: DatabaseClient, token: string): Promise<McpPrincipal | null> {
  const hash = hashMcpToken(token);
  const client = await database.mcpClient.findUnique({
    where: { tokenHash: hash },
    include: {
      grants: { where: { enabled: true } },
      employee: {
        include: {
          user: {
            include: {
              roles: {
                include: {
                  role: {
                    include: {
                      permissions: { include: { permission: true } }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  });
  if (!client || client.status !== "ACTIVE" || !safeEqual(client.tokenHash, hash)) return null;
  const user = client.employee?.user ?? null;
  const roles = user ? user.roles.map((r) => r.role.key) : [];
  const permissions = user ? user.roles.flatMap((r) => r.role.permissions.map((p) => p.permission.key)) : [];
  // A client with no linked employee may still be granted mcp:read explicitly via grant + permission fallback below.
  return {
    clientId: client.id,
    clientSlug: client.slug,
    employeeId: client.employeeId,
    agentRole: client.employee?.agentRole ?? null,
    userId: user?.id ?? null,
    roles, permissions,
    grants: client.grants.map((g) => ({ toolName: g.toolName, requiresApproval: g.requiresApproval }))
  };
}

export function hasGrant(principal: McpPrincipal, toolName: string): { toolName: string; requiresApproval: boolean } | null {
  return principal.grants.find((g) => g.toolName === toolName) ?? null;
}
export function hasPermission(principal: McpPrincipal, permission: string): boolean {
  return principal.permissions.includes(permission) || principal.permissions.includes("mcp:read") && permission === "mcp:read";
}
/** Read tools need a DB grant AND (mcp:read permission OR no linked user but grant exists).
 *  Grants in DB are the source of truth; permission is defence-in-depth when a user is linked. */
export function canUseReadTool(principal: McpPrincipal, toolName: string, permission: string): boolean {
  const grant = hasGrant(principal, toolName);
  if (!grant) return false;
  if (grant.requiresApproval) return false;
  if (principal.userId && !principal.permissions.includes(permission) && !principal.permissions.includes("mcp:read")) return false;
  return true;
}
