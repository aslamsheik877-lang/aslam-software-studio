#!/usr/bin/env node
/**
 * Create an MCP client token securely.
 * The token is printed ONCE to stdout. Only its SHA-256 hash is stored in the database.
 * Usage: DATABASE_URL=... node packages/mcp/scripts/create-client.mjs <slug> <name> [tool,tool,...]
 * Default tools are the 5 read-only tools. Write tools must be added explicitly.
 */
import { createHash, randomBytes } from "node:crypto";
import { createDatabaseClient } from "@aslam-studio/database";

const READ_TOOLS = ["company-status", "list-company-tasks", "get-task-details", "get-employee-status", "get-demo-status"];
const [slug, name, toolArg] = process.argv.slice(2);
if (!slug || !name) {
  process.stderr.write("Usage: node packages/mcp/scripts/create-client.mjs <slug> <name> [tool,tool,...]\n");
  process.exit(2);
}
if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(slug)) {
  process.stderr.write("slug must be 2-41 chars of a-z, 0-9 and '-'\n");
  process.exit(2);
}
const tools = toolArg ? toolArg.split(",").map((s) => s.trim()).filter(Boolean) : READ_TOOLS;
const connectionString = process.env.DATABASE_URL;
if (!connectionString) { process.stderr.write("DATABASE_URL is required.\n"); process.exit(2); }

const token = randomBytes(32).toString("base64url");
const tokenHash = createHash("sha256").update(token, "utf8").digest("hex");
const db = createDatabaseClient(connectionString);
try {
  const client = await db.mcpClient.create({ data: { slug, name, tokenHash, status: "ACTIVE" } });
  for (const toolName of tools) {
    await db.mcpToolGrant.create({ data: { clientId: client.id, toolName, requiresApproval: toolName === "create-task" || toolName === "update-task-status", enabled: true } });
  }
  process.stdout.write(`MCP client '${slug}' created with tools: ${tools.join(", ")}\n`);
  process.stdout.write(`TOKEN (shown once, store it in your secret manager now): ${token}\n`);
} catch (error) {
  process.stderr.write(`Could not create MCP client: ${error instanceof Error ? error.message : "unknown error"}\n`);
  process.exitCode = 1;
} finally {
  await db.$disconnect().catch(() => undefined);
}
