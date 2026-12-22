import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api-error";
import { getAuthenticatedUser } from "@/lib/auth";
import { listOrders, placeOrder } from "@/lib/services/orders";
import { AppError } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PlaceSchema = z.object({
  confirmation_id: z.string().min(1),
  high_value_confirmed: z.boolean().optional().default(false),
});

export async function GET(request: Request) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (!auth) throw new AppError("UNAUTHORIZED", "Please sign in first.", 401);
    return NextResponse.json({ orders: listOrders(auth.user) });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (!auth) throw new AppError("UNAUTHORIZED", "Please sign in first.", 401);
    const body = PlaceSchema.parse(await request.json());
    const order = placeOrder(auth.user, body);
    return NextResponse.json(order, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

