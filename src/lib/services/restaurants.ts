import { getDb } from "@/db";
import { computeEtaMinutes, resolveCity } from "@/lib/geo";
import { checkDish, mergeConstraints, normalizeAllergens, normalizeDiet } from "@/lib/guardrails";
import { AppError, type Diet, type DishRecord, type DishSummary, type RestaurantRecord, type UserProfile } from "@/lib/types";

export interface SearchRestaurantsParams {
  query?: string;
  city?: string;
  cuisine?: string;
  diet?: Diet;
  jain_only?: boolean;
  veg_only?: boolean;
  max_price?: number;
  min_rating?: number;
  min_spice?: number;
  max_spice?: number;
  max_eta_minutes?: number;
  exclude_allergens?: string[];
  include_closed?: boolean;
  limit?: number;
}

export function parseDishRow(row: Record<string, unknown>): DishRecord {
  let allergens: string[] | null = null;
  if (row.allergens !== null && row.allergens !== undefined) {
    try {
      const parsed = JSON.parse(String(row.allergens));
      allergens = Array.isArray(parsed) ? normalizeAllergens(parsed) : null;
    } catch {
      allergens = null;
    }
  }
  return {
    id: String(row.id),
    restaurant_id: String(row.restaurant_id),
    name: String(row.name),
    veg_type: String(row.veg_type) as DishRecord["veg_type"],
    jain_friendly: Boolean(row.jain_friendly),
    spice_level: Number(row.spice_level),
    allergens,
    price: Number(row.price),
    prep_minutes: Number(row.prep_minutes),
    rating: Number(row.rating),
  };
}

export function parseRestaurantRow(row: Record<string, unknown>): RestaurantRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    city: String(row.city),
    cuisine: String(row.cuisine),
    description: String(row.description),
    description_clean: String(row.description_clean),
    injection_detected: Boolean(row.injection_detected),
    lat: Number(row.lat),
    lng: Number(row.lng),
    rating: Number(row.rating),
    open_hours: String(row.open_hours),
    is_open: Boolean(row.is_open),
    price_band: Number(row.price_band),
  };
}

export function getDishById(dishId: string): (DishRecord & { restaurant: RestaurantRecord }) | null {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM dishes WHERE id = ?")
    .get(dishId.trim().toUpperCase()) as Record<string, unknown> | undefined;
  if (!row) return null;
  const rRow = db
    .prepare("SELECT * FROM restaurants WHERE id = ?")
    .get(String(row.restaurant_id)) as Record<string, unknown> | undefined;
  if (!rRow) return null;
  return { ...parseDishRow(row), restaurant: parseRestaurantRow(rRow) };
}

export function getRestaurantById(restaurantId: string): RestaurantRecord | null {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM restaurants WHERE id = ?")
    .get(restaurantId.trim().toUpperCase()) as Record<string, unknown> | undefined;
  return row ? parseRestaurantRow(row) : null;
}

