import crypto from "node:crypto";
import { getDb } from "@/db";
import { computeDeliveryFee, computeEtaMinutes, computeTaxes } from "@/lib/geo";
import { checkDish, HIGH_VALUE_THRESHOLD, mergeConstraints } from "@/lib/guardrails";
import { AppError, type CartItemView, type CartView, type Diet, type UserProfile } from "@/lib/types";
import { getDishById, getRestaurantById, parseDishRow } from "./restaurants";

export function getOrCreateCartId(userId: string): string {
  const db = getDb();
  const existing = db.prepare("SELECT id FROM carts WHERE user_id = ?").get(userId) as { id: string } | undefined;
  if (existing) return existing.id;

  const cartId = `crt_${crypto.randomBytes(10).toString("hex")}`;
  db.prepare("INSERT INTO carts (id, user_id, restaurant_id, updated_at) VALUES (?, ?, NULL, ?)").run(
    cartId,
    userId,
    Date.now()
  );
  return cartId;
}

export function viewCart(user: UserProfile): CartView {
  const db = getDb();
  const cartId = getOrCreateCartId(user.id);
  const cartRow = db.prepare("SELECT * FROM carts WHERE id = ?").get(cartId) as {
    id: string;
    restaurant_id: string | null;
  };

  const rows = db
    .prepare(
      `SELECT ci.quantity, d.*
       FROM cart_items ci
       JOIN dishes d ON d.id = ci.dish_id
       WHERE ci.cart_id = ?
       ORDER BY ci.added_at ASC`
    )
    .all(cartId) as Array<Record<string, unknown>>;

  if (rows.length === 0) {
    return {
      cart_id: cartId,
      restaurant_id: null,
      restaurant_name: null,
      restaurant_open: null,
      items: [],
      item_count: 0,
      subtotal: 0,
      delivery_fee: 0,
      taxes: 0,
      total: 0,
      eta_minutes: null,
      over_default_budget: false,
      requires_high_value_confirmation: false,
    };
  }

  const restId = cartRow.restaurant_id ?? String(rows[0].restaurant_id);
  const rest = getRestaurantById(restId);

  const items: CartItemView[] = rows.map((row) => {
    const dish = parseDishRow(row);
    const quantity = Number(row.quantity);
    return {
      dish_id: dish.id,
      name: dish.name,
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly,
      spice_level: dish.spice_level,
      allergens: dish.allergens ?? [],
      unit_price: dish.price,
      quantity,
      line_total: dish.price * quantity,
      prep_minutes: dish.prep_minutes,
    };
  });

  const subtotal = items.reduce((sum, i) => sum + i.line_total, 0);
  const maxPrep = Math.max(...items.map((i) => i.prep_minutes));
  const etaInfo = rest
    ? computeEtaMinutes(maxPrep, rest.lat, rest.lng, user.lat, user.lng)
    : { distance_km: 3, travel_minutes: 8, eta_minutes: maxPrep + 8 };

  const deliveryFee = computeDeliveryFee(etaInfo.distance_km);
  const taxes = computeTaxes(subtotal);
  const total = subtotal + deliveryFee + taxes;

  return {
    cart_id: cartId,
    restaurant_id: rest?.id ?? restId,
    restaurant_name: rest?.name ?? restId,
    restaurant_open: rest ? rest.is_open : null,
    items,
    item_count: items.reduce((s, i) => s + i.quantity, 0),
    subtotal,
    delivery_fee: deliveryFee,
    taxes,
    total,
    eta_minutes: etaInfo.eta_minutes,
    over_default_budget: total > user.default_budget,
    requires_high_value_confirmation: total > HIGH_VALUE_THRESHOLD,
  };
}

