import { getAuthenticatedUser } from "@/lib/auth";
import { trackOrder } from "@/lib/services/orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * G3: Live order tracking pushed over SSE.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await getAuthenticatedUser(request);
  if (!auth) {
    return new Response("Unauthorized", { status: 401 });
  }

  const { id } = await context.params;
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    start(controller) {
      let lastStatus = "";
      let closed = false;

      const push = () => {
        if (closed) return;
        try {
          const order = trackOrder(auth.user, id);
          if (order.status !== lastStatus) {
            lastStatus = order.status;
          }
          controller.enqueue(encoder.encode(`event: order\ndata: ${JSON.stringify(order)}\n\n`));
          if (order.status === "DELIVERED" || order.status === "CANCELLED") {
            closed = true;
            clearInterval(timer);
            controller.close();
          }
        } catch (err) {
          controller.enqueue(
            encoder.encode(
              `event: error\ndata: ${JSON.stringify({ message: err instanceof Error ? err.message : "Order error" })}\n\n`
            )
          );
          closed = true;
          clearInterval(timer);
          controller.close();
        }
      };

      push();
      const timer = setInterval(push, 2500);

      request.signal.addEventListener("abort", () => {
        closed = true;
        clearInterval(timer);
        try {
          controller.close();
        } catch {
          // already closed
        }
      });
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

