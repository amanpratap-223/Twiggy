import crypto from "node:crypto";
import { getDb } from "@/db";
import { checkDish } from "@/lib/guardrails";
import { AppError, type UserProfile } from "@/lib/types";
import { addToCart } from "./cart";
import { getDishById, getRestaurantById, parseDishRow } from "./restaurants";

export interface GroupOrderView {
  code: string;
  host_user_id: string;
  host_name: string;
  restaurant_id: string;
  restaurant_name: string;
  title: string;
  status: "OPEN" | "MERGED" | "CLOSED";
  items: Array<{
    id: string;
    participant_name: string;
    dish_id: string;
    dish_name: string;
    veg_type: string;
    unit_price: number;
    quantity: number;
    line_total: number;
  }>;
  total: number;
  created_at: string;
}

export function createGroupOrder(host: UserProfile, restaurantId: string, title?: string): GroupOrderView {
  const db = getDb();
  const rest = getRestaurantById(restaurantId);
  if (!rest) {
    throw new AppError("RESTAURANT_NOT_FOUND", `Restaurant "${restaurantId}" was not found.`, 404);
  }
  if (!rest.is_open) {
    throw new AppError("RESTAURANT_CLOSED", `${rest.name} is closed and cannot start a group order.`, 400);
  }

  const code = crypto.randomBytes(4).toString("hex").toUpperCase();
  db.prepare(`
    INSERT INTO group_orders (code, host_user_id, restaurant_id, title, status, created_at)
    VALUES (?, ?, ?, ?, 'OPEN', ?)
  `).run(code, host.id, rest.id, title?.trim() || `${host.name.split(" ")[0]}'s Group Order`, Date.now());

  return getGroupOrder(code);
}

export function getGroupOrder(code: string): GroupOrderView {
  const db = getDb();
  const group = db
    .prepare("SELECT g.*, u.name AS host_name FROM group_orders g JOIN users u ON u.id = g.host_user_id WHERE g.code = ?")
    .get(code.trim().toUpperCase()) as Record<string, unknown> | undefined;
  if (!group) {
    throw new AppError("GROUP_NOT_FOUND", `Group order "${code}" was not found.`, 404);
  }

  const rest = getRestaurantById(String(group.restaurant_id));
  const itemRows = db
    .prepare(
      `SELECT gi.id, gi.participant_name, gi.quantity, d.*
       FROM group_order_items gi
       JOIN dishes d ON d.id = gi.dish_id
       WHERE gi.group_code = ?
       ORDER BY gi.created_at ASC`
    )
    .all(String(group.code)) as Array<Record<string, unknown>>;

  const items = itemRows.map((row) => {
    const d = parseDishRow(row);
    const qty = Number(row.quantity);
    return {
      id: String(row.id),
      participant_name: String(row.participant_name),
      dish_id: d.id,
      dish_name: d.name,
      veg_type: d.veg_type,
      unit_price: d.price,
      quantity: qty,
      line_total: d.price * qty,
    };
  });

  return {
    code: String(group.code),
    host_user_id: String(group.host_user_id),
    host_name: String(group.host_name),
    restaurant_id: String(group.restaurant_id),
    restaurant_name: rest?.name ?? String(group.restaurant_id),
    title: String(group.title),
    status: String(group.status) as GroupOrderView["status"],
    items,
    total: items.reduce((s, i) => s + i.line_total, 0),
    created_at: new Date(Number(group.created_at)).toISOString(),
  };
}

export function addGroupOrderItem(
  code: string,
  input: { participant_name: string; dish_id: string; quantity?: number }
): GroupOrderView {
  const db = getDb();
  const group = db
    .prepare("SELECT * FROM group_orders WHERE code = ?")
    .get(code.trim().toUpperCase()) as Record<string, unknown> | undefined;
  if (!group) {
    throw new AppError("GROUP_NOT_FOUND", `Group order "${code}" was not found.`, 404);
  }
  if (String(group.status) !== "OPEN") {
    throw new AppError("GROUP_CLOSED", "This group order is no longer accepting items.", 400);
  }

  const dish = getDishById(input.dish_id);
  if (!dish || dish.restaurant_id !== String(group.restaurant_id)) {
    throw new AppError("INVALID_DISH", "Please select a dish from this group order's restaurant.", 400);
  }
  if (!dish.restaurant.is_open) {
    throw new AppError("RESTAURANT_CLOSED", `${dish.restaurant.name} is currently closed.`, 400);
  }

  // Enforce host's safety guardrails so merged orders never violate host's allergens/diet
  const hostRow = db.prepare("SELECT diet, allergens FROM users WHERE id = ?").get(String(group.host_user_id)) as {
    diet: string;
    allergens: string;
  };
  const guard = checkDish(dish, {
    diet: hostRow.diet as UserProfile["diet"],
    allergens: JSON.parse(hostRow.allergens || "[]"),
  });
  if (!guard.allowed) {
    throw new AppError(
      guard.code ?? "GUARDRAIL_BLOCKED",
      `Blocked by host safety rules: ${guard.reason}`,
      400
    );
  }

  const qty = Math.min(20, Math.max(1, Math.floor(input.quantity ?? 1)));
  db.prepare(`
    INSERT INTO group_order_items (id, group_code, participant_name, dish_id, quantity, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    `gi_${crypto.randomBytes(6).toString("hex")}`,
    String(group.code),
    input.participant_name.trim() || "Friend",
    dish.id,
    qty,
    Date.now()
  );

  return getGroupOrder(String(group.code));
}

export function mergeGroupOrderIntoHostCart(host: UserProfile, code: string) {
  const db = getDb();
  const group = getGroupOrder(code);
  if (group.host_user_id !== host.id) {
    throw new AppError("FORBIDDEN", "Only the group host can merge this group order into their cart.", 403);
  }
  if (group.items.length === 0) {
    throw new AppError("EMPTY_GROUP", "No items in this group order yet.", 400);
  }

  let first = true;
  for (const item of group.items) {
    addToCart(host, {
      dish_id: item.dish_id,
      quantity: item.quantity,
      replace_cart: first,
    });
    first = false;
  }

  db.prepare("UPDATE group_orders SET status = 'MERGED' WHERE code = ?").run(group.code);
  return getGroupOrder(group.code);
}

