import type { HandlerContext } from "./health.js";
import { handleHealth } from "./health.js";
import { handleLogin, handleLogout, handleMe } from "./auth.js";
import { handlePublicCustomerEnquiry, handleListEnquiries, handleEnquiryStatus, handleEnquiryMessages } from "./enquiries.js";
import { handleRequirements } from "./requirements.js";
import { handleQuotationCollection, handleQuotationStatus } from "./quotations.js";
import { handleDemoCollection, handleDemoSingle } from "./demos.js";
import { handleIdentities, handleCreateUser } from "./identity.js";
import { handleTaskCreate, handleTaskList, handleTaskDetail, handleTaskStatus, handleTaskApprovalRequest, handleTaskApprovalDecision } from "./tasks.js";
import { handleDashboardOverview, handleEmployees, handleQuickControlCreate, handleQuickControlList, handleDeliveryCreate, handleDeliveryPublic, handleDeliveryMark } from "./dashboard.js";
import { handleAuditList, handleMcpApprovals } from "./mcp.js";
import { handleWhatsAppWebhook } from "../whatsapp-webhook.js";
import { handleSchedulerRun } from "./internal.js";

export type { HandlerContext } from "./health.js";
export type RouteHandler = (ctx: HandlerContext) => Promise<boolean>;

// Order matters: preserve old server.ts matching order.
// Pre-auth handlers run first; the caller authenticates only if none matched.
export const preAuthRoutes: Array<{ method: string; pattern: string; permission: string; handler: RouteHandler }> = [
  { method: "GET", pattern: "/health", permission: "public", handler: handleHealth },
  { method: "POST", pattern: "/internal/scheduler/run", permission: "public (scheduler token)", handler: handleSchedulerRun },
  { method: "POST", pattern: "/auth/login", permission: "public", handler: handleLogin },
  { method: "POST", pattern: "/auth/logout", permission: "public", handler: handleLogout },
  { method: "POST", pattern: "/public/customer-enquiries", permission: "public", handler: handlePublicCustomerEnquiry },
  { method: "GET|POST", pattern: "/public/whatsapp/webhook", permission: "public (HMAC)", handler: handleWhatsAppWebhook },
  { method: "GET|POST", pattern: "/public/delivery/:token", permission: "public (token)", handler: handleDeliveryPublic },
];

export const routes: Array<{ method: string; pattern: string; permission: string; handler: RouteHandler }> = [
  { method: "GET", pattern: "/auth/me", permission: "authenticated", handler: handleMe },
  { method: "GET", pattern: "/admin/customer-enquiries", permission: "customer-enquiry:read", handler: handleListEnquiries },
  { method: "PATCH", pattern: "/admin/customer-enquiries/:id/status", permission: "customer-enquiry:manage", handler: handleEnquiryStatus },
  { method: "GET|POST", pattern: "/admin/customer-enquiries/:id/messages", permission: "customer-enquiry:read|manage", handler: handleEnquiryMessages },
  { method: "GET|POST", pattern: "/admin/customer-enquiries/:id/requirements", permission: "customer-requirements:read|manage", handler: handleRequirements },
  { method: "GET|POST", pattern: "/admin/customer-enquiries/:id/quotations", permission: "quotation:read|manage", handler: handleQuotationCollection },
  { method: "PATCH", pattern: "/admin/quotations/:id/status", permission: "quotation:approve|manage", handler: handleQuotationStatus },
  { method: "GET|POST", pattern: "/admin/customer-enquiries/:id/demos", permission: "customer-requirements:read|manage", handler: handleDemoCollection },
  { method: "PATCH", pattern: "/admin/demos/:id", permission: "customer-requirements:manage", handler: handleDemoSingle },
  { method: "GET", pattern: "/admin/identities", permission: "identity:read", handler: handleIdentities },
  { method: "POST", pattern: "/admin/users", permission: "identity:manage", handler: handleCreateUser },
  { method: "POST", pattern: "/tasks", permission: "task:create", handler: handleTaskCreate },
  { method: "GET", pattern: "/tasks", permission: "task:read", handler: handleTaskList },
  { method: "GET", pattern: "/tasks/:id", permission: "task:read", handler: handleTaskDetail },
  { method: "PATCH", pattern: "/tasks/:id/status", permission: "task:update", handler: handleTaskStatus },
  { method: "POST", pattern: "/tasks/approvals", permission: "task:approve", handler: handleTaskApprovalRequest },
  { method: "POST", pattern: "/tasks/approvals/:id/decision", permission: "task:approve", handler: handleTaskApprovalDecision },
  { method: "GET", pattern: "/dashboard/overview", permission: "dashboard:read", handler: handleDashboardOverview },
  { method: "GET", pattern: "/employees", permission: "employee:read", handler: handleEmployees },
  { method: "POST", pattern: "/quick-controls", permission: "quick-control:execute", handler: handleQuickControlCreate },
  { method: "GET", pattern: "/quick-controls", permission: "quick-control:read", handler: handleQuickControlList },
  { method: "GET|POST", pattern: "/admin/customer-enquiries/:id/delivery-packages", permission: "delivery:read|manage", handler: handleDeliveryCreate },
  { method: "POST", pattern: "/admin/delivery-packages/:id/mark-delivered", permission: "delivery:manage", handler: handleDeliveryMark },
  { method: "GET", pattern: "/audit", permission: "audit:read", handler: handleAuditList },
  { method: "GET|POST", pattern: "/mcp-approvals", permission: "mcp:approve", handler: handleMcpApprovals },
];
