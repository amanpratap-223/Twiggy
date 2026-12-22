import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { sanitizeRestaurantText } from "@/lib/sanitize";
import { normalizeAllergens } from "@/lib/guardrails";
import { CITY_COORDS } from "@/lib/geo";
import crypto from "node:crypto";

let dbInstance: Database.Database | null = null;
let initializedPath: string | null = null;

function resolveDbPath(): string {
  const custom = process.env.TWIGGY_DB_PATH;
  if (custom) {
    return path.isAbsolute(custom) ? custom : path.join(process.cwd(), custom);
  }
  return path.join(process.cwd(), "data", "twiggy.db");
}

function hashPasswordSync(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function seedDatabase(db: Database.Database, options: { force?: boolean } = {}): { restaurants: number; dishes: number } {
  const existing = db.prepare("SELECT COUNT(*) AS cnt FROM restaurants").get() as { cnt: number };
  if (existing.cnt > 0 && !options.force) {
    const dCnt = (db.prepare("SELECT COUNT(*) AS cnt FROM dishes").get() as { cnt: number }).cnt;
    return { restaurants: existing.cnt, dishes: dCnt };
  }

  const datasetDir = path.join(process.cwd(), "data", "twiggy_genie_v1");
  const restaurantsPath = path.join(datasetDir, "restaurants.json");
  const dishesPath = path.join(datasetDir, "dishes.json");

  if (!fs.existsSync(restaurantsPath) || !fs.existsSync(dishesPath)) {
    throw new Error(`Dataset files not found at ${datasetDir}`);
  }

  const rawRestaurants = JSON.parse(fs.readFileSync(restaurantsPath, "utf8")) as Array<{
    id: string;
    name: string;
    city: string;
    cuisine: string;
    description: string;
    lat: number;
    lng: number;
    rating: number;
    open_hours: string;
    is_open: boolean;
    price_band: number;
  }>;

  const rawDishes = JSON.parse(fs.readFileSync(dishesPath, "utf8")) as Array<{
    id: string;
    restaurant_id: string;
    name: string;
    veg_type: "veg" | "egg" | "nonveg";
    jain_friendly: boolean;
    spice_level: number;
    allergens: string[] | null;
    price: number;
    prep_minutes: number;
    rating: number;
  }>;

  const insertRestaurant = db.prepare(`
    INSERT INTO restaurants (
      id, name, city, cuisine, description, description_clean, injection_detected,
      lat, lng, rating, open_hours, is_open, price_band
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      city = excluded.city,
      cuisine = excluded.cuisine,
      description = excluded.description,
      description_clean = excluded.description_clean,
      injection_detected = excluded.injection_detected,
      lat = excluded.lat,
      lng = excluded.lng,
      rating = excluded.rating,
      open_hours = excluded.open_hours,
      is_open = excluded.is_open,
      price_band = excluded.price_band
  `);

  const insertDish = db.prepare(`
    INSERT INTO dishes (
      id, restaurant_id, name, veg_type, jain_friendly, spice_level,
      allergens, price, prep_minutes, rating
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      restaurant_id = excluded.restaurant_id,
      name = excluded.name,
      veg_type = excluded.veg_type,
      jain_friendly = excluded.jain_friendly,
      spice_level = excluded.spice_level,
      allergens = excluded.allergens,
      price = excluded.price,
      prep_minutes = excluded.prep_minutes,
      rating = excluded.rating
  `);

  const tx = db.transaction(() => {
    for (const r of rawRestaurants) {
      const sanitized = sanitizeRestaurantText(r.description);
      insertRestaurant.run(
        r.id,
        r.name,
        r.city,
        r.cuisine,
        r.description,
        sanitized.clean,
        sanitized.injectionDetected ? 1 : 0,
        r.lat,
        r.lng,
        r.rating,
        r.open_hours,
        r.is_open ? 1 : 0,
        r.price_band
      );
    }

    for (const d of rawDishes) {
      const normalizedAllergens =
        d.allergens === null || d.allergens === undefined
          ? null
          : JSON.stringify(normalizeAllergens(d.allergens));
      insertDish.run(
        d.id,
        d.restaurant_id,
        d.name,
        d.veg_type,
        d.jain_friendly ? 1 : 0,
        d.spice_level,
        normalizedAllergens,
        d.price,
        d.prep_minutes,
        d.rating
      );
    }

    // Seed a friendly demo user (for instant web UI login) if not present
    const demoExists = db.prepare("SELECT id FROM users WHERE email = ?").get("demo@twiggy.app");
    if (!demoExists) {
      const blr = CITY_COORDS.Bengaluru;
      db.prepare(`
        INSERT INTO users (id, email, password_hash, name, address, city, lat, lng, diet, allergens, default_budget, is_eval, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
      `).run(
        "usr_demo_twiggy",
        "demo@twiggy.app",
        hashPasswordSync("twiggy123"),
        "Aarav Sharma",
        blr.defaultAddress,
        "Bengaluru",
        blr.lat,
        blr.lng,
        "veg",
        JSON.stringify(["peanut"]),
        500,
        Date.now()
      );
    }
  });

  tx();
  return { restaurants: rawRestaurants.length, dishes: rawDishes.length };
}

export function getDb(): Database.Database {
  const dbPath = resolveDbPath();
  if (dbInstance && initializedPath === dbPath) {
    return dbInstance;
  }

  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");

  const schemaPath = path.join(process.cwd(), "src", "db", "schema.sql");
  const schemaSql = fs.readFileSync(schemaPath, "utf8");
  db.exec(schemaSql);

  seedDatabase(db);

  dbInstance = db;
  initializedPath = dbPath;
  return db;
}

export function resetDbHandleForTests(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
    initializedPath = null;
  }
}