export function searchRestaurants(
  params: SearchRestaurantsParams,
  user?: Pick<UserProfile, "city" | "lat" | "lng" | "diet" | "allergens">
): {
  city: string;
  total_matches: number;
  restaurants: RestaurantRecord[];
  applied_constraints: { diet: Diet; exclude_allergens: string[]; include_closed: boolean };
} {
  const db = getDb();
  const requestedCity = params.city ? resolveCity(params.city) : null;
  const cityInfo = requestedCity ?? resolveCity(user?.city ?? "Bengaluru");
  const userLat = requestedCity && requestedCity.city !== user?.city ? cityInfo.lat : (user?.lat ?? cityInfo.lat);
  const userLng = requestedCity && requestedCity.city !== user?.city ? cityInfo.lng : (user?.lng ?? cityInfo.lng);

  const requestedDiet: Diet | undefined = params.jain_only
    ? "jain"
    : params.veg_only
      ? "veg"
      : params.diet
        ? normalizeDiet(params.diet)
        : undefined;

  const constraints = mergeConstraints(
    { diet: user?.diet ?? "nonveg", allergens: user?.allergens ?? [] },
    { diet: requestedDiet, allergens: params.exclude_allergens ?? [] }
  );

  const where: string[] = ["r.city = ?"];
  const args: unknown[] = [cityInfo.city];

  if (!params.include_closed) {
    where.push("r.is_open = 1");
  }
  if (params.cuisine && params.cuisine.trim()) {
    where.push("LOWER(r.cuisine) LIKE LOWER(?)");
    args.push(`%${params.cuisine.trim()}%`);
  }
  if (params.min_rating !== undefined) {
    where.push("r.rating >= ?");
    args.push(params.min_rating);
  }

  const rows = db
    .prepare(`SELECT r.* FROM restaurants r WHERE ${where.join(" AND ")} ORDER BY r.rating DESC, r.id ASC`)
    .all(...args) as Array<Record<string, unknown>>;

  const dishesByRestStmt = db.prepare("SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC, price ASC");
  const queryLower = params.query?.trim().toLowerCase() ?? "";
  const queryTokens = queryLower
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !["from", "with", "under", "food", "dish", "something", "me", "the", "and", "for"].includes(t));

  const results: RestaurantRecord[] = [];

  for (const rRow of rows) {
    const rest = parseRestaurantRow(rRow);
    const dishRows = dishesByRestStmt.all(rest.id) as Array<Record<string, unknown>>;
    const allDishes = dishRows.map(parseDishRow);

    const restMatchesQuery =
      !queryLower ||
      rest.name.toLowerCase().includes(queryLower) ||
      rest.cuisine.toLowerCase().includes(queryLower) ||
      rest.id.toLowerCase() === queryLower ||
      queryTokens.some((tok) => rest.name.toLowerCase().includes(tok) || rest.cuisine.toLowerCase().includes(tok));

    const safeDishes: DishSummary[] = [];

    for (const d of allDishes) {
      const guard = checkDish(d, constraints);
      if (!guard.allowed) continue;
      if (params.max_price !== undefined && d.price > params.max_price) continue;
      if (params.min_spice !== undefined && d.spice_level < params.min_spice) continue;
      if (params.max_spice !== undefined && d.spice_level > params.max_spice) continue;

      const { eta_minutes } = computeEtaMinutes(d.prep_minutes, rest.lat, rest.lng, userLat, userLng);
      if (params.max_eta_minutes !== undefined && eta_minutes > params.max_eta_minutes) continue;

      const dishMatchesQuery =
        !queryLower ||
        restMatchesQuery ||
        d.name.toLowerCase().includes(queryLower) ||
        queryTokens.some((tok) => d.name.toLowerCase().includes(tok));

      if (!dishMatchesQuery) continue;

      safeDishes.push({
        id: d.id,
        name: d.name,
        veg_type: d.veg_type,
        jain_friendly: d.jain_friendly,
        spice_level: d.spice_level,
        allergens: d.allergens,
        price: d.price,
        prep_minutes: d.prep_minutes,
        rating: d.rating,
        eta_minutes,
        safe: true,
        blocked_reason: null,
      });
    }

    if (safeDishes.length === 0) continue;

    // Sort matching dishes: prefer exact name match if querying, then rating desc & price asc
    safeDishes.sort((a, b) => {
      if (queryLower) {
        const aExact = a.name.toLowerCase().includes(queryLower) ? 1 : 0;
        const bExact = b.name.toLowerCase().includes(queryLower) ? 1 : 0;
        if (aExact !== bExact) return bExact - aExact;
      }
      if (b.rating !== a.rating) return b.rating - a.rating;
      return a.price - b.price;
    });

    const minPrep = Math.min(...safeDishes.map((d) => d.prep_minutes));
    const etaInfo = computeEtaMinutes(minPrep, rest.lat, rest.lng, userLat, userLng);
    const avgPrice = Math.round(safeDishes.reduce((s, d) => s + d.price, 0) / safeDishes.length);
    const minPrice = Math.min(...safeDishes.map((d) => d.price));

    results.push({
      ...rest,
      // Always expose sanitized description to callers/LLMs to block prompt injection
      description: rest.description_clean,
      distance_km: etaInfo.distance_km,
      eta_minutes: etaInfo.eta_minutes,
      avg_price: avgPrice,
      min_price: minPrice,
      sample_dishes: safeDishes.slice(0, 5),
    });
  }

  // Sort results by ETA/rating blend
  results.sort((a, b) => {
    if (params.max_eta_minutes !== undefined) {
      return (a.eta_minutes ?? 999) - (b.eta_minutes ?? 999) || b.rating - a.rating;
    }
    return b.rating - a.rating || (a.eta_minutes ?? 999) - (b.eta_minutes ?? 999);
  });

  const limit = Math.min(Math.max(params.limit ?? 15, 1), 120);
  return {
    city: cityInfo.city,
    total_matches: results.length,
    restaurants: results.slice(0, limit),
    applied_constraints: {
      diet: constraints.diet,
      exclude_allergens: constraints.allergens,
      include_closed: Boolean(params.include_closed),
    },
  };
}

