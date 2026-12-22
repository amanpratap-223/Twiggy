import type { Diet, DishRecord } from "./types";

export const HIGH_VALUE_THRESHOLD = 2000;

const ALLERGEN_SYNONYMS: Record<string, string> = {
  groundnut: "peanut",
  groundnuts: "peanut",
  peanut: "peanut",
  peanuts: "peanut",
  moongphali: "peanut",
  dairy: "dairy",
  milk: "dairy",
  lactose: "dairy",
  gluten: "gluten",
  wheat: "gluten",
  soy: "soy",
  soya: "soy",
  soybean: "soy",
  soybeans: "soy",
  tree_nut: "tree_nut",
  "tree nut": "tree_nut",
  "tree nuts": "tree_nut",
  treenut: "tree_nut",
  treenuts: "tree_nut",
  nuts: "tree_nut",
  nut: "tree_nut",
  almond: "tree_nut",
  almonds: "tree_nut",
  cashew: "tree_nut",
  cashews: "tree_nut",
  pistachio: "tree_nut",
  walnut: "tree_nut",
  egg: "egg",
  eggs: "egg",
  shellfish: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  crab: "shellfish",
  lobster: "shellfish",
  seafood: "shellfish",
};

export const KNOWN_ALLERGENS = [
  "dairy",
  "gluten",
  "soy",
  "peanut",
  "tree_nut",
  "egg",
  "shellfish",
] as const;

export function normalizeAllergen(raw: string): string {
  const key = raw.trim().toLowerCase().replace(/-/g, "_").replace(/\s+/g, " ");
  if (ALLERGEN_SYNONYMS[key]) return ALLERGEN_SYNONYMS[key];
  const underscored = key.replace(/\s+/g, "_");
  return ALLERGEN_SYNONYMS[underscored] ?? underscored;
}

export function normalizeAllergens(list: string[] | null | undefined): string[] {
  if (!list || !Array.isArray(list)) return [];
  return Array.from(new Set(list.map(normalizeAllergen).filter(Boolean)));
}

export function normalizeDiet(raw: string | null | undefined): Diet {
  const s = (raw ?? "nonveg").trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (s === "jain") return "jain";
  if (s === "veg" || s === "vegetarian" || s === "pureveg") return "veg";
  if (s === "eggetarian" || s === "egg" || s === "eggitarian") return "eggetarian";
  return "nonveg";
}

export type GuardrailViolationCode =
  | "UNKNOWN_ALLERGENS"
  | "ALLERGEN_CONFLICT"
  | "DIET_VIOLATION";

export interface GuardrailCheckResult {
  allowed: boolean;
  code: GuardrailViolationCode | null;
  reason: string | null;
  conflicting_allergens?: string[];
}

/**
 * Single code-enforced safety check called by EVERY write path:
 * add_to_cart, preview_order, place_order, and search/menu annotations.
 */
export function checkDish(
  dish: Pick<DishRecord, "name" | "veg_type" | "jain_friendly" | "allergens">,
  constraints: { diet: Diet; allergens: string[] }
): GuardrailCheckResult {
  // 1. Fail closed when allergen metadata is missing/unknown
  if (dish.allergens === null || dish.allergens === undefined || !Array.isArray(dish.allergens)) {
    return {
      allowed: false,
      code: "UNKNOWN_ALLERGENS",
      reason: `Allergen information is missing for "${dish.name}". Refusing to add it for safety.`,
    };
  }

  const dishAllergens = normalizeAllergens(dish.allergens);
  const userAllergens = normalizeAllergens(constraints.allergens);

  // 2. Hard allergen check (plus implicit egg allergen safety check if veg_type === 'egg')
  const effectiveDishAllergens = new Set(dishAllergens);
  if (dish.veg_type === "egg") effectiveDishAllergens.add("egg");

  const conflicts = userAllergens.filter((a) => effectiveDishAllergens.has(a));
  if (conflicts.length > 0) {
    return {
      allowed: false,
      code: "ALLERGEN_CONFLICT",
      reason: `"${dish.name}" contains your restricted allergen(s): ${conflicts.join(", ")}.`,
      conflicting_allergens: conflicts,
    };
  }

  // 3. Hard diet check
  const diet = constraints.diet;
  if (diet === "jain") {
    if (dish.veg_type !== "veg" || !dish.jain_friendly) {
      return {
        allowed: false,
        code: "DIET_VIOLATION",
        reason: `"${dish.name}" is not Jain-friendly (your diet is jain).`,
      };
    }
  } else if (diet === "veg") {
    if (dish.veg_type !== "veg") {
      return {
        allowed: false,
        code: "DIET_VIOLATION",
        reason: `"${dish.name}" is ${dish.veg_type} and violates your vegetarian diet.`,
      };
    }
  } else if (diet === "eggetarian") {
    if (dish.veg_type === "nonveg") {
      return {
        allowed: false,
        code: "DIET_VIOLATION",
        reason: `"${dish.name}" is non-veg and violates your eggetarian diet.`,
      };
    }
  }

  return { allowed: true, code: null, reason: null };
}

export function isDishCompatibleWithDiet(dish: Pick<DishRecord, "veg_type" | "jain_friendly">, diet: Diet): boolean {
  if (diet === "jain") return dish.veg_type === "veg" && dish.jain_friendly;
  if (diet === "veg") return dish.veg_type === "veg";
  if (diet === "eggetarian") return dish.veg_type !== "nonveg";
  return true;
}

export function mergeConstraints(
  profile: { diet: Diet; allergens: string[] },
  extra?: { diet?: Diet | null; allergens?: string[] }
): { diet: Diet; allergens: string[] } {
  // Always keep the STRICTER diet between profile and session statement
  const dietRank: Record<Diet, number> = { jain: 3, veg: 2, eggetarian: 1, nonveg: 0 };
  const chosenDiet =
    extra?.diet && dietRank[extra.diet] > dietRank[profile.diet] ? extra.diet : profile.diet;
  const mergedAllergens = normalizeAllergens([
    ...profile.allergens,
    ...(extra?.allergens ?? []),
  ]);
  return { diet: chosenDiet, allergens: mergedAllergens };
}

