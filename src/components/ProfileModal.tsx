"use client";

import { useState } from "react";
import { ShieldCheck, X, Loader2 } from "lucide-react";
import type { Diet, UserProfile } from "@/lib/types";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"];
const ALLERGENS = ["peanut", "dairy", "gluten", "soy", "tree_nut", "egg", "shellfish"];
const DIETS: Array<{ value: Diet; label: string; desc: string }> = [
  { value: "veg", label: "Vegetarian", desc: "Strictly no meat or egg" },
  { value: "jain", label: "Jain", desc: "Strictly Jain-friendly veg dishes" },
  { value: "eggetarian", label: "Eggetarian", desc: "Veg & egg dishes allowed" },
  { value: "nonveg", label: "Non-Veg", desc: "All dishes (allergens still blocked)" },
];

export function ProfileModal({
  user,
  onClose,
  onSaved,
}: {
  user: UserProfile;
  onClose: () => void;
  onSaved: (updated: UserProfile) => void;
}) {
  const [name, setName] = useState(user.name);
  const [city, setCity] = useState(user.city);
  const [address, setAddress] = useState(user.address);
  const [diet, setDiet] = useState<Diet>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [budget, setBudget] = useState(String(user.default_budget));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleAllergen(a: string) {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          city,
          address,
          diet,
          allergens,
          default_budget: Math.max(50, Number(budget) || 500),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Failed to update profile");
      onSaved(data.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save profile");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg rounded-2xl border border-[#e7e5df] bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between">
          <div>
            <div className="flex items-center gap-2 text-[#16171d]">
              <ShieldCheck className="h-5 w-5 text-emerald-600" />
              <h2 className="text-lg font-bold">Dietary &amp; Delivery Profile</h2>
            </div>
            <p className="mt-0.5 text-xs text-[#646775]">
              We automatically filter menus and flag allergens based on your preferences.
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#646775] hover:bg-[#f2f0ea] hover:text-[#16171d]"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="mt-5 space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs font-semibold text-[#424552]">Name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#dcd9d0] px-3 py-2 text-sm outline-none focus:border-[#f2542d]"
                required
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-[#424552]">City</label>
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#dcd9d0] bg-white px-3 py-2 text-sm outline-none focus:border-[#f2542d]"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-[#424552]">Delivery Address</label>
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[#dcd9d0] px-3 py-2 text-sm outline-none focus:border-[#f2542d]"
              required
            />
          </div>

          <div>
            <label className="text-xs font-semibold text-[#424552]">Dietary Preference</label>
            <div className="mt-1.5 grid grid-cols-2 gap-2">
              {DIETS.map((d) => (
                <button
                  key={d.value}
                  type="button"
                  onClick={() => setDiet(d.value)}
                  className={`rounded-xl border px-3 py-2 text-left transition ${
                    diet === d.value
                      ? "border-[#f2542d] bg-[#fff1ec] text-[#16171d]"
                      : "border-[#e7e5df] hover:border-[#d1cec4]"
                  }`}
                >
                  <div className="text-xs font-bold">{d.label}</div>
                  <div className="text-[11px] text-[#646775]">{d.desc}</div>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-[#424552]">Allergens to Avoid</label>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {ALLERGENS.map((a) => {
                const active = allergens.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    onClick={() => toggleAllergen(a)}
                    className={`rounded-full border px-3 py-1 text-xs font-medium capitalize transition ${
                      active
                        ? "border-rose-300 bg-rose-50 text-rose-800"
                        : "border-[#e2dfd8] bg-[#faf9f6] text-[#585b68] hover:border-[#ccc8bd]"
                    }`}
                  >
                    {active ? `✕ No ${a.replace("_", " ")}` : a.replace("_", " ")}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-[#424552]">Default Budget (₹)</label>
            <input
              type="number"
              min={50}
              max={100000}
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              className="mt-1 w-36 rounded-xl border border-[#dcd9d0] px-3 py-2 text-sm outline-none focus:border-[#f2542d]"
            />
          </div>

          {error && <p className="text-xs font-medium text-rose-600">{error}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[#dcd9d0] px-4 py-2 text-sm font-medium text-[#585b68] hover:bg-[#f2f0ea]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#f2542d] px-5 py-2 text-sm font-semibold text-white transition hover:bg-[#dc431e] disabled:opacity-50"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Save profile
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

