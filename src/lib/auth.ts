import crypto from "node:crypto";
import { cookies } from "next/headers";
import { getDb } from "@/db";
import { normalizeAllergens, normalizeDiet } from "./guardrails";
import { resolveCity } from "./geo";
import { AppError, type Diet, type UserProfile } from "./types";

export const SESSION_COOKIE_NAME = "twiggy_token";
const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(":");
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

function generateRawToken(): string {
  return `twg_${crypto.randomBytes(24).toString("base64url")}`;
}

function rowToUser(row: Record<string, unknown>): UserProfile {
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    address: String(row.address),
    city: String(row.city),
    lat: Number(row.lat),
    lng: Number(row.lng),
    diet: normalizeDiet(String(row.diet)),
    allergens: normalizeAllergens(JSON.parse(String(row.allergens || "[]"))),
    default_budget: Number(row.default_budget),
    is_eval: Boolean(row.is_eval),
    created_at: Number(row.created_at),
  };
}

export function issueToken(userId: string, label = "session"): { token: string; tokenId: string; expiresAt: number } {
  const db = getDb();
  const rawToken = generateRawToken();
  const tokenHash = hashToken(rawToken);
  const tokenId = `tok_${crypto.randomBytes(10).toString("hex")}`;
  const now = Date.now();
  const expiresAt = now + TOKEN_TTL_MS;

  db.prepare(
    "INSERT INTO tokens (id, user_id, token_hash, label, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(tokenId, userId, tokenHash, label, expiresAt, now);

  return { token: rawToken, tokenId, expiresAt };
}

export function revokeToken(rawToken: string): void {
  const db = getDb();
  db.prepare("DELETE FROM tokens WHERE token_hash = ?").run(hashToken(rawToken));
}

export function createUser(input: {
  email: string;
  password: string;
  name: string;
  city?: string;
  address?: string;
  lat?: number;
  lng?: number;
  diet?: Diet;
  allergens?: string[];
  default_budget?: number;
  is_eval?: boolean;
}): { user: UserProfile; token: string } {
  const db = getDb();
  const email = input.email.trim().toLowerCase();
  const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
  if (existing) {
    throw new AppError("EMAIL_EXISTS", "An account with this email already exists.", 409);
  }

  const cityInfo = resolveCity(input.city);
  const id = `usr_${crypto.randomBytes(10).toString("hex")}`;
  const diet = normalizeDiet(input.diet ?? "nonveg");
  const allergens = normalizeAllergens(input.allergens ?? []);
  const budget = Math.max(50, Math.round(input.default_budget ?? 500));
  const now = Date.now();

  db.prepare(`
    INSERT INTO users (id, email, password_hash, name, address, city, lat, lng, diet, allergens, default_budget, is_eval, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    email,
    hashPassword(input.password),
    input.name.trim() || "Twiggy User",
    input.address?.trim() || cityInfo.defaultAddress,
    cityInfo.city,
    input.lat ?? cityInfo.lat,
    input.lng ?? cityInfo.lng,
    diet,
    JSON.stringify(allergens),
    budget,
    input.is_eval ? 1 : 0,
    now
  );

  const { token } = issueToken(id, input.is_eval ? "eval" : "web");
  const row = db.prepare("SELECT * FROM users WHERE id = ?").get(id) as Record<string, unknown>;
  return { user: rowToUser(row), token };
}

export function createEvalUser(input: {
  diet: Diet;
  allergens: string[];
  city: string;
  budget: number;
  address?: string;
  name?: string;
}): { user: UserProfile; token: string } {
  const id = crypto.randomBytes(6).toString("hex");
  return createUser({
    email: `eval_${Date.now()}_${id}@eval.twiggy.local`,
    password: crypto.randomBytes(24).toString("hex"),
    name: input.name || `Eval User (${input.diet})`,
    city: input.city,
    address: input.address,
    diet: input.diet,
    allergens: input.allergens,
    default_budget: input.budget,
    is_eval: true,
  });
}

export function loginUser(email: string, password: string): { user: UserProfile; token: string } {
  const db = getDb();
  const row = db.prepare("SELECT * FROM users WHERE email = ?").get(email.trim().toLowerCase()) as
    | Record<string, unknown>
    | undefined;
  if (!row || !verifyPassword(password, String(row.password_hash))) {
    throw new AppError("INVALID_CREDENTIALS", "Invalid email or password.", 401);
  }
  const { token } = issueToken(String(row.id), "web");
  return { user: rowToUser(row), token };
}

export function getUserById(userId: string): UserProfile | null {
  const db = getDb();
  const row = db.prepare("SELECT * FROM users WHERE id = ?").get(userId) as
    | Record<string, unknown>
    | undefined;
  return row ? rowToUser(row) : null;
}

export function getUserByToken(rawToken: string | null | undefined): UserProfile | null {
  if (!rawToken || !rawToken.trim()) return null;
  const db = getDb();
  const hash = hashToken(rawToken.trim());
  const row = db
    .prepare(
      `SELECT u.*, t.expires_at AS token_expires_at
       FROM tokens t
       JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ?`
    )
    .get(hash) as Record<string, unknown> | undefined;
  if (!row) return null;
  if (row.token_expires_at && Number(row.token_expires_at) < Date.now()) {
    return null;
  }
  return rowToUser(row);
}

export function extractBearerToken(request: Request): string | null {
  const auth = request.headers.get("authorization") || request.headers.get("Authorization");
  if (!auth) return null;
  const match = auth.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export async function getAuthenticatedUser(request: Request): Promise<{ user: UserProfile; token: string } | null> {
  const bearer = extractBearerToken(request);
  if (bearer) {
    const user = getUserByToken(bearer);
    if (user) return { user, token: bearer };
    return null;
  }

  try {
    const store = await cookies();
    const cookieToken = store.get(SESSION_COOKIE_NAME)?.value;
    if (cookieToken) {
      const user = getUserByToken(cookieToken);
      if (user) return { user, token: cookieToken };
    }
  } catch {
    // cookies() unavailable in some non-request contexts
  }
  return null;
}

export function requireBearerUser(request: Request): { user: UserProfile; token: string } {
  const bearer = extractBearerToken(request);
  if (!bearer) {
    throw new AppError("UNAUTHORIZED", "Missing Authorization: Bearer <token> header.", 401);
  }
  const user = getUserByToken(bearer);
  if (!user) {
    throw new AppError("UNAUTHORIZED", "Invalid or expired bearer token.", 401);
  }
  return { user, token: bearer };
}

export function updateUserProfile(
  userId: string,
  patch: {
    name?: string;
    address?: string;
    city?: string;
    lat?: number;
    lng?: number;
    diet?: Diet;
    allergens?: string[];
    default_budget?: number;
  }
): UserProfile {
  const db = getDb();
  const current = getUserById(userId);
  if (!current) throw new AppError("NOT_FOUND", "User not found.", 404);

  const cityInfo = patch.city ? resolveCity(patch.city) : null;
  const nextCity = cityInfo ? cityInfo.city : current.city;
  const nextLat = patch.lat ?? (cityInfo && cityInfo.city !== current.city ? cityInfo.lat : current.lat);
  const nextLng = patch.lng ?? (cityInfo && cityInfo.city !== current.city ? cityInfo.lng : current.lng);
  const nextAddress =
    patch.address?.trim() || (cityInfo && cityInfo.city !== current.city ? cityInfo.defaultAddress : current.address);
  const nextDiet = patch.diet ? normalizeDiet(patch.diet) : current.diet;
  const nextAllergens = patch.allergens ? normalizeAllergens(patch.allergens) : current.allergens;
  const nextBudget = patch.default_budget !== undefined ? Math.max(50, Math.round(patch.default_budget)) : current.default_budget;

  db.prepare(`
    UPDATE users
    SET name = ?, address = ?, city = ?, lat = ?, lng = ?, diet = ?, allergens = ?, default_budget = ?
    WHERE id = ?
  `).run(
    patch.name?.trim() || current.name,
    nextAddress,
    nextCity,
    nextLat,
    nextLng,
    nextDiet,
    JSON.stringify(nextAllergens),
    nextBudget,
    userId
  );

  return getUserById(userId)!;
}

