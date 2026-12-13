import { z } from "zod";
import type { DatabaseClient } from "@aslam-studio/database";
import type { McpToolDefinition } from "./types.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const uuidSchema = z.string().regex(UUID_RE, "Must be a UUID.");
export const taskStatusSchema = z.enum(["BACKLOG","READY","QUEUED","IN_PROGRESS","BLOCKED","WAITING_APPROVAL","SUCCEEDED","FAILED","CANCELLED"]);

/**
 * Raw argument shapes. Strict schemas enforce the rules; the same shape is
 * advertised to clients as a loose object, so an unknown argument reaches our
 * handler and is rejected AND audited there (the SDK would reject it earlier,
 * before any audit row could be written).
 */
export const shapes: Record<string, Record<string, z.ZodTypeAny>> = {
  "company-status": {},
  "list-company-tasks": {
    status: taskStatusSchema.optional(),
    assignedToEmployeeId: uuidSchema.optional(),
    limit: z.number().int().min(1).max(100).default(25)
  },
  "get-task-details": { taskId: uuidSchema },
  "get-employee-status": { employeeId: uuidSchema },
  "get-demo-status": { enquiryId: uuidSchema },
  "create-task": {
    title: z.string().min(3).max(200),
    description: z.string().max(5000).optional(),
    priority: z.enum(["LOW","NORMAL","HIGH","URGENT"]).default("NORMAL"),
    idempotencyKey: z.string().min(8).max(128)
  },
  "update-task-status": {
    taskId: uuidSchema,
    status: taskStatusSchema,
    idempotencyKey: z.string().min(8).max(128)
  }
};

export const schemas = {
  companyStatus: z.strictObject(shapes["company-status"]!),
  listCompanyTasks: z.strictObject(shapes["list-company-tasks"]!),
  getTaskDetails: z.strictObject(shapes["get-task-details"]!),
  getEmployeeStatus: z.strictObject(shapes["get-employee-status"]!),
  getDemoStatus: z.strictObject(shapes["get-demo-status"]!),
  createTask: z.strictObject(shapes["create-task"]!),
  updateTaskStatus: z.strictObject(shapes["update-task-status"]!)
} as const;

export function inputSchemaFor(name: string): z.ZodTypeAny {
  const s = shapes[name];
  if (!s) throw new Error(`Unknown MCP tool schema: ${name}`);
  return z.strictObject(s);
}

/** Advertised to clients: same fields, extra fields allowed through so the handler can audit the rejection. */
export function advertisedSchemaFor(name: string): z.ZodTypeAny {
  const s = shapes[name];
  if (!s) throw new Error(`Unknown MCP tool schema: ${name}`);
  return z.looseObject(s);
}

function slimTask(t: { id: string; title: string; status: string; priority: string; assignedToEmployeeId: string | null; createdAt: Date; updatedAt: Date; projectId: string | null }) {
  return { id: t.id, title: t.title, status: t.status, priority: t.priority, assignedToEmployeeId: t.assignedToEmployeeId, projectId: t.projectId, createdAt: t.createdAt.toISOString(), updatedAt: t.updatedAt.toISOString() };
}

