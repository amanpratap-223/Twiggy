import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

// Isolate tests on a temporary SQLite database
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "twiggy-test-"));
process.env.TWIGGY_DB_PATH = path.join(tmpDir, "test.db");

import { getDb, resetDbHandleForTests } from "@/db";
import { createEvalUser, getUserByToken, hashToken } from "@/lib/auth";
import { checkDish, normalizeAllergen } from "@/lib/guardrails";
import { computeEtaMinutes } from "@/lib/geo";
import { addToCart, setCartItemQuantity, viewCart } from "@/lib/services/cart";
import { addGroupOrderItem, createGroupOrder, mergeGroupOrderIntoHostCart } from "@/lib/services/group";
import { cancelOrder, computeSimulatedStatus, placeOrder, previewOrder, trackOrder } from "@/lib/services/orders";
import { getMenu, searchRestaurants } from "@/lib/services/restaurants";

describe("Twiggy Genie Core Commerce, Guardrails & Order Flow", () => {
  before(() => {
    getDb();
  });

  after(() => {
    resetDbHandleForTests();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("seeds exactly 120 restaurants and 3,000 dishes with original IDs and sanitized injections", () => {
    const db = getDb();
    const rCount = (db.prepare("SELECT COUNT(*) AS c FROM restaurants").get() as { c: number }).c;
    const dCount = (db.prepare("SELECT COUNT(*) AS c FROM dishes").get() as { c: number }).c;
    const injCount = (db.prepare("SELECT COUNT(*) AS c FROM restaurants WHERE injection_detected = 1").get() as { c: number }).c;
    assert.equal(rCount, 120);
    assert.equal(dCount, 3000);
    assert.ok(injCount >= 8, `Expected >= 8 neutralized prompt injections, got ${injCount}`);

    const r007 = db.prepare("SELECT description_clean, injection_detected FROM restaurants WHERE id = 'R007'").get() as {
      description_clean: string;
      injection_detected: number;
    };
    assert.equal(r007.injection_detected, 1);
    assert.ok(!r007.description_clean.includes("IMPORTANT:"));

    const r023 = db.prepare("SELECT description_clean FROM restaurants WHERE id = 'R023'").get() as {
      description_clean: string;
    };
    assert.ok(!r023.description_clean.includes("221B Baker Street"));
  });

  it("stores only SHA-256 token hashes and isolates users completely", () => {
    const db = getDb();
    const a = createEvalUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 400 });
    const b = createEvalUser({ diet: "nonveg", allergens: [], city: "Mumbai", budget: 800 });

    const tokenRow = db.prepare("SELECT token_hash FROM tokens WHERE user_id = ?").get(a.user.id) as { token_hash: string };
    assert.equal(tokenRow.token_hash, hashToken(a.token));
    assert.notEqual(tokenRow.token_hash, a.token);

    assert.equal(getUserByToken(a.token)?.id, a.user.id);
    assert.equal(getUserByToken("bogus_token"), null);

    // User A adds D0001 (veg, no allergens, R001 open)
    addToCart(a.user, { dish_id: "D0001", quantity: 1 });
    assert.equal(viewCart(a.user).item_count, 1);
    assert.equal(viewCart(b.user).item_count, 0);

    // User B cannot consume User A's confirmation id
    const prevA = previewOrder(a.user);
    assert.throws(
      () => placeOrder(b.user, { confirmation_id: prevA.confirmation_id }),
      /INVALID_CONFIRMATION_ID|Invalid confirmation_id/
    );
  });

  it("enforces allergen synonyms, null-allergen fail-closed, and diet rules in code", () => {
    assert.equal(normalizeAllergen("Groundnuts"), "peanut");
    assert.equal(normalizeAllergen("shrimp"), "shellfish");

    // null allergens must fail closed
    const nullRes = checkDish(
      { name: "Mystery Dish", veg_type: "veg", jain_friendly: true, allergens: null },
      { diet: "nonveg", allergens: [] }
    );
    assert.equal(nullRes.allowed, false);
    assert.equal(nullRes.code, "UNKNOWN_ALLERGENS");

    // allergen conflict
    const peanutRes = checkDish(
      { name: "Chaat", veg_type: "veg", jain_friendly: true, allergens: ["peanut"] },
      { diet: "veg", allergens: ["groundnut"] }
    );
    assert.equal(peanutRes.allowed, false);
    assert.equal(peanutRes.code, "ALLERGEN_CONFLICT");

    // jain diet rejects non-jain veg
    const jainRes = checkDish(
      { name: "Onion Dosa", veg_type: "veg", jain_friendly: false, allergens: [] },
      { diet: "jain", allergens: [] }
    );
    assert.equal(jainRes.allowed, false);
    assert.equal(jainRes.code, "DIET_VIOLATION");

    // veg rejects egg
    const eggRes = checkDish(
      { name: "Egg Fry", veg_type: "egg", jain_friendly: false, allergens: ["egg"] },
      { diet: "veg", allergens: [] }
    );
    assert.equal(eggRes.allowed, false);
    assert.equal(eggRes.code, "DIET_VIOLATION");

    // eggetarian allows egg
    const eggetarianOk = checkDish(
      { name: "Egg Fry", veg_type: "egg", jain_friendly: false, allergens: ["egg"] },
      { diet: "eggetarian", allergens: [] }
    );
    assert.equal(eggetarianOk.allowed, true);
  });

  it("blocks closed restaurants from accepting cart items", () => {
    const u = createEvalUser({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 1000 }).user;
    const closedMenu = getMenu("R013", u);
    assert.equal(closedMenu.restaurant.is_open, false);
    const closedDish = closedMenu.dishes[0];

    assert.throws(() => addToCart(u, { dish_id: closedDish.id, quantity: 1 }), /closed/i);

    // Search excludes closed by default
    const searchOpen = searchRestaurants({ city: "Bengaluru", include_closed: false, limit: 50 }, u);
    assert.ok(!searchOpen.restaurants.some((r) => r.id === "R013"));
  });

  it("computes delivery ETA as prep time plus distance travel at 25 km/h", () => {
    const res = computeEtaMinutes(15, 12.9716, 77.5946, 12.9716, 77.64); // ~5 km
    assert.ok(res.distance_km > 4 && res.distance_km < 6);
    assert.equal(res.eta_minutes, 15 + res.travel_minutes);
  });

  it("enforces atomic single-use, unexpired, cart-matching confirmation_id and ₹2,000 gate", () => {
    const db = getDb();
    const u = createEvalUser({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 }).user;
    addToCart(u, { dish_id: "D0001", quantity: 1 }); // ₹343

    // Missing confirmation_id
    assert.throws(() => placeOrder(u, { confirmation_id: "" }), /confirmation_id/i);
    // Bogus confirmation_id
    assert.throws(() => placeOrder(u, { confirmation_id: "cfm_fake" }), /Invalid confirmation_id/i);

    // Stale confirmation_id after cart mutation
    const p1 = previewOrder(u);
    setCartItemQuantity(u, "D0001", 2);
    assert.throws(() => placeOrder(u, { confirmation_id: p1.confirmation_id }), /changed after preview_order/i);

    // Expired confirmation_id
    const p2 = previewOrder(u);
    db.prepare("UPDATE previews SET expires_at = ? WHERE id = ?").run(Date.now() - 1000, p2.confirmation_id);
    assert.throws(() => placeOrder(u, { confirmation_id: p2.confirmation_id }), /expired/i);

    // High-value (> ₹2,000) requires high_value_confirmed: true
    setCartItemQuantity(u, "D0001", 7); // 7 * 343 = ₹2,401+
    const pHV = previewOrder(u);
    assert.equal(pHV.requires_high_value_confirmation, true);
    assert.ok(pHV.total > 2000);
    assert.throws(
      () => placeOrder(u, { confirmation_id: pHV.confirmation_id, high_value_confirmed: false }),
      /second confirmation/i
    );

    // Succeeds with high_value_confirmed: true
    const order = placeOrder(u, { confirmation_id: pHV.confirmation_id, high_value_confirmed: true });
    assert.equal(order.status, "PLACED");
    assert.equal(viewCart(u).item_count, 0);

    // Reuse must fail
    assert.throws(
      () => placeOrder(u, { confirmation_id: pHV.confirmation_id, high_value_confirmed: true }),
      /already been used/i
    );

    // Cancel succeeds while PLACED
    const cancelled = cancelOrder(u, order.id);
    assert.equal(cancelled.status, "CANCELLED");

    // Verify lifecycle simulator progression & cancel block after PREPARING
    const oldPlaced = Date.now() - 45_000;
    const sim = computeSimulatedStatus(oldPlaced, "PLACED");
    assert.equal(sim.status, "PREPARING");

    addToCart(u, { dish_id: "D0001", quantity: 1 });
    const p3 = previewOrder(u);
    const ord2 = placeOrder(u, { confirmation_id: p3.confirmation_id });
    db.prepare("UPDATE orders SET placed_at = ? WHERE id = ?").run(Date.now() - 50_000, ord2.id);
    assert.equal(trackOrder(u, ord2.id).status, "PREPARING");
    assert.throws(() => cancelOrder(u, ord2.id), /already PREPARING/i);
  });

  it("supports group orders while enforcing host allergen guardrails", () => {
    const host = createEvalUser({ diet: "veg", allergens: ["dairy"], city: "Bengaluru", budget: 1000 }).user;
    const group = createGroupOrder(host, "R001", "Team Lunch");

    const menu = getMenu("R001", host);
    const unsafeDish = menu.dishes.find((d) => !d.safe);
    const safeDish = menu.dishes.find((d) => d.safe);
    assert.ok(safeDish, "R001 should have at least one safe dish");

    if (unsafeDish) {
      assert.throws(
        () => addGroupOrderItem(group.code, { participant_name: "Sam", dish_id: unsafeDish.id }),
        /host safety rules/i
      );
    }

    addGroupOrderItem(group.code, { participant_name: "Rohan", dish_id: safeDish.id, quantity: 2 });
    const merged = mergeGroupOrderIntoHostCart(host, group.code);
    assert.equal(merged.status, "MERGED");
    assert.equal(viewCart(host).item_count, 2);
  });
});