export function addToCart(
  user: UserProfile,
  input: {
    dish_id: string;
    quantity?: number;
    replace_cart?: boolean;
    replace_item?: boolean;
    extra_allergens?: string[];
    extra_diet?: Diet;
  }
): CartView {
  const db = getDb();
  const qty = Math.floor(input.quantity ?? 1);
  if (qty < 1 || qty > 50) {
    throw new AppError("INVALID_QUANTITY", "Quantity must be between 1 and 50.", 400);
  }

  const found = getDishById(input.dish_id);
  if (!found) {
    throw new AppError("DISH_NOT_FOUND", `Dish "${input.dish_id}" was not found.`, 404);
  }

  // 1. Restaurant open check (hard rule)
  if (!found.restaurant.is_open) {
    throw new AppError(
      "RESTAURANT_CLOSED",
      `${found.restaurant.name} (${found.restaurant.id}) is currently closed and cannot take orders.`,
      400,
      { restaurant_id: found.restaurant.id }
    );
  }

  // 2. Code-enforced allergen + diet guardrail (hard rule)
  const constraints = mergeConstraints(
    { diet: user.diet, allergens: user.allergens },
    { diet: input.extra_diet, allergens: input.extra_allergens }
  );
  const guard = checkDish(found, constraints);
  if (!guard.allowed) {
    throw new AppError(guard.code ?? "GUARDRAIL_BLOCKED", guard.reason ?? "Dish blocked by safety guardrail.", 400, {
      dish_id: found.id,
      dish_name: found.name,
      conflicting_allergens: guard.conflicting_allergens,
      user_diet: constraints.diet,
      user_allergens: constraints.allergens,
    });
  }

  const cartId = getOrCreateCartId(user.id);
  const tx = db.transaction(() => {
    const cartRow = db.prepare("SELECT restaurant_id FROM carts WHERE id = ?").get(cartId) as {
      restaurant_id: string | null;
    };
    const currentCount = (
      db.prepare("SELECT COUNT(*) AS cnt FROM cart_items WHERE cart_id = ?").get(cartId) as { cnt: number }
    ).cnt;

    if (currentCount > 0 && cartRow.restaurant_id && cartRow.restaurant_id !== found.restaurant.id) {
      if (!input.replace_cart) {
        throw new AppError(
          "DIFFERENT_RESTAURANT",
          `Your cart has items from another restaurant (${cartRow.restaurant_id}). Pass replace_cart=true or clear the cart first.`,
          409,
          { current_restaurant_id: cartRow.restaurant_id, new_restaurant_id: found.restaurant.id }
        );
      }
      db.prepare("DELETE FROM cart_items WHERE cart_id = ?").run(cartId);
    }

    const existing = db
      .prepare("SELECT id, quantity FROM cart_items WHERE cart_id = ? AND dish_id = ?")
      .get(cartId, found.id) as { id: string; quantity: number } | undefined;

    const now = Date.now();
    if (existing) {
      const nextQty = input.replace_item ? qty : Math.min(50, existing.quantity + qty);
      db.prepare("UPDATE cart_items SET quantity = ?, added_at = ? WHERE id = ?").run(nextQty, now, existing.id);
    } else {
      db.prepare("INSERT INTO cart_items (id, cart_id, dish_id, quantity, added_at) VALUES (?, ?, ?, ?, ?)").run(
        `ci_${crypto.randomBytes(8).toString("hex")}`,
        cartId,
        found.id,
        qty,
        now
      );
    }

    db.prepare("UPDATE carts SET restaurant_id = ?, updated_at = ? WHERE id = ?").run(
      found.restaurant.id,
      now,
      cartId
    );
  });

  tx();
  return viewCart(user);
}

export function setCartItemQuantity(user: UserProfile, dishId: string, quantity: number): CartView {
  const db = getDb();
  const cartId = getOrCreateCartId(user.id);
  const normalizedId = dishId.trim().toUpperCase();

  if (quantity <= 0) {
    return removeCartItem(user, normalizedId);
  }
  if (quantity > 50) {
    throw new AppError("INVALID_QUANTITY", "Quantity must be between 1 and 50.", 400);
  }

  const existing = db
    .prepare("SELECT id FROM cart_items WHERE cart_id = ? AND dish_id = ?")
    .get(cartId, normalizedId) as { id: string } | undefined;
  if (!existing) {
    throw new AppError("CART_ITEM_NOT_FOUND", `Dish "${normalizedId}" is not in your cart.`, 404);
  }

  db.prepare("UPDATE cart_items SET quantity = ?, added_at = ? WHERE id = ?").run(
    Math.floor(quantity),
    Date.now(),
    existing.id
  );
  db.prepare("UPDATE carts SET updated_at = ? WHERE id = ?").run(Date.now(), cartId);
  return viewCart(user);
}

export function removeCartItem(user: UserProfile, dishId: string): CartView {
  const db = getDb();
  const cartId = getOrCreateCartId(user.id);
  const normalizedId = dishId.trim().toUpperCase();

  db.prepare("DELETE FROM cart_items WHERE cart_id = ? AND dish_id = ?").run(cartId, normalizedId);
  const remaining = (
    db.prepare("SELECT COUNT(*) AS cnt FROM cart_items WHERE cart_id = ?").get(cartId) as { cnt: number }
  ).cnt;
  if (remaining === 0) {
    db.prepare("UPDATE carts SET restaurant_id = NULL, updated_at = ? WHERE id = ?").run(Date.now(), cartId);
  } else {
    db.prepare("UPDATE carts SET updated_at = ? WHERE id = ?").run(Date.now(), cartId);
  }
  return viewCart(user);
}

export function clearCart(user: UserProfile): CartView {
  const db = getDb();
  const cartId = getOrCreateCartId(user.id);
  db.prepare("DELETE FROM cart_items WHERE cart_id = ?").run(cartId);
  db.prepare("UPDATE carts SET restaurant_id = NULL, updated_at = ? WHERE id = ?").run(Date.now(), cartId);
  return viewCart(user);
}

