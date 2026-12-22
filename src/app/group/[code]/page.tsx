"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Flame, Loader2, Plus, ShieldCheck, Users } from "lucide-react";
import type { DishSummary } from "@/lib/types";
import type { GroupOrderView } from "@/lib/services/group";

export default function GroupOrderPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  const router = useRouter();
  const [group, setGroup] = useState<GroupOrderView | null>(null);
  const [menu, setMenu] = useState<DishSummary[]>([]);
  const [friendName, setFriendName] = useState("");
  const [loading, setLoading] = useState(true);
  const [merging, setMerging] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const res = await fetch(`/api/group/${encodeURIComponent(code)}`);
    const data = await res.json();
    if (!res.ok) {
      setError(data.message || "Group order not found.");
    } else {
      setGroup(data.group);
      setMenu(data.menu || []);
    }
    setLoading(false);
  }

  useEffect(() => {
    load();
  }, [code]);

  async function addItem(dishId: string) {
    if (!friendName.trim()) {
      setToast("Enter your name first so everyone knows whose item this is!");
      return;
    }
    const res = await fetch(`/api/group/${encodeURIComponent(code)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ participant_name: friendName.trim(), dish_id: dishId, quantity: 1 }),
    });
    const data = await res.json();
    if (!res.ok) {
      setToast(`Blocked: ${data.message}`);
    } else {
      setGroup(data.group);
      setToast("Added to group order!");
    }
    setTimeout(() => setToast(null), 3000);
  }

  async function mergeToHostCart() {
    setMerging(true);
    try {
      const res = await fetch(`/api/group/${encodeURIComponent(code)}`, { method: "PUT" });
      const data = await res.json();
      if (!res.ok) {
        setToast(data.message || "Sign in as the host to merge.");
      } else {
        router.push("/");
      }
    } finally {
      setMerging(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f7f6f2]">
        <Loader2 className="h-6 w-6 animate-spin text-[#f2542d]" />
      </div>
    );
  }

  if (error || !group) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#f7f6f2] p-6 text-center">
        <h1 className="text-xl font-bold text-[#16171d]">Group order unavailable</h1>
        <p className="mt-1 text-sm text-[#646775]">{error}</p>
        <Link href="/" className="mt-4 rounded-xl bg-[#f2542d] px-4 py-2 text-xs font-bold text-white">
          Go home
        </Link>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f7f6f2] py-8 px-4">
      <div className="mx-auto max-w-5xl">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#e7e5df] bg-white p-5 shadow-xs">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#f2542d]">
              <Users className="h-4 w-4" />
              <span>Group Order • Code {group.code}</span>
            </div>
            <h1 className="mt-1 text-2xl font-bold text-[#16171d]">{group.title}</h1>
            <p className="text-xs text-[#646775]">
              Hosted by {group.host_name} • Restaurant: <strong>{group.restaurant_name}</strong>
            </p>
          </div>

          <div className="text-right">
            <div className="text-xs text-[#646775]">Matches host&apos;s dietary preferences</div>
            <button
              onClick={mergeToHostCart}
              disabled={merging || group.items.length === 0 || group.status !== "OPEN"}
              className="mt-2 rounded-xl bg-[#16171d] px-4 py-2 text-xs font-bold text-white hover:bg-[#2a2c38] disabled:opacity-40"
            >
              {merging ? "Merging..." : "Host: Merge into Cart"}
            </button>
          </div>
        </div>

        {toast && (
          <div className="mt-3 rounded-xl border border-[#f5cfc4] bg-[#fff8f5] px-4 py-2 text-xs font-semibold text-[#dc431e]">
            {toast}
          </div>
        )}

        <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[1fr_340px]">
          <div className="rounded-2xl border border-[#e7e5df] bg-white p-5 shadow-xs">
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <label className="text-xs font-bold text-[#16171d]">Your name:</label>
              <input
                value={friendName}
                onChange={(e) => setFriendName(e.target.value)}
                placeholder="e.g. Rohan"
                className="flex-1 rounded-xl border border-[#dcd9d0] px-3 py-1.5 text-sm outline-none focus:border-[#f2542d]"
              />
            </div>

            <div className="space-y-2.5">
              {menu.map((dish) => (
                <div
                  key={dish.id}
                  className="flex items-center justify-between rounded-xl border border-[#efede7] px-3.5 py-2.5"
                >
                  <div>
                    <div className="text-sm font-semibold text-[#16171d]">{dish.name}</div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[#646775]">
                      <span className="font-bold text-[#16171d]">₹{dish.price}</span>
                      <span className="inline-flex items-center gap-0.5">
                        <Flame className="h-3 w-3 text-[#f2542d]" />
                        {dish.spice_level}/5
                      </span>
                      <span className="capitalize">{dish.veg_type}</span>
                      {dish.allergens && dish.allergens.length > 0 && (
                        <span>Contains: {dish.allergens.join(", ")}</span>
                      )}
                    </div>
                  </div>

                  <button
                    onClick={() => addItem(dish.id)}
                    className="inline-flex items-center gap-1 rounded-xl bg-[#f2542d] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#dc431e]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add
                  </button>
                </div>
              ))}
            </div>
          </div>

          <aside className="h-fit rounded-2xl border border-[#e7e5df] bg-white p-5 shadow-xs">
            <h2 className="flex items-center gap-1.5 text-sm font-bold text-[#16171d]">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              Group Basket ({group.items.length})
            </h2>
            {group.items.length === 0 ? (
              <p className="mt-3 text-xs text-[#646775]">No items added yet.</p>
            ) : (
              <div className="mt-3 space-y-2">
                {group.items.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between rounded-xl bg-[#faf9f6] px-3 py-2 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-[#16171d]">
                        {item.quantity}× {item.dish_name}
                      </div>
                      <div className="text-[11px] text-[#646775]">Added by {item.participant_name}</div>
                    </div>
                    <span className="font-bold">₹{item.line_total}</span>
                  </div>
                ))}
                <div className="flex justify-between border-t border-[#efede7] pt-3 text-sm font-bold text-[#16171d]">
                  <span>Estimated Subtotal</span>
                  <span>₹{group.total}</span>
                </div>
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}

