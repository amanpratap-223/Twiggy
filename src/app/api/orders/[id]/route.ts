import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-error";
import { getAuthenticatedUser } from "@/lib/auth";
import { cancelOrder, trackOrder } from "@/lib/services/orders";
import { AppError } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (!auth) throw new AppError("UNAUTHORIZED", "Please sign in first.", 401);
    const { id } = await context.params;
    return NextResponse.json(trackOrder(auth.user, id));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (!auth) throw new AppError("UNAUTHORIZED", "Please sign in first.", 401);
    const { id } = await context.params;
    return NextResponse.json(cancelOrder(auth.user, id));
  } catch (err) {
    return handleApiError(err);
  }
}

