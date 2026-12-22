import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import crypto from "node:crypto";
import type { ToolTraceEntry } from "@/lib/types";

export interface McpToolCallOutput {
  data: Record<string, unknown>;
  isError: boolean;
  trace: ToolTraceEntry;
}

/**
 * Connects to the real /mcp Streamable HTTP endpoint using the official MCP SDK client
 * and the authenticated user's bearer token. Ensures Genie uses the exact same contract
 * as Claude Desktop, Cursor, and automated test suites.
 */
export class TwiggyMcpClient {
  private url: string;
  private token: string;
  public traces: ToolTraceEntry[] = [];

  constructor(baseUrl: string, token: string) {
    this.url = `${baseUrl.replace(/\/$/, "")}/mcp`;
    this.token = token;
  }

  private async withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ name: "twiggy-genie-web-agent", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(this.url), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${this.token}`,
        },
      },
    });
    await client.connect(transport);
    try {
      return await fn(client);
    } finally {
      await client.close().catch(() => undefined);
    }
  }

  async listTools() {
    return this.withClient((client) => client.listTools());
  }

  async callTool(name: string, args: Record<string, unknown> = {}): Promise<McpToolCallOutput> {
    const start = Date.now();
    try {
      const result = await this.withClient((client) =>
        client.callTool({
          name,
          arguments: args,
        })
      );
      const durationMs = Date.now() - start;
      const isError = Boolean(result.isError);
      let data: Record<string, unknown> = {};

      if (result.structuredContent && typeof result.structuredContent === "object") {
        data = result.structuredContent as Record<string, unknown>;
      } else if (Array.isArray(result.content)) {
        const textBlock = result.content.find((c): c is { type: "text"; text: string } => c.type === "text");
        if (textBlock?.text) {
          try {
            data = JSON.parse(textBlock.text) as Record<string, unknown>;
          } catch {
            data = { text: textBlock.text };
          }
        }
      }

      const trace: ToolTraceEntry = {
        id: `tc_${crypto.randomBytes(4).toString("hex")}`,
        tool: name,
        args,
        result: data,
        is_error: isError,
        duration_ms: durationMs,
        timestamp: new Date().toISOString(),
      };
      this.traces.push(trace);
      return { data, isError, trace };
    } catch (err) {
      const durationMs = Date.now() - start;
      const message = err instanceof Error ? err.message : "MCP transport error";
      const data = { error: true, code: "MCP_TRANSPORT_ERROR", message };
      const trace: ToolTraceEntry = {
        id: `tc_${crypto.randomBytes(4).toString("hex")}`,
        tool: name,
        args,
        result: data,
        is_error: true,
        duration_ms: durationMs,
        timestamp: new Date().toISOString(),
      };
      this.traces.push(trace);
      return { data, isError: true, trace };
    }
  }
}

