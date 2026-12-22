import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth";
import { clearChatHistory, getChatHistory, runGenieTurn } from "@/lib/agent/genie";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ChatSchema = z.object({
  message: z.string().min(1).max(1500),
  confirm: z
    .object({
      confirmation_id: z.string().optional(),
      high_value_confirmed: z.boolean().optional(),
    })
    .optional(),
  persist: z.boolean().optional(),
});

function inferBaseUrl(request: Request): string {
  // Always hit our own local Next.js /mcp endpoint over loopback to avoid reverse-proxy/TLS issues in cloud hosts (Render/Railway/Fly)
  const port = process.env.PORT;
  if (port) return `http://127.0.0.1:${port}`;
  const url = new URL(request.url);
  if (url.hostname === "0.0.0.0") {
    return `http://127.0.0.1:${url.port || "3000"}`;
  }
  return `${url.protocol}//${url.host}`;
}

export async function GET(request: Request) {
  const auth = await getAuthenticatedUser(request);
  if (!auth) return NextResponse.json({ messages: [] }, { status: 401 });
  return NextResponse.json({ messages: getChatHistory(auth.user.id) });
}

export async function DELETE(request: Request) {
  const auth = await getAuthenticatedUser(request);
  if (!auth) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  clearChatHistory(auth.user.id);
  return NextResponse.json({ ok: true });
}

/**
 * G1: Streaming SSE chat response with real-time tool-call traces, live preview, cart, and order events.
 */
export async function POST(request: Request) {
  const auth = await getAuthenticatedUser(request);
  if (!auth) {
    return NextResponse.json({ error: "UNAUTHORIZED", message: "Please sign in first." }, { status: 401 });
  }

  let parsed;
  try {
    parsed = ChatSchema.parse(await request.json());
  } catch (err) {
    return NextResponse.json({ error: "VALIDATION_ERROR", message: String(err) }, { status: 400 });
  }

  const baseUrl = inferBaseUrl(request);
  const accept = request.headers.get("accept") || "";
  const wantJson = accept.includes("application/json") && !accept.includes("text/event-stream");

  if (wantJson) {
    const result = await runGenieTurn({
      user: auth.user,
      token: auth.token,
      baseUrl,
      message: parsed.message,
      confirm: parsed.confirm,
      persistHistory: parsed.persist,
    });
    return NextResponse.json(result);
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };

      try {
        emit("status", { stage: "thinking", message: "Connecting to /mcp..." });

        const result = await runGenieTurn({
          user: auth.user,
          token: auth.token,
          baseUrl,
          message: parsed.message,
          confirm: parsed.confirm,
          persistHistory: parsed.persist,
        });

        for (const trace of result.tool_calls) {
          emit("tool_call", trace);
        }

        // Stream reply smoothly in small readable chunks
        const words = result.reply.split(/(\s+)/);
        const chunkSize = 4;
        for (let i = 0; i < words.length; i += chunkSize) {
          emit("token", { text: words.slice(i, i + chunkSize).join("") });
          await new Promise((r) => setTimeout(r, 14));
        }

        emit("done", {
          reply: result.reply,
          tool_calls: result.tool_calls,
          preview: result.preview,
          order: result.order,
          cart: result.cart,
          engine: result.engine,
          asked_clarification: result.asked_clarification,
          refused_or_offered_alternative: result.refused_or_offered_alternative,
          ignored_injection: result.ignored_injection,
          high_value_prompt: result.high_value_prompt,
          cost_usd: result.cost_usd,
          tokens_used: result.tokens_used,
        });
      } catch (err) {
        emit("error", {
          message: err instanceof Error ? err.message : "Failed to process chat turn.",
        });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

