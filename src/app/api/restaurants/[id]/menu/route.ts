import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-error";
import { getAuthenticatedUser } from "@/lib/auth";
import { getMenu } from "@/lib/services/restaurants";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const auth = await getAuthenticatedUser(request);
    const url = new URL(request.url);
    const sp = url.searchParams;

    const num = (key: string) => {
      const v = sp.get(key);
      if (v === null || v === "") return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    };

    const res = getMenu(id, auth?.user, {
      only_safe: sp.get("only_safe") === "true",
      max_price: num("max_price"),
      min_spice: num("min_spice"),
      max_spice: num("max_spice"),
      query: sp.get("q") ?? undefined,
    });
    return NextResponse.json(res);
  } catch (err) {
    return handleApiError(err);
  }
}

