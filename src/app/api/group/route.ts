import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api-error";
import { getAuthenticatedUser } from "@/lib/auth";
import { createGroupOrder } from "@/lib/services/group";
import { AppError } from "@/lib/types";

export const runtime = "nodejs";

const CreateSchema = z.object({
  restaurant_id: z.string().min(1),
  title: z.string().max(80).optional(),
});

export async function POST(request: Request) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (!auth) throw new AppError("UNAUTHORIZED", "Please sign in first.", 401);
    const body = CreateSchema.parse(await request.json());
    const group = createGroupOrder(auth.user, body.restaurant_id, body.title);
    return NextResponse.json(group, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

