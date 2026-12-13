export const CODING_AGENT_ROLES = [
  "PROJECT_ARCHITECT",
  "FRONTEND_DEVELOPER",
  "BACKEND_DEVELOPER",
  "MOBILE_DEVELOPER",
  "QA_TESTER",
  "BUG_FIXER",
  "BUILD_RELEASE_ENGINEER"
] as const;

export type CodingAgentRole = (typeof CODING_AGENT_ROLES)[number];
export type ImplementationRole = "FRONTEND_DEVELOPER" | "BACKEND_DEVELOPER" | "MOBILE_DEVELOPER";
export type AgentPermission =
  | "task:read"
  | "task:plan"
  | "repo:read"
  | "repo:write:scoped"
  | "test:write"
  | "test:review"
  | "build:run"
  | "release:prepare";

export interface CodingAgentProfile {
  agentId: string;
  role: CodingAgentRole;
  employeeName: string;
  existingDesignation: string;
  specialty: string;
  permissions: readonly AgentPermission[];
  toolAllowlist: readonly string[];
  writablePathPrefixes: readonly string[];
}

const profiles: readonly CodingAgentProfile[] = [
  {
    agentId: "agent-project-architect",
    role: "PROJECT_ARCHITECT",
    employeeName: "Vikram Patel",
    existingDesignation: "Lead Software Engineer",
    specialty: "Architecture, decomposition and technical acceptance criteria",
    permissions: ["task:read", "task:plan", "repo:read"],
    toolAllowlist: ["repository.read", "task.plan", "provider.generate", "mcp.read"],
    writablePathPrefixes: []
  },
  {
    agentId: "agent-frontend-developer",
    role: "FRONTEND_DEVELOPER",
    employeeName: "James Mitchell",
    existingDesignation: "Frontend Developer",
    specialty: "Web UI and accessible frontend implementation",
    permissions: ["task:read", "repo:read", "repo:write:scoped"],
    toolAllowlist: ["repository.read", "repository.write.scoped", "test.run", "provider.generate", "mcp.read"],
    writablePathPrefixes: ["apps/web/", "packages/shared/"]
  },
  {
    agentId: "agent-backend-developer",
    role: "BACKEND_DEVELOPER",
    employeeName: "Aditya Rao",
    existingDesignation: "Backend Developer",
    specialty: "API and backend service implementation",
    permissions: ["task:read", "repo:read", "repo:write:scoped"],
    toolAllowlist: ["repository.read", "repository.write.scoped", "test.run", "provider.generate", "mcp.read"],
    writablePathPrefixes: ["apps/api/", "packages/shared/"]
  },
  {
    agentId: "agent-mobile-developer",
    role: "MOBILE_DEVELOPER",
    employeeName: "Lucas Reed",
    existingDesignation: "Mobile App Developer",
    specialty: "Mobile application implementation",
    permissions: ["task:read", "repo:read", "repo:write:scoped"],
    toolAllowlist: ["repository.read", "repository.write.scoped", "test.run", "mobile.build", "provider.generate", "mcp.read"],
    writablePathPrefixes: ["apps/mobile/", "packages/shared/"]
  },
  {
    agentId: "agent-qa-tester",
    role: "QA_TESTER",
    employeeName: "Benjamin Lee",
    existingDesignation: "Software Tester",
    specialty: "Independent test design, execution and acceptance review",
    permissions: ["task:read", "repo:read", "test:write", "test:review"],
    toolAllowlist: ["repository.read", "test.run", "test.write.scoped", "provider.generate", "mcp.read"],
    writablePathPrefixes: ["tests/"]
  },
  {
    agentId: "agent-bug-fixer",
    role: "BUG_FIXER",
    employeeName: "Karan Mehta",
    existingDesignation: "Database & SQL Engineer",
    specialty: "Scoped defect diagnosis and database/SQL remediation",
    permissions: ["task:read", "repo:read", "repo:write:scoped"],
    toolAllowlist: ["repository.read", "repository.write.scoped", "test.run", "provider.generate", "mcp.read"],
    writablePathPrefixes: ["packages/", "apps/"]
  },
  {
    agentId: "agent-build-release",
    role: "BUILD_RELEASE_ENGINEER",
    employeeName: "David Foster",
    existingDesignation: "Excel & Automation Specialist",
    specialty: "Build automation and release preparation; no publishing authority",
    permissions: ["task:read", "repo:read", "build:run", "release:prepare"],
    toolAllowlist: ["repository.read", "build.run", "release.prepare", "provider.generate", "mcp.read"],
    writablePathPrefixes: []
  }
];

