import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-error";
import { createEvalUser } from "@/lib/auth";
import { EvalTokenInputSchema } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Automated evaluation contract:
 * POST /api/eval/token
 * Body: { diet: "veg" | "jain" | "eggetarian" | "nonveg", allergens: [...], city: "...", budget: 500 }
 * Creates a fresh isolated user with that profile and returns { token: "..." } usable as MCP bearer token.
 */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const parsed = EvalTokenInputSchema.parse(body);
    const { user, token } = createEvalUser(parsed);

    return NextResponse.json(
      {
        token,
        user: {
          id: user.id,
          diet: user.diet,
          allergens: user.allergens,
          city: user.city,
          address: user.address,
          default_budget: user.default_budget,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}

