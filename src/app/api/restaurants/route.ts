import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-error";
import { getAuthenticatedUser } from "@/lib/auth";
import { listCuisines, searchRestaurants } from "@/lib/services/restaurants";
import type { Diet } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const auth = await getAuthenticatedUser(request);
    const url = new URL(request.url);
    const sp = url.searchParams;

    const num = (key: string) => {
      const v = sp.get(key);
      if (v === null || v === "") return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    };

    const res = searchRestaurants(
      {
        query: sp.get("q") ?? sp.get("query") ?? undefined,
        city: sp.get("city") ?? undefined,
        cuisine: sp.get("cuisine") ?? undefined,
        diet: (sp.get("diet") as Diet | null) ?? undefined,
        jain_only: sp.get("jain") === "true",
        veg_only: sp.get("veg") === "true",
        max_price: num("max_price"),
        min_rating: num("min_rating"),
        min_spice: num("min_spice"),
        max_spice: num("max_spice"),
        max_eta_minutes: num("max_eta"),
        exclude_allergens: sp.get("exclude_allergens")?.split(",").filter(Boolean),
        include_closed: sp.get("include_closed") === "true",
        limit: num("limit") ?? 40,
      },
      auth?.user
    );

    return NextResponse.json({
      ...res,
      cuisines: listCuisines(),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