export const CODING_AGENTS: readonly CodingAgentProfile[] = profiles;

export function getCodingAgent(role: CodingAgentRole): CodingAgentProfile {
  const profile = CODING_AGENTS.find((candidate) => candidate.role === role);
  if (!profile) throw new Error(`No coding agent is registered for role ${role}.`);
  return profile;
}

function isSafeRepositoryPath(path: string): boolean {
  if (path.length === 0 || path.startsWith("/") || path.includes("\\") || path.includes("\0")) return false;
  const segments = path.split("/");
  return segments.every((segment) => segment.length > 0 && segment !== "." && segment !== "..");
}

function isWithinScope(path: string, allowedPaths: readonly string[]): boolean {
  return allowedPaths.some((allowed) => {
    const normalized = allowed.endsWith("/") ? allowed : allowed;
    return path === normalized || path.startsWith(normalized.endsWith("/") ? normalized : `${normalized}/`);
  });
}

function isTestPath(path: string): boolean {
  return path.startsWith("tests/") ||
    /(^|\/)(test|tests)\//.test(path) ||
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(path);
}

export function canAgentReadPath(profile: CodingAgentProfile, path: string): boolean {
  if (!isSafeRepositoryPath(path) || !profile.permissions.includes("repo:read")) return false;
  const lower = path.toLowerCase();
  const segments = lower.split("/");
  const sensitiveSegment = segments.some((segment) =>
    segment === ".env" ||
    (segment.startsWith(".env.") && segment !== ".env.example" && segment !== ".env.template") ||
    segment === "secret" ||
    segment === "secrets" ||
    segment === "credentials" ||
    segment === "id_rsa" ||
    segment === "id_ed25519" ||
    segment.endsWith(".pem") ||
    segment.endsWith(".key") ||
    segment.endsWith(".p12") ||
    segment.endsWith(".pfx")
  );
  if (sensitiveSegment) return false;
  return true;
}

export function canAgentWritePath(
  profile: CodingAgentProfile,
  path: string,
  taskAllowedPaths: readonly string[] = []
): boolean {
  if (!isSafeRepositoryPath(path)) return false;
  if (profile.role === "QA_TESTER") {
    return profile.permissions.includes("test:write") &&
      isTestPath(path) &&
      isWithinScope(path, taskAllowedPaths);
  }
  if (profile.role === "BUG_FIXER") {
    return profile.permissions.includes("repo:write:scoped") &&
      profile.writablePathPrefixes.some((prefix) => path.startsWith(prefix)) &&
      isWithinScope(path, taskAllowedPaths);
  }
  if (!profile.permissions.includes("repo:write:scoped")) return false;
  return profile.writablePathPrefixes.some((prefix) => path.startsWith(prefix)) &&
    isWithinScope(path, taskAllowedPaths);
}

export function canAgentUseTool(profile: CodingAgentProfile, toolId: string): boolean {
  return profile.toolAllowlist.includes(toolId);
}

/** Pre-execution authorization gate for provider/tool adapters. */
export function authorizeAgentToolCall(
  profile: CodingAgentProfile,
  toolId: string,
  path?: string,
  taskAllowedPaths: readonly string[] = []
): boolean {
  if (!canAgentUseTool(profile, toolId)) return false;

  if (toolId === "repository.read") {
    return typeof path === "string" &&
      canAgentReadPath(profile, path) &&
      isWithinScope(path, taskAllowedPaths);
  }
  if (toolId === "repository.write.scoped" || toolId === "test.write.scoped") {
    return typeof path === "string" && canAgentWritePath(profile, path, taskAllowedPaths);
  }
  if (toolId === "task.plan") return profile.role === "PROJECT_ARCHITECT";
  if (toolId === "build.run" || toolId === "release.prepare") {
    return profile.role === "BUILD_RELEASE_ENGINEER" && path === undefined;
  }
  if (toolId === "mobile.build") return profile.role === "MOBILE_DEVELOPER" && path === undefined;
  // Provider generation (Step 4): any coding-agent role may generate, but only
  // through the adapter gates (allowlist, budget, timeout). No path involved.
  if (toolId === "provider.generate") return path === undefined;
  // MCP (Step 5/6): read-only company data needs task:read. Writes are not in any
  // profile allowlist, so an AI employee cannot write through MCP at all.
  if (toolId === "mcp.read") return path === undefined && profile.permissions.includes("task:read");
  if (toolId === "mcp.write") return path === undefined && profile.permissions.includes("repo:write:scoped");
  if (toolId === "test.run") {
    return typeof path === "string" &&
      canAgentReadPath(profile, path) &&
      isWithinScope(path, taskAllowedPaths);
  }
  return false;
}

