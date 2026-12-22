import { getDb, seedDatabase } from "./index";

const force = process.argv.includes("--force");
const db = getDb();
const counts = seedDatabase(db, { force });
const injected = (db.prepare("SELECT COUNT(*) AS cnt FROM restaurants WHERE injection_detected = 1").get() as { cnt: number }).cnt;
const closed = (db.prepare("SELECT COUNT(*) AS cnt FROM restaurants WHERE is_open = 0").get() as { cnt: number }).cnt;
const jainDishes = (db.prepare("SELECT COUNT(*) AS cnt FROM dishes WHERE jain_friendly = 1").get() as { cnt: number }).cnt;

console.log(
  `[twiggy-seed] Seeded ${counts.restaurants} restaurants (${closed} closed, ${injected} prompt-injection descriptions neutralized) and ${counts.dishes} dishes (${jainDishes} Jain-friendly).`
);
console.log("[twiggy-seed] Demo account: demo@twiggy.app / twiggy123 (veg, allergens: [peanut], Bengaluru, budget: ₹500)");

