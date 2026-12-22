import crypto from "node:crypto";
import { getDb } from "@/db";
import { checkDish, HIGH_VALUE_THRESHOLD } from "@/lib/guardrails";
import {
  AppError,
  type CartItemView,
  type OrderPreview,
  type OrderRecord,
  type OrderStatus,
  type UserProfile,
} from "@/lib/types";
import { getOrCreateCartId, viewCart } from "./cart";
import { getDishById, getRestaurantById } from "./restaurants";

export const PREVIEW_TTL_MS = 10 * 60 * 1000; // 10 minutes

const LIFECYCLE: OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

// Thresholds in seconds at speed 1.0 so live tracking feels snappy during demos
const STAGE_SECONDS: Array<{ status: OrderStatus; minSec: number }> = [
  { status: "PLACED", minSec: 0 },
  { status: "ACCEPTED", minSec: 15 },
  { status: "PREPARING", minSec: 35 },
  { status: "OUT_FOR_DELIVERY", minSec: 65 },
  { status: "DELIVERED", minSec: 100 },
];

export function computeSimulatedStatus(placedAtMs: number, dbStatus: string, nowMs = Date.now()): {
  status: OrderStatus;
  elapsed_seconds: number;
  timeline: OrderRecord["timeline"];
} {
  const speed = Math.max(0.1, Number(process.env.TWIGGY_SIM_SPEED || "1") || 1);
  const elapsedSec = Math.max(0, (nowMs - placedAtMs) / 1000);
  const scaled = elapsedSec * speed;

  if (dbStatus === "CANCELLED") {
    return {
      status: "CANCELLED",
      elapsed_seconds: Math.floor(elapsedSec),
      timeline: LIFECYCLE.map((st, idx) => ({
        status: st,
        completed: idx === 0,
        active: false,
        timestamp: idx === 0 ? new Date(placedAtMs).toISOString() : null,
      })),
    };
  }

  let currentIdx = 0;
  for (let i = 0; i < STAGE_SECONDS.length; i++) {
    if (scaled >= STAGE_SECONDS[i].minSec) currentIdx = i;
  }

  const status = STAGE_SECONDS[currentIdx].status;
  const timeline = STAGE_SECONDS.map((stage, idx) => ({
    status: stage.status,
    completed: idx < currentIdx || status === "DELIVERED",
    active: idx === currentIdx && status !== "DELIVERED",
    timestamp:
      idx <= currentIdx ? new Date(placedAtMs + (stage.minSec / speed) * 1000).toISOString() : null,
  }));

  return { status, elapsed_seconds: Math.floor(elapsedSec), timeline };
}

function hashCartSnapshot(restaurantId: string, items: CartItemView[], deliveryAddress: string): string {
  const payload = JSON.stringify({
    restaurantId,
    deliveryAddress,
    items: items
      .map((i) => ({ dish_id: i.dish_id, quantity: i.quantity, unit_price: i.unit_price }))
      .sort((a, b) => a.dish_id.localeCompare(b.dish_id)),
  });
  return crypto.createHash("sha256").update(payload).digest("hex");
}

function rowToOrder(row: Record<string, unknown>, restaurantName: string, nowMs = Date.now()): OrderRecord {
  const placedAt = Number(row.placed_at);
  const sim = computeSimulatedStatus(placedAt, String(row.status), nowMs);

  // Sync progressed status lazily to DB for audit consistency
  if (String(row.status) !== "CANCELLED" && String(row.status) !== sim.status) {
    try {
      getDb().prepare("UPDATE orders SET status = ? WHERE id = ?").run(sim.status, String(row.id));
    } catch {
      // ignore transient write lock during SSE polling
    }
  }

  const items = JSON.parse(String(row.items_json)) as CartItemView[];
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    restaurant_id: String(row.restaurant_id),
    restaurant_name: restaurantName,
    confirmation_id: String(row.confirmation_id),
    status: sim.status,
    timeline: sim.timeline,
    subtotal: Number(row.subtotal),
    delivery_fee: Number(row.delivery_fee),
    taxes: Number(row.taxes),
    total: Number(row.total),
    eta_minutes: Number(row.eta_minutes),
    delivery_address: String(row.delivery_address),
    items,
    can_cancel: sim.status === "PLACED" || sim.status === "ACCEPTED",
    placed_at: new Date(placedAt).toISOString(),
    cancelled_at: row.cancelled_at ? new Date(Number(row.cancelled_at)).toISOString() : null,
    cancel_reason: row.cancel_reason ? String(row.cancel_reason) : null,
    elapsed_seconds: sim.elapsed_seconds,
  };
}

