"use client";

import { useEffect, useState } from "react";
import { Clock, Flame, Loader2, Search, ShieldCheck, Star, X, Plus } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import type { DishSummary, RestaurantRecord, UserProfile } from "@/lib/types";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"];

export default function RestaurantsPage() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [restaurants, setRestaurants] = useState<RestaurantRecord[]>([]);
  const [cuisines, setCuisines] = useState<string[]>([]);
  const [city, setCity] = useState("Bengaluru");
  const [cuisine, setCuisine] = useState("");
  const [query, setQuery] = useState("");
  const [maxEta, setMaxEta] = useState("");
  const [includeClosed, setIncludeClosed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [selectedRest, setSelectedRest] = useState<RestaurantRecord | null>(null);
  const [menuDishes, setMenuDishes] = useState<DishSummary[]>([]);
  const [menuLoading, setMenuLoading] = useState(false);
  const [toast, setToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => (r.ok ? r.json() : { user: null }))
      .then((d) => {
        if (d.user) {
          setUser(d.user);
          setCity(d.user.city);
        }
      });
  }, []);

  async function loadRestaurants() {
    setLoading(true);
    try {
      const sp = new URLSearchParams({ city, include_closed: String(includeClosed), limit: "40" });
      if (cuisine) sp.set("cuisine", cuisine);
      if (query.trim()) sp.set("q", query.trim());
      if (maxEta) sp.set("max_eta", maxEta);
      const res = await fetch(`/api/restaurants?${sp.toString()}`);
      const data = await res.json();
      setRestaurants(data.restaurants || []);
      if (data.cuisines) setCuisines(data.cuisines);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadRestaurants();
  }, [city, cuisine, includeClosed, maxEta]);

  async function openMenu(rest: RestaurantRecord) {
    setSelectedRest(rest);
    setMenuLoading(true);
    try {
      const res = await fetch(`/api/restaurants/${encodeURIComponent(rest.id)}/menu`);
      const data = await res.json();
      setMenuDishes(data.dishes || []);
    } finally {
      setMenuLoading(false);
    }
  }

  async function handleAdd(dishId: string) {
    const res = await fetch("/api/cart/items", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dish_id: dishId, quantity: 1 }),
    });
    const data = await res.json();
    if (!res.ok) {
      setToast({ type: "err", msg: `${data.code || "BLOCKED"}: ${data.message}` });
    } else {
      setToast({ type: "ok", msg: `Added ${dishId} to cart! Total: ₹${data.total}` });
    }
    setTimeout(() => setToast(null), 3500);
  }

  return (
    <div className="min-h-screen bg-[#f7f6f2]">
      <Navbar user={user} />

      <main className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#16171d]">Explore Restaurants</h1>
            <p className="mt-1 text-sm text-[#646775]">
              Freshly prepared dishes from top-rated kitchens near you, with accurate delivery times.
            </p>
          </div>
          <span className="rounded-full bg-white border border-[#e7e5df] px-3 py-1 text-xs font-semibold text-[#424552]">
            {restaurants.length} matches in {city}
          </span>
        </div>

        {/* Filters */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            loadRestaurants();
          }}
          className="mt-5 flex flex-wrap items-center gap-2.5 rounded-2xl border border-[#e7e5df] bg-white p-3.5 shadow-xs"
        >
          <div className="flex min-w-[200px] flex-1 items-center gap-2 rounded-xl border border-[#e2dfd8] bg-[#faf9f6] px-3 py-2">
            <Search className="h-4 w-4 text-[#7a7d8a]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search restaurant or dish..."
              className="w-full bg-transparent text-sm outline-none"
            />
          </div>

          <select
            value={city}
            onChange={(e) => setCity(e.target.value)}
            className="rounded-xl border border-[#e2dfd8] bg-white px-3 py-2 text-sm outline-none"
          >
            {CITIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>

          <select
            value={cuisine}
            onChange={(e) => setCuisine(e.target.value)}
            className="rounded-xl border border-[#e2dfd8] bg-white px-3 py-2 text-sm outline-none"
          >
            <option value="">All cuisines</option>
            {cuisines.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>

          <select
            value={maxEta}
            onChange={(e) => setMaxEta(e.target.value)}
            className="rounded-xl border border-[#e2dfd8] bg-white px-3 py-2 text-sm outline-none"
          >
            <option value="">Any ETA</option>
            <option value="25">≤ 25 mins</option>
            <option value="30">≤ 30 mins</option>
            <option value="40">≤ 40 mins</option>
          </select>

          <label className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#e2dfd8] px-3 py-2 text-xs font-medium text-[#585b68]">
            <input
              type="checkbox"
              checked={includeClosed}
              onChange={(e) => setIncludeClosed(e.target.checked)}
              className="accent-[#f2542d]"
            />
            Show closed
          </label>

          <button
            type="submit"
            className="rounded-xl bg-[#f2542d] px-4 py-2 text-xs font-bold text-white hover:bg-[#dc431e]"
          >
            Search
          </button>
        </form>

        {/* Toast */}
        {toast && (
          <div
            className={`fixed bottom-5 right-5 z-50 rounded-xl border px-4 py-2.5 text-xs font-semibold shadow-lg ${
              toast.type === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-rose-200 bg-rose-50 text-rose-800"
            }`}
          >
            {toast.msg}
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-20 text-[#646775]">
            <Loader2 className="h-6 w-6 animate-spin text-[#f2542d]" />
          </div>
        ) : (
          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {restaurants.map((rest) => (
              <div
                key={rest.id}
                onClick={() => openMenu(rest)}
                className={`cursor-pointer rounded-2xl border bg-white p-4 shadow-xs transition hover:-translate-y-0.5 hover:border-[#f2542d]/60 hover:shadow-md ${
                  rest.is_open ? "border-[#e7e5df]" : "border-rose-200 opacity-75"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[10px] text-[#7a7d8a]">{rest.id}</span>
                      {!rest.is_open && (
                        <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                          CLOSED
                        </span>
                      )}
                    </div>
                    <h3 className="mt-1 text-base font-bold text-[#16171d]">{rest.name}</h3>
                    <p className="text-xs font-medium text-[#f2542d]">{rest.cuisine}</p>
                  </div>

                  <div className="flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-xs font-bold text-white">
                    <Star className="h-3 w-3 fill-white" />
                    {rest.rating.toFixed(1)}
                  </div>
                </div>

                <p className="mt-2 line-clamp-2 text-xs text-[#646775]">{rest.description_clean}</p>

                <div className="mt-3 flex items-center justify-between border-t border-[#f0eee8] pt-2.5 text-xs text-[#585b68]">
                  <span className="inline-flex items-center gap-1 font-medium">
                    <Clock className="h-3.5 w-3.5 text-[#f2542d]" />
                    {rest.eta_minutes ?? "–"} mins ({rest.distance_km ?? "–"} km)
                  </span>
                  <span className="font-semibold text-[#16171d]">
                    from ₹{rest.min_price ?? "–"}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      {/* Menu Drawer */}
      {selectedRest && (
        <div className="fixed inset-0 z-40 flex justify-end bg-black/35 backdrop-blur-xs">
          <div className="flex h-full w-full max-w-xl flex-col bg-white shadow-2xl">
            <div className="flex items-start justify-between border-b border-[#e7e5df] px-5 py-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs text-[#7a7d8a]">{selectedRest.id}</span>
                  {!selectedRest.is_open && (
                    <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                      CLOSED — orders blocked
                    </span>
                  )}
                </div>
                <h2 className="mt-0.5 text-lg font-bold text-[#16171d]">{selectedRest.name}</h2>
                <p className="text-xs text-[#646775]">
                  {selectedRest.cuisine} • {selectedRest.city} • {selectedRest.open_hours}
                </p>
              </div>
              <button
                onClick={() => setSelectedRest(null)}
                className="rounded-lg p-1.5 text-[#646775] hover:bg-[#f2f0ea]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto px-5 py-4">
              {menuLoading ? (
                <div className="flex justify-center py-12">
                  <Loader2 className="h-5 w-5 animate-spin text-[#f2542d]" />
                </div>
              ) : (
                menuDishes.map((dish) => (
                  <div
                    key={dish.id}
                    className={`flex items-center justify-between gap-3 rounded-xl border p-3 ${
                      dish.safe === false ? "border-rose-100 bg-rose-50/40" : "border-[#e7e5df] bg-white"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`h-2.5 w-2.5 rounded-full ${
                            dish.veg_type === "veg"
                              ? "bg-emerald-600"
                              : dish.veg_type === "egg"
                                ? "bg-amber-500"
                                : "bg-rose-600"
                          }`}
                        />
                        <span className="text-sm font-semibold text-[#16171d]">{dish.name}</span>
                        <span className="font-mono text-[10px] text-[#8e919d]">{dish.id}</span>
                        {dish.jain_friendly && (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                            Jain
                          </span>
                        )}
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#646775]">
                        <span className="font-bold text-[#16171d]">₹{dish.price}</span>
                        <span className="inline-flex items-center gap-0.5">
                          <Flame className="h-3 w-3 text-[#f2542d]" />
                          Spice {dish.spice_level}/5
                        </span>
                        <span>{dish.eta_minutes ?? dish.prep_minutes}m</span>
                        {dish.allergens && dish.allergens.length > 0 && (
                          <span className="text-amber-700">Allergens: {dish.allergens.join(", ")}</span>
                        )}
                      </div>

                      {dish.safe === false && dish.blocked_reason && (
                        <div className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-rose-700">
                          <ShieldCheck className="h-3 w-3 shrink-0" />
                          <span>Blocked: {dish.blocked_reason}</span>
                        </div>
                      )}
                    </div>

                    <button
                      onClick={() => handleAdd(dish.id)}
                      className={`inline-flex shrink-0 items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                        !selectedRest.is_open || dish.safe === false
                          ? "border border-rose-200 bg-white text-rose-700 hover:bg-rose-50"
                          : "bg-[#f2542d] text-white hover:bg-[#dc431e]"
                      }`}
                      title={dish.safe === false ? "Conflicts with your dietary or allergy preferences" : "Add to cart"}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

