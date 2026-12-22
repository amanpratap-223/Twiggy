import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { requireBearerUser } from "@/lib/auth";
import { createTwiggyMcpServer } from "@/lib/mcp/tools";
import { AppError } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonRpcAuthError(message: string, status = 401): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      error: { code: -32001, message },
      id: null,
    }),
    {
      status,
      headers: {
        "Content-Type": "application/json",
        "WWW-Authenticate": 'Bearer realm="twiggy-mcp"',
      },
    }
  );
}

async function handleMcpRequest(request: Request): Promise<Response> {
  let authUser;
  try {
    authUser = requireBearerUser(request);
  } catch (err) {
    const msg = err instanceof AppError ? err.message : "Unauthorized";
    return jsonRpcAuthError(msg, 401);
  }

  const server = createTwiggyMcpServer(authUser.user);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // Stateless mode for clean compatibility across clients & serverless
    enableJsonResponse: true,
  });

  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close().catch(() => undefined);
  }
}

export async function POST(request: Request): Promise<Response> {
  return handleMcpRequest(request);
}

export async function GET(request: Request): Promise<Response> {
  return handleMcpRequest(request);
}

export async function DELETE(request: Request): Promise<Response> {
  return handleMcpRequest(request);
}

