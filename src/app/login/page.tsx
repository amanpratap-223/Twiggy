"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Flame, Loader2, ShieldCheck, Sparkles, Terminal } from "lucide-react";
import type { Diet } from "@/lib/types";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"];
const ALLERGENS = ["peanut", "dairy", "gluten", "soy", "tree_nut", "egg", "shellfish"];

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("demo@twiggy.app");
  const [password, setPassword] = useState("twiggy123");
  const [name, setName] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [address, setAddress] = useState("");
  const [diet, setDiet] = useState<Diet>("veg");
  const [allergens, setAllergens] = useState<string[]>(["peanut"]);
  const [budget, setBudget] = useState("500");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleAllergen(a: string) {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const endpoint = mode === "login" ? "/api/auth/login" : "/api/auth/signup";
      const payload =
        mode === "login"
          ? { email, password }
          : {
              email,
              password,
              name,
              city,
              address: address.trim() || undefined,
              diet,
              allergens,
              default_budget: Math.max(50, Number(budget) || 500),
            };
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Authentication failed");
      router.push("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to authenticate");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#f7f6f2] px-4 py-10">
      <div className="grid w-full max-w-4xl grid-cols-1 overflow-hidden rounded-3xl border border-[#e7e5df] bg-white shadow-lg md:grid-cols-[1fr_1.1fr]">
        {/* Left brand panel */}
        <div className="flex flex-col justify-between bg-[#16171d] p-8 text-white">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#f2542d]">
                <Flame className="h-5 w-5" />
              </span>
              <span className="text-xl font-bold tracking-tight">
                Twiggy
              </span>
            </div>

            <h1 className="mt-8 text-2xl font-bold leading-snug tracking-tight">
              Delicious food, delivered fresh to your doorstep.
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-[#a8abb8]">
              Explore 120+ local favourites and 3,000+ dishes across Bengaluru, Mumbai,
              Delhi, Hyderabad, Pune, and Chennai — tailored to your taste and diet.
            </p>

            <div className="mt-7 space-y-3 text-xs text-[#d5d7e0]">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" />
                <span>Personalized veg, Jain &amp; allergy-safe menus</span>
              </div>
              <div className="flex items-center gap-2.5">
                <Terminal className="h-4 w-4 text-[#ff8c42] shrink-0" />
                <span>Clear price breakdowns &amp; order review before checkout</span>
              </div>
              <div className="flex items-center gap-2.5">
                <Sparkles className="h-4 w-4 text-amber-300 shrink-0" />
                <span>Order by chat or voice, group baskets &amp; live tracking</span>
              </div>
            </div>
          </div>

          <div className="mt-8 rounded-2xl border border-white/10 bg-white/5 p-3.5 text-xs">
            <div className="font-semibold text-white/90">Try a demo account</div>
            <div className="mt-1 font-mono text-[11px] text-[#a8abb8]">
              demo@twiggy.app / twiggy123
            </div>
            <div className="mt-0.5 text-[11px] text-emerald-300">
              Bengaluru • Veg • No peanuts • ₹500 budget
            </div>
          </div>
        </div>

        {/* Right form panel */}
        <div className="p-7 sm:p-9">
          <div className="inline-flex rounded-xl bg-[#f4f2ec] p-1">
            <button
              type="button"
              onClick={() => setMode("login")}
              className={`rounded-lg px-4 py-1.5 text-xs font-bold transition ${
                mode === "login" ? "bg-white text-[#16171d] shadow-xs" : "text-[#646775]"
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("signup");
                setEmail("");
                setPassword("");
              }}
              className={`rounded-lg px-4 py-1.5 text-xs font-bold transition ${
                mode === "signup" ? "bg-white text-[#16171d] shadow-xs" : "text-[#646775]"
              }`}
            >
              Create account
            </button>
          </div>

          <form onSubmit={handleSubmit} className="mt-6 space-y-3.5">
            {mode === "signup" && (
              <div>
                <label className="text-xs font-semibold text-[#424552]">Full name</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Priya Verma"
                  className="mt-1 w-full rounded-xl border border-[#dcd9d0] px-3.5 py-2 text-sm outline-none focus:border-[#f2542d]"
                  required
                />
              </div>
            )}

            <div>
              <label className="text-xs font-semibold text-[#424552]">Email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="mt-1 w-full rounded-xl border border-[#dcd9d0] px-3.5 py-2 text-sm outline-none focus:border-[#f2542d]"
                required
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-[#424552]">Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="mt-1 w-full rounded-xl border border-[#dcd9d0] px-3.5 py-2 text-sm outline-none focus:border-[#f2542d]"
                required
              />
            </div>

            {mode === "signup" && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-semibold text-[#424552]">City</label>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-[#dcd9d0] bg-white px-3 py-2 text-sm outline-none focus:border-[#f2542d]"
                    >
                      {CITIES.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-[#424552]">Diet</label>
                    <select
                      value={diet}
                      onChange={(e) => setDiet(e.target.value as Diet)}
                      className="mt-1 w-full rounded-xl border border-[#dcd9d0] bg-white px-3 py-2 text-sm outline-none focus:border-[#f2542d]"
                    >
                      <option value="veg">Vegetarian</option>
                      <option value="jain">Jain</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Non-Veg</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-[1fr_110px] gap-3">
                  <div>
                    <label className="text-xs font-semibold text-[#424552]">Delivery address</label>
                    <input
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Leave blank for city default"
                      className="mt-1 w-full rounded-xl border border-[#dcd9d0] px-3 py-2 text-sm outline-none focus:border-[#f2542d]"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-[#424552]">Budget (₹)</label>
                    <input
                      type="number"
                      value={budget}
                      onChange={(e) => setBudget(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-[#dcd9d0] px-3 py-2 text-sm outline-none focus:border-[#f2542d]"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-xs font-semibold text-[#424552]">Allergens to block</label>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {ALLERGENS.map((a) => {
                      const active = allergens.includes(a);
                      return (
                        <button
                          key={a}
                          type="button"
                          onClick={() => toggleAllergen(a)}
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium capitalize transition ${
                            active
                              ? "border-rose-300 bg-rose-50 text-rose-800"
                              : "border-[#e2dfd8] text-[#646775]"
                          }`}
                        >
                          {active ? `No ${a.replace("_", " ")}` : a.replace("_", " ")}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {error && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-medium text-rose-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#f2542d] px-4 py-2.5 text-sm font-bold text-white transition hover:bg-[#dc431e] disabled:opacity-50"
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              {mode === "login" ? "Sign in to Twiggy" : "Create account & start ordering"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

