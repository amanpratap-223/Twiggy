import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api-error";
import { getAuthenticatedUser } from "@/lib/auth";
import { removeCartItem, setCartItemQuantity } from "@/lib/services/cart";
import { AppError } from "@/lib/types";

export const runtime = "nodejs";

const PatchSchema = z.object({
  quantity: z.number().int().min(0).max(50),
});

export async function PATCH(request: Request, context: { params: Promise<{ dishId: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (!auth) throw new AppError("UNAUTHORIZED", "Please sign in first.", 401);
    const { dishId } = await context.params;
    const body = PatchSchema.parse(await request.json());
    return NextResponse.json(setCartItemQuantity(auth.user, dishId, body.quantity));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ dishId: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (!auth) throw new AppError("UNAUTHORIZED", "Please sign in first.", 401);
    const { dishId } = await context.params;
    return NextResponse.json(removeCartItem(auth.user, dishId));
  } catch (err) {
    return handleApiError(err);
  }
}