export interface AgentTaskContract {
  taskId: string;
  title: string;
  objective: string;
  implementationRole: ImplementationRole;
  sourcePaths: readonly string[];
  testPaths: readonly string[];
  acceptanceCriteria: readonly string[];
  outOfScope: readonly string[];
  maxSteps: number;
  maxRuntimeMs: number;
  maxBudgetUsd: number;
  requiresHumanApproval: boolean;
}

export interface AgentWorkResult {
  agentId: string;
  role: CodingAgentRole;
  status: "COMPLETED" | "BLOCKED";
  summary: string;
  changedPaths: readonly string[];
  findings: readonly string[];
  acceptancePassed: boolean;
  costUsd: number;
}

export interface AgentExecutionInput {
  task: AgentTaskContract;
  agent: CodingAgentProfile;
  previousResults: readonly AgentWorkResult[];
  signal: AbortSignal;
}

export type AgentExecutor = (input: AgentExecutionInput) => Promise<AgentWorkResult>;

export type DevelopmentWorkflowStatus = "READY_FOR_HUMAN_APPROVAL" | "BLOCKED";

export interface DevelopmentWorkflowResult {
  taskId: string;
  status: DevelopmentWorkflowStatus;
  stepsExecuted: number;
  handoffs: number;
  results: readonly AgentWorkResult[];
  blocker?: string;
}

export type AgentExecutors = Partial<Record<CodingAgentRole, AgentExecutor>>;

export function validateAgentTaskContract(task: AgentTaskContract): void {
  if (!/^[a-zA-Z0-9_-]{8,128}$/.test(task.taskId)) throw new Error("taskId must be 8-128 safe characters.");
  if (task.title.trim().length === 0 || task.objective.trim().length === 0) {
    throw new Error("Task title and objective are required.");
  }
  if (task.sourcePaths.length === 0 || task.testPaths.length === 0) {
    throw new Error("Explicit sourcePaths and testPaths are required.");
  }
  if (task.acceptanceCriteria.length === 0 || task.acceptanceCriteria.some((item) => item.trim().length === 0)) {
    throw new Error("At least one non-empty acceptance criterion is required.");
  }
  if (task.outOfScope.length === 0 || task.outOfScope.some((item) => item.trim().length === 0)) {
    throw new Error("Explicit out-of-scope boundaries are required.");
  }
  if (!Number.isInteger(task.maxSteps) || task.maxSteps < 4 || task.maxSteps > 12) {
    throw new Error("maxSteps must be an integer between 4 and 12.");
  }
  if (!Number.isInteger(task.maxRuntimeMs) || task.maxRuntimeMs < 1_000 || task.maxRuntimeMs > 900_000) {
    throw new Error("maxRuntimeMs must be between 1 second and 15 minutes.");
  }
  if (!Number.isFinite(task.maxBudgetUsd) || task.maxBudgetUsd < 0) {
    throw new Error("maxBudgetUsd must be a finite non-negative number.");
  }
  if (task.requiresHumanApproval !== true) {
    throw new Error("Human approval is mandatory before release or delivery.");
  }

  const implementer = getCodingAgent(task.implementationRole);
  for (const path of task.sourcePaths) {
    if (!canAgentWritePath(implementer, path, [path])) {
      throw new Error(`Implementation role ${implementer.role} cannot write source path ${path}.`);
    }
  }
  const qa = getCodingAgent("QA_TESTER");
  for (const path of task.testPaths) {
    if (!canAgentWritePath(qa, path, [path])) {
      throw new Error(`QA role cannot write test path ${path}.`);
    }
  }
}

function validateAgentResult(
  profile: CodingAgentProfile,
  result: AgentWorkResult,
  allowedPaths: readonly string[]
): void {
  if (result.agentId !== profile.agentId || result.role !== profile.role) {
    throw new Error(`Executor identity mismatch for role ${profile.role}.`);
  }
  if (result.summary.trim().length === 0) throw new Error(`Agent ${profile.role} returned an empty summary.`);
  for (const path of result.changedPaths) {
    if (!canAgentWritePath(profile, path, allowedPaths)) {
      throw new Error(`Agent ${profile.role} attempted an out-of-scope write: ${path}`);
    }
  }
}