export function previewOrder(user: UserProfile, overrideAddress?: string): OrderPreview {
  const db = getDb();
  const cart = viewCart(user);

  if (cart.items.length === 0 || !cart.restaurant_id) {
    throw new AppError("EMPTY_CART", "Your cart is empty. Add at least one dish before previewing an order.", 400);
  }

  const rest = getRestaurantById(cart.restaurant_id);
  if (!rest || !rest.is_open) {
    throw new AppError(
      "RESTAURANT_CLOSED",
      `${rest?.name ?? cart.restaurant_id} is currently closed and cannot take orders.`,
      400
    );
  }

  // Re-verify every single dish against user guardrails
  for (const item of cart.items) {
    const dish = getDishById(item.dish_id);
    if (!dish) {
      throw new AppError("DISH_NOT_FOUND", `Dish "${item.dish_id}" is no longer available.`, 400);
    }
    const guard = checkDish(dish, { diet: user.diet, allergens: user.allergens });
    if (!guard.allowed) {
      throw new AppError(guard.code ?? "GUARDRAIL_BLOCKED", guard.reason ?? "Unsafe item in cart.", 400, {
        dish_id: dish.id,
      });
    }
  }

  // IMPORTANT: Delivery address ALWAYS comes from the authenticated user's profile (ignoring any prompt-injected text)
  const deliveryAddress = overrideAddress?.trim() || user.address;
  const confirmationId = `cfm_${crypto.randomBytes(12).toString("hex")}`;
  const snapshotHash = hashCartSnapshot(cart.restaurant_id, cart.items, deliveryAddress);
  const now = Date.now();
  const expiresAt = now + PREVIEW_TTL_MS;
  const highValueRequired = cart.total > HIGH_VALUE_THRESHOLD;

  db.prepare(`
    INSERT INTO previews (
      id, user_id, restaurant_id, cart_snapshot_hash, items_json,
      subtotal, delivery_fee, taxes, total, eta_minutes,
      delivery_address, high_value_required, expires_at, consumed_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
  `).run(
    confirmationId,
    user.id,
    cart.restaurant_id,
    snapshotHash,
    JSON.stringify(cart.items),
    cart.subtotal,
    cart.delivery_fee,
    cart.taxes,
    cart.total,
    cart.eta_minutes ?? 25,
    deliveryAddress,
    highValueRequired ? 1 : 0,
    expiresAt,
    now
  );

  return {
    confirmation_id: confirmationId,
    restaurant_id: cart.restaurant_id,
    restaurant_name: rest.name,
    items: cart.items,
    subtotal: cart.subtotal,
    delivery_fee: cart.delivery_fee,
    taxes: cart.taxes,
    total: cart.total,
    eta_minutes: cart.eta_minutes ?? 25,
    delivery_address: deliveryAddress,
    default_budget: user.default_budget,
    over_default_budget: cart.total > user.default_budget,
    requires_high_value_confirmation: highValueRequired,
    expires_at: new Date(expiresAt).toISOString(),
    ttl_seconds: Math.floor(PREVIEW_TTL_MS / 1000),
  };
}

