import { Client } from "@modelcontextprotocol/client";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

export type McpClientHandle = {
  listTools: () => Promise<Array<{ name: string; description?: string }>>;
  callTool: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  close: () => Promise<void>;
};

/** Connects with a bearer token. Token is never logged. */
export async function connectMcpClient(mcpUrl: string, token: string): Promise<McpClientHandle> {
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    authProvider: { token: async () => token }
  });
  const client = new Client({ name: "aslam-coo-worker", version: "0.1.0" });
  await client.connect(transport);
  return {
    listTools: async () => {
      const res = await client.listTools().catch(async () => (client as unknown as { listTools: (p?: unknown) => Promise<{ tools: Array<{ name: string; description?: string }> }> }).listTools({}));
      return (res as { tools: Array<{ name: string; description?: string }> }).tools;
    },
    callTool: async (name, args) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const fn = (client as any).callTool.bind(client);
      return fn({ name, arguments: args });
    },
    close: async () => { await client.close().catch(() => undefined); }
  };
}

/** One-shot helper used by the worker E2E (Step 6): list_company_tasks via snake_case alias. */
export async function listCompanyTasksViaMcp(mcpUrl: string, token: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const handle = await connectMcpClient(mcpUrl, token);
  try {
    const tools = await handle.listTools();
    const name = tools.some((t) => t.name === "list-company-tasks") ? "list-company-tasks" : "list_company_tasks";
    return await handle.callTool(name, args);
  } finally { await handle.close(); }
}
