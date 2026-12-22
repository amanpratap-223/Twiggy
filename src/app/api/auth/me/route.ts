import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api-error";
import { getAuthenticatedUser, updateUserProfile } from "@/lib/auth";
import { AppError, DietSchema } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UpdateProfileSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  address: z.string().min(3).max(240).optional(),
  city: z.string().min(1).optional(),
  diet: DietSchema.optional(),
  allergens: z.array(z.string()).optional(),
  default_budget: z.number().int().positive().max(100000).optional(),
});

export async function GET(request: Request) {
  const auth = await getAuthenticatedUser(request);
  if (!auth) {
    return NextResponse.json({ user: null, token: null }, { status: 401 });
  }
  return NextResponse.json({ user: auth.user });
}

export async function PATCH(request: Request) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (!auth) throw new AppError("UNAUTHORIZED", "Please sign in first.", 401);
    const body = UpdateProfileSchema.parse(await request.json());
    const user = updateUserProfile(auth.user.id, body);
    return NextResponse.json({ user });
  } catch (err) {
    return handleApiError(err);
  }
}

