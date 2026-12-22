import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api-error";
import { createUser, SESSION_COOKIE_NAME } from "@/lib/auth";
import { DietSchema } from "@/lib/types";

export const runtime = "nodejs";

const SignupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  name: z.string().min(1).max(80),
  city: z.string().default("Bengaluru"),
  address: z.string().optional(),
  diet: DietSchema.default("veg"),
  allergens: z.array(z.string()).default([]),
  default_budget: z.number().int().positive().max(100000).default(500),
});

export async function POST(request: Request) {
  try {
    const body = SignupSchema.parse(await request.json());
    const { user, token } = createUser(body);

    const res = NextResponse.json({ user, token }, { status: 201 });
    res.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}

