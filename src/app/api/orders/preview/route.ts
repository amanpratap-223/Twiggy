import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-error";
import { getAuthenticatedUser } from "@/lib/auth";
import { previewOrder } from "@/lib/services/orders";
import { AppError } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (!auth) throw new AppError("UNAUTHORIZED", "Please sign in first.", 401);
    const preview = previewOrder(auth.user);
    return NextResponse.json(preview);
  } catch (err) {
    return handleApiError(err);
  }
}

