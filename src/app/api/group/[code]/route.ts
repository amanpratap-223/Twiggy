import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api-error";
import { getAuthenticatedUser } from "@/lib/auth";
import { addGroupOrderItem, getGroupOrder, mergeGroupOrderIntoHostCart } from "@/lib/services/group";
import { getMenu } from "@/lib/services/restaurants";
import { AppError } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const AddItemSchema = z.object({
  participant_name: z.string().min(1).max(60),
  dish_id: z.string().min(1),
  quantity: z.number().int().min(1).max(20).optional().default(1),
});

export async function GET(_request: Request, context: { params: Promise<{ code: string }> }) {
  try {
    const { code } = await context.params;
    const group = getGroupOrder(code);
    const menu = getMenu(group.restaurant_id);
    return NextResponse.json({ group, menu: menu.dishes });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request, context: { params: Promise<{ code: string }> }) {
  try {
    const { code } = await context.params;
    const body = AddItemSchema.parse(await request.json());
    const group = addGroupOrderItem(code, body);
    return NextResponse.json({ group });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(request: Request, context: { params: Promise<{ code: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (!auth) throw new AppError("UNAUTHORIZED", "Please sign in as the host to merge this group order.", 401);
    const { code } = await context.params;
    const group = mergeGroupOrderIntoHostCart(auth.user, code);
    return NextResponse.json({ group });
  } catch (err) {
    return handleApiError(err);
  }
}