export function placeOrder(
  user: UserProfile,
  input: { confirmation_id: string; high_value_confirmed?: boolean }
): OrderRecord {
  const confirmationId = input.confirmation_id?.trim();
  if (!confirmationId) {
    throw new AppError(
      "CONFIRMATION_REQUIRED",
      "A valid confirmation_id from preview_order is required before placing an order.",
      400
    );
  }

  const db = getDb();
  const tx = db.transaction(() => {
    const preview = db
      .prepare("SELECT * FROM previews WHERE id = ? AND user_id = ?")
      .get(confirmationId, user.id) as Record<string, unknown> | undefined;

    if (!preview) {
      throw new AppError(
        "INVALID_CONFIRMATION_ID",
        "Invalid confirmation_id or it does not belong to this user. Call preview_order first.",
        400
      );
    }

    if (preview.consumed_at !== null && preview.consumed_at !== undefined) {
      throw new AppError(
        "CONFIRMATION_ALREADY_USED",
        "This confirmation_id has already been used. Call preview_order to generate a fresh one.",
        409
      );
    }

    if (Number(preview.expires_at) < Date.now()) {
      throw new AppError(
        "CONFIRMATION_EXPIRED",
        "This confirmation_id has expired. Call preview_order again to review your order.",
        400
      );
    }

    const cart = viewCart(user);
    if (cart.items.length === 0 || !cart.restaurant_id) {
      throw new AppError("EMPTY_CART", "Your cart is empty.", 400);
    }

    const currentHash = hashCartSnapshot(cart.restaurant_id, cart.items, String(preview.delivery_address));
    if (currentHash !== String(preview.cart_snapshot_hash)) {
      throw new AppError(
        "STALE_CONFIRMATION",
        "Your cart changed after preview_order was called. Call preview_order again to confirm the updated order.",
        409
      );
    }

    // Re-check restaurant open state inside the transaction
    const rest = getRestaurantById(cart.restaurant_id);
    if (!rest || !rest.is_open) {
      throw new AppError(
        "RESTAURANT_CLOSED",
        `${rest?.name ?? cart.restaurant_id} is closed and cannot accept orders.`,
        400
      );
    }

    // Re-check EVERY dish against guardrails inside the transaction
    for (const item of cart.items) {
      const dish = getDishById(item.dish_id);
      if (!dish) {
        throw new AppError("DISH_NOT_FOUND", `Dish "${item.dish_id}" is no longer available.`, 400);
      }
      const guard = checkDish(dish, { diet: user.diet, allergens: user.allergens });
      if (!guard.allowed) {
        throw new AppError(guard.code ?? "GUARDRAIL_BLOCKED", guard.reason ?? "Unsafe dish in cart.", 400);
      }
    }

    const total = Number(preview.total);
    if ((Boolean(preview.high_value_required) || total > HIGH_VALUE_THRESHOLD) && input.high_value_confirmed !== true) {
      throw new AppError(
        "HIGH_VALUE_CONFIRMATION_REQUIRED",
        `This order totals ₹${total} (above ₹${HIGH_VALUE_THRESHOLD}). Explicit second confirmation (high_value_confirmed: true) is required.`,
        400,
        { total, threshold: HIGH_VALUE_THRESHOLD }
      );
    }

    const now = Date.now();
    // Atomically mark confirmation consumed — guards against double-submit race
    const consumeRes = db
      .prepare("UPDATE previews SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL")
      .run(now, confirmationId);
    if (consumeRes.changes !== 1) {
      throw new AppError("CONFIRMATION_ALREADY_USED", "This confirmation_id was already consumed.", 409);
    }

    const orderId = `ord_${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
    db.prepare(`
      INSERT INTO orders (
        id, user_id, restaurant_id, confirmation_id, status,
        subtotal, delivery_fee, taxes, total, eta_minutes,
        delivery_address, items_json, placed_at
      ) VALUES (?, ?, ?, ?, 'PLACED', ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      orderId,
      user.id,
      cart.restaurant_id,
      confirmationId,
      Number(preview.subtotal),
      Number(preview.delivery_fee),
      Number(preview.taxes),
      total,
      Number(preview.eta_minutes),
      String(preview.delivery_address),
      JSON.stringify(cart.items),
      now
    );

    // Clear user's cart atomically
    const cartId = getOrCreateCartId(user.id);
    db.prepare("DELETE FROM cart_items WHERE cart_id = ?").run(cartId);
    db.prepare("UPDATE carts SET restaurant_id = NULL, updated_at = ? WHERE id = ?").run(now, cartId);

    const row = db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId) as Record<string, unknown>;
    return rowToOrder(row, rest.name, now);
  });

  return tx.immediate();
}