export function createReadTools(db: DatabaseClient): McpToolDefinition[] {
  return [
    {
      name: "company-status", title: "Company status", description: "Counts of tasks, employees and demos. Read-only.",
      effect: "READ_ONLY", permission: "mcp:read", requiresApprovalDefault: false,
      handler: async () => {
        const [tasksOpen, tasksInProgress, tasksFailed, aiEmployees, humanEmployees, demosReady, pendingApprovals] = await Promise.all([
          db.task.count({ where: { status: { in: ["BACKLOG","READY","QUEUED"] } } }),
          db.task.count({ where: { status: "IN_PROGRESS" } }),
          db.task.count({ where: { status: "FAILED" } }),
          db.employeeProfile.count({ where: { kind: "AI", status: "ACTIVE" } }),
          db.employeeProfile.count({ where: { kind: "HUMAN", status: "ACTIVE" } }),
          db.demoWorkspace.count({ where: { status: "READY" } }),
          db.approval.count({ where: { status: "PENDING" } })
        ]);
        return { tasksOpen, tasksInProgress, tasksFailed, aiEmployees, humanEmployees, demosReady, pendingApprovals, generatedAt: new Date().toISOString() };
      }
    },
    {
      name: "list-company-tasks", title: "List company tasks", description: "List tasks, optionally filtered by status or assignee. Read-only.",
      effect: "READ_ONLY", permission: "mcp:read", requiresApprovalDefault: false,
      handler: async (_p, args) => {
        const limit = typeof args.limit === "number" ? Math.min(100, Math.max(1, args.limit)) : 25;
        const where: Record<string, unknown> = {};
        if (typeof args.status === "string") where.status = args.status;
        if (typeof args.assignedToEmployeeId === "string") where.assignedToEmployeeId = args.assignedToEmployeeId;
        const tasks = await db.task.findMany({ where: where as never, orderBy: { createdAt: "desc" }, take: limit });
        return { tasks: tasks.map(slimTask), count: tasks.length };
      }
    },
    {
      name: "get-task-details", title: "Get task details", description: "One task with history and attempts summary. Read-only.",
      effect: "READ_ONLY", permission: "mcp:read", requiresApprovalDefault: false,
      handler: async (_p, args) => {
        const task = await db.task.findUnique({
          where: { id: String(args.taskId) },
          include: { assignedTo: true, statusHistory: { orderBy: { createdAt: "asc" }, take: 50 }, attempts: { orderBy: { attemptNumber: "asc" }, take: 20 }, approvals: true, project: true }
        });
        if (!task) return { error: "TASK_NOT_FOUND" };
        return {
          ...slimTask(task),
          description: task.description,
          project: task.project ? { id: task.project.id, code: task.project.code, name: task.project.name } : null,
          assignee: task.assignedTo ? { id: task.assignedTo.id, employeeCode: task.assignedTo.employeeCode, displayName: task.assignedTo.displayName, kind: task.assignedTo.kind } : null,
          statusHistory: task.statusHistory.map((h) => ({ fromStatus: h.fromStatus, toStatus: h.toStatus, note: h.note, createdAt: h.createdAt.toISOString() })),
          attempts: task.attempts.map((a) => ({ attemptNumber: a.attemptNumber, status: a.status, errorCode: a.errorCode, startedAt: a.startedAt.toISOString() })),
          approvals: task.approvals.map((a) => ({ status: a.status, reason: a.reason }))
        };
      }
    },
    {
      name: "get-employee-status", title: "Get employee status", description: "One employee with current task load. Read-only.",
      effect: "READ_ONLY", permission: "mcp:read", requiresApprovalDefault: false,
      handler: async (_p, args) => {
        const emp = await db.employeeProfile.findUnique({ where: { id: String(args.employeeId) }, include: { department: true } });
        if (!emp) return { error: "EMPLOYEE_NOT_FOUND" };
        const tasks = await db.task.findMany({ where: { assignedToEmployeeId: emp.id, status: { in: ["READY","QUEUED","IN_PROGRESS","BLOCKED"] } }, take: 50 });
        return {
          id: emp.id, employeeCode: emp.employeeCode, displayName: emp.displayName, jobTitle: emp.jobTitle,
          kind: emp.kind, status: emp.status, agentRole: emp.agentRole,
          department: emp.department ? { id: emp.department.id, name: emp.department.name, slug: emp.department.slug } : null,
          openTasks: tasks.length, openTaskTitles: tasks.map((t) => ({ id: t.id, title: t.title, status: t.status }))
        };
      }
    },
    {
      name: "get-demo-status", title: "Get demo status", description: "Demo workspaces for one enquiry. Read-only.",
      effect: "READ_ONLY", permission: "mcp:read", requiresApprovalDefault: false,
      handler: async (_p, args) => {
        const demos = await db.demoWorkspace.findMany({
          where: { enquiryId: String(args.enquiryId) }, orderBy: { revision: "desc" }, take: 20
        });
        return { enquiryId: args.enquiryId, demos: demos.map((d) => ({ id: d.id, revision: d.revision, status: d.status, name: d.name, environmentKey: d.environmentKey, previewUrl: d.previewUrl, expiresAt: d.expiresAt.toISOString() })), count: demos.length };
      }
    }
  ];
}

/** Write tools: only called when grant.requiresApproval=true AND an approved McpWriteApproval exists. */
export function createWriteTools(db: DatabaseClient): McpToolDefinition[] {
  return [
    {
      name: "create-task", title: "Create task", description: "Create a company task. Requires approval and an idempotency key.",
      effect: "WRITE", permission: "mcp:write:request", requiresApprovalDefault: true,
      handler: async (principal, args) => {
        const idem = String(args.idempotencyKey);
        const existing = await db.task.findUnique({ where: { idempotencyKey: idem } });
        if (existing) return { task: slimTask(existing), deduplicated: true };
        const task = await db.task.create({
          data: {
            title: String(args.title),
            description: typeof args.description === "string" ? args.description : null,
            priority: (args.priority as never) ?? "NORMAL",
            status: "BACKLOG",
            idempotencyKey: idem,
            ...(principal.employeeId ? { assignedToEmployeeId: principal.employeeId } : {})
          }
        });
        return { task: slimTask(task), deduplicated: false };
      }
    },
    {
      name: "update-task-status", title: "Update task status", description: "Change a task status. Requires approval and an idempotency key.",
      effect: "WRITE", permission: "mcp:write:request", requiresApprovalDefault: true,
      handler: async (_principal, args) => {
        const task = await db.task.findUnique({ where: { id: String(args.taskId) } });
        if (!task) return { error: "TASK_NOT_FOUND" };
        const updated = await db.task.update({ where: { id: task.id }, data: { status: args.status as never } });
        await db.taskStatusHistory.create({ data: { taskId: task.id, fromStatus: task.status, toStatus: args.status as never, note: `mcp:${String(args.idempotencyKey)}` } });
        return { task: slimTask(updated) };
      }
    }
  ];
}
