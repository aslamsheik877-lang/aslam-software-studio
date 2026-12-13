import type { DatabaseClient } from "@aslam-studio/database";

export type McpPrincipal = {
  clientId: string;
  clientSlug: string;
  employeeId: string | null;
  agentRole: string | null;
  userId: string | null;
  roles: string[];
  permissions: string[];
  grants: Array<{ toolName: string; requiresApproval: boolean }>;
};

export type ToolEffect = "READ_ONLY" | "WRITE";

export type McpToolDefinition = {
  name: string;
  title: string;
  description: string;
  effect: ToolEffect;
  permission: string;
  requiresApprovalDefault: boolean;
  handler: (principal: McpPrincipal, args: Record<string, unknown>, ctx: { requestId: string; signal?: AbortSignal }) => Promise<unknown>;
};

export type McpRateLimiter = {
  tryAcquire: (clientId: string) => boolean;
  tryEnter: () => boolean;
  leave: () => void;
};

export type McpDeps = {
  database: DatabaseClient;
  rateLimitPerMinute?: number;
  maxConcurrent?: number;
  timeoutMs?: number;
  limiter?: McpRateLimiter;
  now?: () => Date;
};