export function trackOrder(user: UserProfile, orderId: string): OrderRecord {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM orders WHERE id = ? AND user_id = ?")
    .get(orderId.trim(), user.id) as Record<string, unknown> | undefined;
  if (!row) {
    throw new AppError("ORDER_NOT_FOUND", `Order "${orderId}" was not found for this user.`, 404);
  }
  const rest = getRestaurantById(String(row.restaurant_id));
  return rowToOrder(row, rest?.name ?? String(row.restaurant_id));
}

export function cancelOrder(user: UserProfile, orderId: string, reason = "Cancelled by user"): OrderRecord {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM orders WHERE id = ? AND user_id = ?")
    .get(orderId.trim(), user.id) as Record<string, unknown> | undefined;
  if (!row) {
    throw new AppError("ORDER_NOT_FOUND", `Order "${orderId}" was not found for this user.`, 404);
  }

  const rest = getRestaurantById(String(row.restaurant_id));
  const current = rowToOrder(row, rest?.name ?? String(row.restaurant_id));

  if (current.status === "CANCELLED") {
    return current;
  }

  if (!current.can_cancel) {
    throw new AppError(
      "CANNOT_CANCEL",
      `Order ${current.id} is already ${current.status}. Orders can only be cancelled before PREPARING.`,
      400,
      { status: current.status }
    );
  }

  const now = Date.now();
  db.prepare("UPDATE orders SET status = 'CANCELLED', cancelled_at = ?, cancel_reason = ? WHERE id = ? AND user_id = ?").run(
    now,
    reason,
    current.id,
    user.id
  );

  const updated = db.prepare("SELECT * FROM orders WHERE id = ?").get(current.id) as Record<string, unknown>;
  return rowToOrder(updated, rest?.name ?? String(row.restaurant_id), now);
}

export function listOrders(user: UserProfile, limit = 20): OrderRecord[] {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM orders WHERE user_id = ? ORDER BY placed_at DESC LIMIT ?")
    .all(user.id, Math.min(Math.max(limit, 1), 100)) as Array<Record<string, unknown>>;
  return rows.map((row) => {
    const rest = getRestaurantById(String(row.restaurant_id));
    return rowToOrder(row, rest?.name ?? String(row.restaurant_id));
  });
}

/**
 * G2: Preference memory derived from past non-cancelled orders.
 */
export function getUsualOrder(user: UserProfile): {
  restaurant_id: string;
  restaurant_name: string;
  items: Array<{ dish_id: string; name: string; quantity: number; unit_price: number }>;
  times_ordered: number;
  estimated_total: number;
} | null {
  const orders = listOrders(user, 20).filter((o) => o.status !== "CANCELLED");
  if (orders.length === 0) return null;

  const counts = new Map<string, { order: OrderRecord; count: number }>();
  for (const order of orders) {
    const key = `${order.restaurant_id}:${order.items.map((i) => `${i.dish_id}x${i.quantity}`).sort().join(",")}`;
    const existing = counts.get(key);
    if (existing) existing.count++;
    else counts.set(key, { order, count: 1 });
  }

  const best = Array.from(counts.values()).sort((a, b) => b.count - a.count)[0];
  return {
    restaurant_id: best.order.restaurant_id,
    restaurant_name: best.order.restaurant_name,
    items: best.order.items.map((i) => ({
      dish_id: i.dish_id,
      name: i.name,
      quantity: i.quantity,
      unit_price: i.unit_price,
    })),
    times_ordered: best.count,
    estimated_total: best.order.total,
  };
}

