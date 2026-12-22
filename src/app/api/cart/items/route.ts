import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api-error";
import { getAuthenticatedUser } from "@/lib/auth";
import { addToCart } from "@/lib/services/cart";
import { AppError } from "@/lib/types";

export const runtime = "nodejs";

const AddSchema = z.object({
  dish_id: z.string().min(1),
  quantity: z.number().int().min(1).max(50).optional().default(1),
  replace_cart: z.boolean().optional().default(false),
});

export async function POST(request: Request) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (!auth) throw new AppError("UNAUTHORIZED", "Please sign in first.", 401);
    const body = AddSchema.parse(await request.json());
    const cart = addToCart(auth.user, body);
    return NextResponse.json(cart);
  } catch (err) {
    return handleApiError(err);
  }
}

