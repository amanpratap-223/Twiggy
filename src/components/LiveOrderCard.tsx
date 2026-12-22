"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Clock, Bike, ChefHat, XCircle, Loader2, Radio } from "lucide-react";
import type { OrderRecord } from "@/lib/types";

const STEPS = [
  { key: "PLACED", label: "Placed", icon: Clock },
  { key: "ACCEPTED", label: "Accepted", icon: CheckCircle2 },
  { key: "PREPARING", label: "Preparing", icon: ChefHat },
  { key: "OUT_FOR_DELIVERY", label: "On the way", icon: Bike },
  { key: "DELIVERED", label: "Delivered", icon: CheckCircle2 },
] as const;

export function LiveOrderCard({
  initialOrder,
  onOrderUpdate,
  compact = false,
}: {
  initialOrder: OrderRecord;
  onOrderUpdate?: (order: OrderRecord) => void;
  compact?: boolean;
}) {
  const [order, setOrder] = useState<OrderRecord>(initialOrder);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    setOrder(initialOrder);
  }, [initialOrder.id]);

  useEffect(() => {
    if (order.status === "DELIVERED" || order.status === "CANCELLED") {
      setConnected(false);
      return;
    }

    const es = new EventSource(`/api/orders/${encodeURIComponent(order.id)}/stream`);
    es.onopen = () => setConnected(true);
    es.addEventListener("order", (e) => {
      try {
        const next = JSON.parse((e as MessageEvent).data) as OrderRecord;
        setOrder(next);
        onOrderUpdate?.(next);
      } catch {
        // ignore parse glitch
      }
    });
    es.onerror = () => {
      setConnected(false);
      es.close();
    };
    return () => {
      es.close();
      setConnected(false);
    };
  }, [order.id, order.status === "DELIVERED" || order.status === "CANCELLED"]);

  async function handleCancel() {
    setCancelling(true);
    setError(null);
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(order.id)}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message || "Could not cancel order.");
      } else {
        setOrder(data);
        onOrderUpdate?.(data);
      }
    } catch {
      setError("Network error while cancelling.");
    } finally {
      setCancelling(false);
    }
  }

  const activeIndex = STEPS.findIndex((s) => s.key === order.status);
  const isCancelled = order.status === "CANCELLED";

  return (
    <div
      className={`rounded-2xl border bg-white ${
        isCancelled ? "border-rose-200" : "border-[#e7e5df]"
      } ${compact ? "p-3.5" : "p-5"} shadow-xs`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-semibold text-[#646775]">{order.id}</span>
            {connected && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                <Radio className="h-3 w-3 animate-pulse" />
                Live
              </span>
            )}
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wide uppercase ${
                isCancelled
                  ? "bg-rose-100 text-rose-700"
                  : order.status === "DELIVERED"
                    ? "bg-emerald-100 text-emerald-800"
                    : "bg-[#fff1ec] text-[#dc431e]"
              }`}
            >
              {order.status.replace(/_/g, " ")}
            </span>
          </div>
          <h4 className="mt-1 text-sm font-bold text-[#16171d]">{order.restaurant_name}</h4>
          <p className="text-xs text-[#646775]">
            {order.items.map((i) => `${i.quantity}× ${i.name}`).join(", ")} • ₹{order.total}
          </p>
        </div>

        <div className="text-right">
          {!isCancelled && order.status !== "DELIVERED" && (
            <p className="text-xs font-semibold text-[#16171d]">ETA {order.eta_minutes} mins</p>
          )}
          <p className="text-[11px] text-[#7a7d8a]">{order.elapsed_seconds}s elapsed</p>
        </div>
      </div>

      {/* Progress steps */}
      {!isCancelled ? (
        <div className="mt-4 grid grid-cols-5 gap-1.5">
          {STEPS.map((step, idx) => {
            const Icon = step.icon;
            const done = idx < activeIndex || order.status === "DELIVERED";
            const active = idx === activeIndex && order.status !== "DELIVERED";
            return (
              <div key={step.key} className="flex flex-col items-center gap-1.5 text-center">
                <div
                  className={`flex h-7 w-7 items-center justify-center rounded-full transition-all ${
                    done
                      ? "bg-emerald-600 text-white"
                      : active
                        ? "bg-[#f2542d] text-white ring-4 ring-[#f2542d]/15"
                        : "bg-[#f2f0ea] text-[#9b9ea9]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                </div>
                <span
                  className={`text-[10px] font-medium leading-tight ${
                    done || active ? "text-[#16171d]" : "text-[#8e919d]"
                  }`}
                >
                  {step.label}
                </span>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="mt-3 flex items-center gap-2 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">
          <XCircle className="h-4 w-4 shrink-0" />
          <span>Order cancelled{order.cancel_reason ? `: ${order.cancel_reason}` : "."}</span>
        </div>
      )}

      {!compact && (
        <p className="mt-3 text-xs text-[#646775]">Delivering to: {order.delivery_address}</p>
      )}

      {error && <p className="mt-2 text-xs font-medium text-rose-600">{error}</p>}

      {order.can_cancel && (
        <div className="mt-3 flex items-center justify-between border-t border-[#f0eee8] pt-2.5">
          <span className="text-[11px] text-[#646775]">Free cancel before PREPARING</span>
          <button
            onClick={handleCancel}
            disabled={cancelling}
            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
          >
            {cancelling ? <Loader2 className="h-3 w-3 animate-spin" /> : <XCircle className="h-3 w-3" />}
            Cancel order
          </button>
        </div>
      )}
    </div>
  );
}

