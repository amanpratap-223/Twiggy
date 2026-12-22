import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-error";
import { getAuthenticatedUser } from "@/lib/auth";
import { getContextualSuggestions } from "@/lib/services/context";
import { AppError } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (!auth) throw new AppError("UNAUTHORIZED", "Please sign in first.", 401);
    return NextResponse.json(getContextualSuggestions(auth.user));
  } catch (err) {
    return handleApiError(err);
  }
}