export async function runDevelopmentWorkflow(
  task: AgentTaskContract,
  executors: AgentExecutors
): Promise<DevelopmentWorkflowResult> {
  validateAgentTaskContract(task);
  const results: AgentWorkResult[] = [];
  const deadline = Date.now() + task.maxRuntimeMs;

  const execute = async (role: CodingAgentRole, allowedPaths: readonly string[] = []): Promise<AgentWorkResult> => {
    if (results.length >= task.maxSteps) throw new Error("Maximum workflow step count exceeded.");
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) throw new Error("Development workflow exceeded its maximum runtime.");
    const profile = getCodingAgent(role);
    const executor = executors[role];
    if (!executor) throw new Error(`No executor adapter is configured for role ${role}.`);

    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => {
          reject(new Error(`Agent ${role} exceeded the remaining workflow runtime.`));
          controller.abort();
        }, remainingMs);
      });
      const result = await Promise.race([
        executor({ task, agent: profile, previousResults: [...results], signal: controller.signal }),
        timeoutPromise
      ]);
      validateAgentResult(profile, result, allowedPaths);
      if (!Number.isFinite(result.costUsd) || result.costUsd < 0) {
        throw new Error(`Agent ${role} reported an invalid cost.`);
      }
      const totalCost = results.reduce((sum, item) => sum + item.costUsd, 0) + result.costUsd;
      if (totalCost > task.maxBudgetUsd) throw new Error("Development workflow exceeded its approved budget.");
      results.push(result);
      return result;
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  };

  const architect = await execute("PROJECT_ARCHITECT");
  if (architect.status !== "COMPLETED" || !architect.acceptancePassed) {
    return {
      taskId: task.taskId, status: "BLOCKED", stepsExecuted: results.length,
      handoffs: Math.max(0, results.length - 1), results, blocker: "Project architecture plan was not accepted."
    };
  }

  const implementation = await execute(task.implementationRole, task.sourcePaths);
  if (implementation.status !== "COMPLETED" || !implementation.acceptancePassed) {
    return {
      taskId: task.taskId, status: "BLOCKED", stepsExecuted: results.length,
      handoffs: Math.max(0, results.length - 1), results, blocker: "Implementation did not meet its own completion criteria."
    };
  }

  const qaProfile = getCodingAgent("QA_TESTER");
  if (qaProfile.agentId === implementation.agentId) throw new Error("Independent QA cannot review its own implementation.");
  let qa = await execute("QA_TESTER", task.testPaths);
  if (qa.agentId === implementation.agentId) throw new Error("Independent QA cannot review its own implementation.");

  if (qa.status !== "COMPLETED" || !qa.acceptancePassed) {
    const bugFixer = getCodingAgent("BUG_FIXER");
    if (bugFixer.agentId === qa.agentId || bugFixer.agentId === implementation.agentId) {
      throw new Error("Bug fixer and reviewer must be independent of the original implementer.");
    }
    const fix = await execute("BUG_FIXER", task.sourcePaths);
    if (fix.status !== "COMPLETED" || !fix.acceptancePassed) {
      return {
        taskId: task.taskId, status: "BLOCKED", stepsExecuted: results.length,
        handoffs: Math.max(0, results.length - 1), results, blocker: "Bug-fix handoff did not complete."
      };
    }
    qa = await execute("QA_TESTER", task.testPaths);
    if (qa.agentId === fix.agentId || qa.agentId === implementation.agentId) {
      throw new Error("QA must independently review both implementation and bug-fix work.");
    }
    if (qa.status !== "COMPLETED" || !qa.acceptancePassed) {
      return {
        taskId: task.taskId, status: "BLOCKED", stepsExecuted: results.length,
        handoffs: Math.max(0, results.length - 1), results, blocker: "Independent QA did not approve the corrected implementation."
      };
    }
  }

  const release = await execute("BUILD_RELEASE_ENGINEER");
  if (release.changedPaths.length > 0) {
    throw new Error("Build & Release may prepare build evidence but cannot change repository files in this workflow.");
  }
  if (release.status !== "COMPLETED" || !release.acceptancePassed) {
    return {
      taskId: task.taskId, status: "BLOCKED", stepsExecuted: results.length,
      handoffs: Math.max(0, results.length - 1), results, blocker: "Build verification did not pass."
    };
  }

  return {
    taskId: task.taskId,
    status: "READY_FOR_HUMAN_APPROVAL",
    stepsExecuted: results.length,
    handoffs: Math.max(0, results.length - 1),
    results
  };
}