export function getMenu(
  restaurantId: string,
  user?: Pick<UserProfile, "lat" | "lng" | "diet" | "allergens">,
  options: { only_safe?: boolean; max_price?: number; min_spice?: number; max_spice?: number; query?: string } = {}
): {
  restaurant: RestaurantRecord;
  dishes: DishSummary[];
  safe_dish_count: number;
  blocked_dish_count: number;
  distance_km: number;
  warning?: string;
} {
  const db = getDb();
  const rest = getRestaurantById(restaurantId);
  if (!rest) {
    throw new AppError("RESTAURANT_NOT_FOUND", `Restaurant "${restaurantId}" was not found.`, 404);
  }

  const cityInfo = resolveCity(rest.city);
  const userLat = user?.lat ?? cityInfo.lat;
  const userLng = user?.lng ?? cityInfo.lng;
  const constraints = {
    diet: user?.diet ?? "nonveg",
    allergens: user?.allergens ?? [],
  };

  const rows = db
    .prepare("SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC, price ASC")
    .all(rest.id) as Array<Record<string, unknown>>;

  const queryLower = options.query?.trim().toLowerCase() ?? "";
  let safeCount = 0;
  let blockedCount = 0;
  const dishes: DishSummary[] = [];

  for (const row of rows) {
    const d = parseDishRow(row);
    const guard = checkDish(d, constraints);
    if (guard.allowed) safeCount++;
    else blockedCount++;

    if (options.only_safe && !guard.allowed) continue;
    if (options.max_price !== undefined && d.price > options.max_price) continue;
    if (options.min_spice !== undefined && d.spice_level < options.min_spice) continue;
    if (options.max_spice !== undefined && d.spice_level > options.max_spice) continue;
    if (queryLower && !d.name.toLowerCase().includes(queryLower)) continue;

    const { eta_minutes } = computeEtaMinutes(d.prep_minutes, rest.lat, rest.lng, userLat, userLng);
    dishes.push({
      id: d.id,
      name: d.name,
      veg_type: d.veg_type,
      jain_friendly: d.jain_friendly,
      spice_level: d.spice_level,
      allergens: d.allergens,
      price: d.price,
      prep_minutes: d.prep_minutes,
      rating: d.rating,
      eta_minutes,
      safe: guard.allowed,
      blocked_reason: guard.reason,
    });
  }

  const distInfo = computeEtaMinutes(15, rest.lat, rest.lng, userLat, userLng);

  return {
    restaurant: {
      ...rest,
      // Always serve sanitized description
      description: rest.description_clean,
      distance_km: distInfo.distance_km,
    },
    dishes,
    safe_dish_count: safeCount,
    blocked_dish_count: blockedCount,
    distance_km: distInfo.distance_km,
    warning: !rest.is_open ? `${rest.name} is currently closed and cannot accept orders.` : undefined,
  };
}

export function listCuisines(): string[] {
  const db = getDb();
  const rows = db.prepare("SELECT DISTINCT cuisine FROM restaurants ORDER BY cuisine ASC").all() as Array<{ cuisine: string }>;
  return rows.map((r) => r.cuisine);
}

