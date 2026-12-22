"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, PackageCheck } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { LiveOrderCard } from "@/components/LiveOrderCard";
import type { OrderRecord, UserProfile } from "@/lib/types";

export default function OrdersPage() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      fetch("/api/auth/me").then((r) => (r.ok ? r.json() : { user: null })),
      fetch("/api/orders").then((r) => (r.ok ? r.json() : { orders: [] })),
    ])
      .then(([meData, ordData]) => {
        setUser(meData.user);
        setOrders(ordData.orders || []);
      })
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="min-h-screen bg-[#f7f6f2]">
      <Navbar user={user} />

      <main className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#16171d]">Your Orders</h1>
            <p className="mt-1 text-sm text-[#646775]">
              Track your meals live from kitchen prep right to your doorstep.
            </p>
          </div>
        </div>

        {loading ? (
          <div className="flex justify-center py-20">
            <Loader2 className="h-6 w-6 animate-spin text-[#f2542d]" />
          </div>
        ) : orders.length === 0 ? (
          <div className="mt-8 rounded-2xl border border-dashed border-[#dcd9d0] bg-white px-6 py-16 text-center">
            <PackageCheck className="mx-auto h-9 w-9 text-[#b8b5ab]" />
            <h3 className="mt-3 text-base font-bold text-[#16171d]">No orders yet</h3>
            <p className="mt-1 text-sm text-[#646775]">
              Ask Genie to find something delicious and confirm your first order!
            </p>
            <Link
              href="/"
              className="mt-4 inline-flex rounded-xl bg-[#f2542d] px-4 py-2 text-xs font-bold text-white hover:bg-[#dc431e]"
            >
              Open Genie Chat
            </Link>
          </div>
        ) : (
          <div className="mt-5 space-y-4">
            {orders.map((order) => (
              <LiveOrderCard
                key={order.id}
                initialOrder={order}
                onOrderUpdate={(updated) =>
                  setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)))
                }
              />
            ))}
          </div>
        )}
      </main>
    </div>
  );
}

