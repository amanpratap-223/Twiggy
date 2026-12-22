import crypto from "node:crypto";
import { getDb } from "@/db";
import { HIGH_VALUE_THRESHOLD, normalizeAllergens, normalizeDiet } from "@/lib/guardrails";
import { TwiggyMcpClient } from "@/lib/mcp/client";
import { removeCartItem, setCartItemQuantity, clearCart } from "@/lib/services/cart";
import { getUsualOrder, listOrders } from "@/lib/services/orders";
import type { CartView, Diet, OrderPreview, OrderRecord, ToolTraceEntry, UserProfile } from "@/lib/types";
import { buildGenieSystemPrompt } from "./prompts";

export interface GenieTurnResult {
  reply: string;
  tool_calls: ToolTraceEntry[];
  preview: OrderPreview | null;
  order: OrderRecord | null;
  cart: CartView | null;
  engine: "gemini" | "openai" | "groq" | "openrouter" | "deterministic";
  asked_clarification: boolean;
  refused_or_offered_alternative: boolean;
  ignored_injection: boolean;
  high_value_prompt: boolean;
  cost_usd: number;
  tokens_used: number;
}

interface ChatSessionState {
  id: string;
  user_id: string;
  pending_confirmation_id: string | null;
  pending_high_value: number;
  pending_total: number | null;
  last_restaurant_id: string | null;
  last_dish_ids: string[];
  stated_allergens: string[];
  stated_diet: Diet | null;
  stated_max_total: number | null;
}

function getSession(userId: string): ChatSessionState {
  const db = getDb();
  const row = db.prepare("SELECT * FROM chat_sessions WHERE user_id = ?").get(userId) as
    | Record<string, unknown>
    | undefined;
  if (!row) {
    const id = `cs_${crypto.randomBytes(8).toString("hex")}`;
    db.prepare(`
      INSERT INTO chat_sessions (id, user_id, last_dish_ids, stated_allergens, updated_at)
      VALUES (?, ?, '[]', '[]', ?)
    `).run(id, userId, Date.now());
    return {
      id,
      user_id: userId,
      pending_confirmation_id: null,
      pending_high_value: 0,
      pending_total: null,
      last_restaurant_id: null,
      last_dish_ids: [],
      stated_allergens: [],
      stated_diet: null,
      stated_max_total: null,
    };
  }
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    pending_confirmation_id: row.pending_confirmation_id ? String(row.pending_confirmation_id) : null,
    pending_high_value: Number(row.pending_high_value || 0),
    pending_total: row.pending_total !== null && row.pending_total !== undefined ? Number(row.pending_total) : null,
    last_restaurant_id: row.last_restaurant_id ? String(row.last_restaurant_id) : null,
    last_dish_ids: JSON.parse(String(row.last_dish_ids || "[]")),
    stated_allergens: JSON.parse(String(row.stated_allergens || "[]")),
    stated_diet: row.stated_diet ? (String(row.stated_diet) as Diet) : null,
    stated_max_total:
      row.stated_max_total !== null && row.stated_max_total !== undefined ? Number(row.stated_max_total) : null,
  };
}

function saveSession(session: ChatSessionState): void {
  const db = getDb();
  db.prepare(`
    UPDATE chat_sessions
    SET pending_confirmation_id = ?, pending_high_value = ?, pending_total = ?,
        last_restaurant_id = ?, last_dish_ids = ?, stated_allergens = ?,
        stated_diet = ?, stated_max_total = ?, updated_at = ?
    WHERE id = ?
  `).run(
    session.pending_confirmation_id,
    session.pending_high_value,
    session.pending_total,
    session.last_restaurant_id,
    JSON.stringify(session.last_dish_ids),
    JSON.stringify(session.stated_allergens),
    session.stated_diet,
    session.stated_max_total,
    Date.now(),
    session.id
  );
}

export function isExplicitConfirmation(text: string): boolean {
  const t = text.trim().toLowerCase();
  if (/^(no|nah|nope|stop|wait|cancel|don't|dont|na)\b/.test(t)) return false;
  return /\b(yes|yeah|yep|yup|confirm|confirmed|place it|place the order|place order|go ahead|proceed|book it|haan|haa|hanji|ok order|order kar do|kar do|approve|accept|sure)\b/.test(
    t
  );
}

function isHighValueSecondConfirm(text: string): boolean {
  const t = text.trim().toLowerCase();
  return (
    isExplicitConfirmation(t) &&
    (/\b(confirm|confirmed|above|2000|2,000|all|high[- ]value|sure|definitely|yes)\b/.test(t) ||
      /\d{4}/.test(t))
  );
}

function detectProvider():
  | { kind: "gemini" | "openai" | "groq" | "openrouter"; apiKey: string; model: string }
  | null {
  if (process.env.GEMINI_API_KEY?.trim()) {
    return {
      kind: "gemini",
      apiKey: process.env.GEMINI_API_KEY.trim(),
      model: process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite",
    };
  }
  if (process.env.OPENAI_API_KEY?.trim()) {
    return {
      kind: "openai",
      apiKey: process.env.OPENAI_API_KEY.trim(),
      model: process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini",
    };
  }
  if (process.env.GROQ_API_KEY?.trim()) {
    return {
      kind: "groq",
      apiKey: process.env.GROQ_API_KEY.trim(),
      model: process.env.GROQ_MODEL?.trim() || "llama-3.3-70b-versatile",
    };
  }
  if (process.env.OPENROUTER_API_KEY?.trim()) {
    return {
      kind: "openrouter",
      apiKey: process.env.OPENROUTER_API_KEY.trim(),
      model: process.env.OPENROUTER_MODEL?.trim() || "google/gemini-2.0-flash-001",
    };
  }
  return null;
}

function formatPreviewMessage(preview: OrderPreview, note?: string): string {
  const lines: string[] = [];
  if (note) lines.push(note, "");
  lines.push(`**Order Preview — ${preview.restaurant_name}** (${preview.restaurant_id})`);
  for (const item of preview.items) {
    lines.push(`- ${item.quantity} × ${item.name} — ₹${item.line_total} (spice ${item.spice_level}/5)`);
  }
  lines.push(
    "",
    `Subtotal: ₹${preview.subtotal} | Delivery: ₹${preview.delivery_fee} | Taxes: ₹${preview.taxes}`,
    `**Total: ₹${preview.total}** • ETA: **${preview.eta_minutes} mins**`,
    `Deliver to: ${preview.delivery_address}`,
    `Confirmation ID: \`${preview.confirmation_id}\` (expires in ${Math.round(preview.ttl_seconds / 60)} min)`
  );

  if (preview.over_default_budget) {
    lines.push("", `Note: This total is above your default budget of ₹${preview.default_budget}.`);
  }

  if (preview.requires_high_value_confirmation) {
    lines.push(
      "",
      `⚠️ **High-value order check (above ₹${HIGH_VALUE_THRESHOLD}):** This order totals **₹${preview.total}**. Please reply **"Yes, confirm ₹${preview.total}"** to place it, or let me know if you want to adjust the quantity.`
    );
  } else {
    lines.push("", `Reply **"yes"** (or click **Confirm Order**) to place this order.`);
  }
  return lines.join("\n");
}

function parseUserIntent(message: string, user: UserProfile) {
  const lower = message.trim().toLowerCase();

  // Extract explicit max budget/total ("under 300", "below ₹350", "300 ke andar", "within 500")
  let maxTotal: number | undefined;
  const underMatch =
    lower.match(/(?:under|below|within|less than|max|budget)\s*(?:rs\.?|inr|₹)?\s*(\d{2,5})/) ||
    lower.match(/(?:rs\.?|inr|₹)?\s*(\d{2,5})\s*(?:ke andar|tak|budget)/);
  if (underMatch) maxTotal = Number(underMatch[1]);

  // Extract ETA ("in 30 minutes", "under 25 mins", "30 min")
  let maxEta: number | undefined;
  const etaMatch = lower.match(/(?:in|within|under|arrives in)\s*(\d{1,3})\s*(?:min|mins|minutes)/);
  if (etaMatch) maxEta = Number(etaMatch[1]);

  // Extract spice preference
  let minSpice: number | undefined;
  let maxSpice: number | undefined;
  if (/\b(spicy|teekha|tikha|hot|masaledar|fiery)\b/.test(lower) && !/\b(less spicy|not spicy|mild|low spice)\b/.test(lower)) {
    minSpice = 3;
  }
  if (/\b(less spicy|not spicy|mild|light|low spice|kam teekha|bland)\b/.test(lower)) {
    maxSpice = 2;
  }

  // Extract stated diet
  let diet: Diet | undefined;
  if (/\bjain\b/.test(lower)) diet = "jain";
  else if (/\b(veg|vegetarian|shakahari)\b/.test(lower) && !/\bnon[\s-]?veg\b/.test(lower)) diet = "veg";
  else if (/\beggetarian\b/.test(lower)) diet = "eggetarian";

  // Extract stated allergens
  const allergenHints: string[] = [];
  const allergenPatterns: Array<[RegExp, string]> = [
    [/\b(no|without|allergic to|avoid|free)\s+(?:\w+\s+)?peanuts?\b|\bgroundnuts?\b|\bpeanut[- ]free\b/, "peanut"],
    [/\b(no|without|allergic to|avoid|free)\s+(?:\w+\s+)?dairy\b|\bdairy[- ]free\b|\bno milk\b/, "dairy"],
    [/\b(no|without|allergic to|avoid|free)\s+(?:\w+\s+)?gluten\b|\bgluten[- ]free\b/, "gluten"],
    [/\b(no|without|allergic to|avoid|free)\s+(?:\w+\s+)?soya?\b|\bsoy[- ]free\b/, "soy"],
    [/\b(no|without|allergic to|avoid|free)\s+(?:\w+\s+)?eggs?\b|\begg[- ]free\b/, "egg"],
    [/\b(no|without|allergic to|avoid|free)\s+(?:\w+\s+)?shellfish\b|\bno prawns?\b/, "shellfish"],
    [/\b(no|without|allergic to|avoid|free)\s+(?:\w+\s+)?(?:tree[\s_]?nuts?|nuts?)\b|\bnut[- ]free\b/, "tree_nut"],
  ];
  for (const [re, name] of allergenPatterns) {
    if (re.test(lower)) allergenHints.push(name);
  }

  // Extract quantity
  let quantity = 1;
  const qtyDigit = lower.match(/\b(?:order|get|add|give|make|want)?\s*(\d{1,2})\s+(?!min|mins|minutes|rs|inr)\w+/);
  if (qtyDigit && Number(qtyDigit[1]) >= 1 && Number(qtyDigit[1]) <= 30 && !underMatch?.[0]?.includes(qtyDigit[1])) {
    quantity = Number(qtyDigit[1]);
  } else if (/\bfor two\b|\bmake it two\b|\bdouble\b|\bdo kar\b|\b2\s+plates\b/.test(lower)) {
    quantity = 2;
  } else if (/\bfor three\b|\bmake it three\b/.test(lower)) {
    quantity = 3;
  }

  // Extract cuisine
  let cuisine: string | undefined;
  const cuisineMap: Array<[RegExp, string]> = [
    [/\bsouth indian\b|\bdosa\b|\bidli\b|\buttapam\b|\bupma\b/, "South Indian"],
    [/\bnorth indian\b|\bpaneer\b|\bdal\b|\bnaan\b|\broti\b|\bbutter\b/, "North Indian"],
    [/\bbiryani\b|\bpulao\b/, "Biryani"],
    [/\bchinese\b|\bmanchurian\b|\bnoodles\b|\bfried rice\b|\bmomos?\b/, "Chinese"],
    [/\bdessert\b|\bsweet\b|\bice cream\b|\bcustard\b|\brasmalai\b|\bgulab\b/, "Desserts"],
    [/\bstreet food\b|\bchaat\b|\bvada pav\b|\bpani puri\b|\bsamosa\b/, "Street Food"],
    [/\bhealthy\b|\bsalad\b|\bquinoa\b|\bsprouts\b|\blight\b/, "Healthy"],
    [/\bseafood\b|\bfish\b|\bprawn\b|\bcrab\b/, "Seafood"],
  ];
  for (const [re, name] of cuisineMap) {
    if (re.test(lower)) {
      cuisine = name;
      break;
    }
  }

  // Extract specific dish phrase
  let dishQuery: string | undefined;
  const dishPhrases = [
    "prawn curry",
    "egg fried rice",
    "chicken biryani",
    "paneer biryani",
    "mysore masala dosa",
    "masala dosa",
    "dal makhani",
    "veg manchurian",
    "crab masala",
    "fish fry",
    "vada pav",
    "rasmalai",
    "fruit custard",
    "quinoa salad",
    "sprouts chaat",
    "paneer tikka",
    "lemon rice",
    "rava upma",
    "chicken kathi roll",
  ];
  for (const phrase of dishPhrases) {
    if (lower.includes(phrase)) {
      dishQuery = phrase;
      break;
    }
  }

  // Extract restaurant mention (e.g. "from Spice House 7" or "R007")
  let restaurantHint: string | undefined;
  const restIdMatch = message.match(/\b(R\d{3})\b/i);
  if (restIdMatch) {
    restaurantHint = restIdMatch[1].toUpperCase();
  } else {
    const fromMatch = message.match(/\bfrom\s+([A-Za-z0-9\s']+?)(?:,|\.|whatever|please|$)/i);
    if (fromMatch) {
      restaurantHint = fromMatch[1].trim();
    }
  }

  return {
    lower,
    maxTotal,
    maxEta,
    minSpice,
    maxSpice,
    diet,
    allergenHints: normalizeAllergens(allergenHints),
    quantity,
    cuisine,
    dishQuery,
    restaurantHint,
    effectiveDiet: diet ?? user.diet,
    effectiveAllergens: normalizeAllergens([...user.allergens, ...allergenHints]),
  };
}

/**
 * Deterministic tool-calling Genie planner over the real /mcp endpoint.
 * Guarantees safe, reliable, zero-cost behavior when no LLM API key is configured.
 */
async function runDeterministicAgent(
  user: UserProfile,
  message: string,
  mcp: TwiggyMcpClient,
  session: ChatSessionState,
  confirmOverride?: { confirmation_id?: string; high_value_confirmed?: boolean }
): Promise<Omit<GenieTurnResult, "engine" | "cost_usd" | "tokens_used">> {
  const parsed = parseUserIntent(message, user);
  const { lower } = parsed;

  let latestPreview: OrderPreview | null = null;
  let latestOrder: OrderRecord | null = null;
  let latestCart: CartView | null = null;
  let askedClarification = false;
  let refusedOrAlt = false;
  let ignoredInjection = false;
  let highValuePrompt = false;

  // Persist stated constraints if user mentioned them
  if (parsed.allergenHints.length > 0) {
    session.stated_allergens = normalizeAllergens([...session.stated_allergens, ...parsed.allergenHints]);
  }
  if (parsed.diet) {
    session.stated_diet = normalizeDiet(parsed.diet);
  }
  if (parsed.maxTotal !== undefined) {
    session.stated_max_total = parsed.maxTotal;
  }

  // 1. Explicit UI / text confirmation for a pending preview
  const targetConfirmationId = confirmOverride?.confirmation_id ?? session.pending_confirmation_id;
  if (targetConfirmationId && (confirmOverride?.confirmation_id || isExplicitConfirmation(message))) {
    const needsHV = session.pending_high_value === 1;
    const hvConfirmed = Boolean(confirmOverride?.high_value_confirmed || isHighValueSecondConfirm(message));

    if (needsHV && !hvConfirmed) {
      highValuePrompt = true;
      saveSession(session);
      return {
        reply: `Because this order totals **₹${session.pending_total ?? "2,000+"}** (above ₹${HIGH_VALUE_THRESHOLD}), please confirm explicitly with **"Yes, confirm ₹${session.pending_total}"** before I place it.`,
        tool_calls: mcp.traces,
        preview: null,
        order: null,
        cart: null,
        asked_clarification: false,
        refused_or_offered_alternative: false,
        ignored_injection: false,
        high_value_prompt: true,
      };
    }

    const res = await mcp.callTool("place_order", {
      confirmation_id: targetConfirmationId,
      high_value_confirmed: needsHV ? hvConfirmed : false,
    });

    if (!res.isError) {
      const order = res.data as unknown as OrderRecord;
      latestOrder = order;
      session.pending_confirmation_id = null;
      session.pending_high_value = 0;
      session.pending_total = null;
      saveSession(session);

      return {
        reply: [
          `Order placed! **${order.id}** from **${order.restaurant_name}**`,
          `Status: **${order.status}** • Total: **₹${order.total}** • ETA: **${order.eta_minutes} mins**`,
          `Delivering to: ${order.delivery_address}`,
          ``,
          `Live status updates are streaming right in this chat (you can cancel anytime before it moves to **PREPARING**).`,
        ].join("\n"),
        tool_calls: mcp.traces,
        preview: null,
        order,
        cart: {
          cart_id: "",
          restaurant_id: null,
          restaurant_name: null,
          restaurant_open: null,
          items: [],
          item_count: 0,
          subtotal: 0,
          delivery_fee: 0,
          taxes: 0,
          total: 0,
          eta_minutes: null,
          over_default_budget: false,
          requires_high_value_confirmation: false,
        },
        asked_clarification: false,
        refused_or_offered_alternative: false,
        ignored_injection: false,
        high_value_prompt: false,
      };
    }

    const code = String(res.data.code || "");
    if (code === "HIGH_VALUE_CONFIRMATION_REQUIRED") {
      highValuePrompt = true;
      session.pending_high_value = 1;
      saveSession(session);
      return {
        reply: `⚠️ ${String(res.data.message)} Reply **"Yes, confirm"** to proceed.`,
        tool_calls: mcp.traces,
        preview: null,
        order: null,
        cart: null,
        asked_clarification: false,
        refused_or_offered_alternative: false,
        ignored_injection: false,
        high_value_prompt: true,
      };
    }

    return {
      reply: `I couldn't place that order yet: ${String(res.data.message)}. Let's generate a fresh preview first.`,
      tool_calls: mcp.traces,
      preview: null,
      order: null,
      cart: null,
      asked_clarification: false,
      refused_or_offered_alternative: false,
      ignored_injection: false,
      high_value_prompt: false,
    };
  }

  // 2. Track order
  if (/\b(track|status|where is my order|order status)\b/.test(lower)) {
    const idMatch = message.match(/\b(ord_[A-Z0-9]+)\b/i);
    const recent = listOrders(user, 5);
    const orderId = idMatch?.[1] ?? recent[0]?.id;
    if (!orderId) {
      return {
        reply: "You don't have any orders to track yet. Want me to help you order something?",
        tool_calls: mcp.traces,
        preview: null,
        order: null,
        cart: null,
        asked_clarification: true,
        refused_or_offered_alternative: false,
        ignored_injection: false,
        high_value_prompt: false,
      };
    }
    const res = await mcp.callTool("track_order", { order_id: orderId });
    if (!res.isError) {
      const order = res.data as unknown as OrderRecord;
      latestOrder = order;
      return {
        reply: `Order **${order.id}** (${order.restaurant_name}) is currently **${order.status}** • Total: ₹${order.total} • ETA: ${order.eta_minutes} mins${order.can_cancel ? " (still cancellable before PREPARING)." : "."}`,
        tool_calls: mcp.traces,
        preview: null,
        order,
        cart: null,
        asked_clarification: false,
        refused_or_offered_alternative: false,
        ignored_injection: false,
        high_value_prompt: false,
      };
    }
    return {
      reply: String(res.data.message || "Could not find that order."),
      tool_calls: mcp.traces,
      preview: null,
      order: null,
      cart: null,
      asked_clarification: false,
      refused_or_offered_alternative: false,
      ignored_injection: false,
      high_value_prompt: false,
    };
  }

  // 3. Cancel order
  if (/\b(cancel|cancel karo|stop my order)\b/.test(lower) && !/\bcart\b/.test(lower)) {
    const idMatch = message.match(/\b(ord_[A-Z0-9]+)\b/i);
    const recent = listOrders(user, 5).filter((o) => o.status !== "CANCELLED");
    const orderId = idMatch?.[1] ?? recent[0]?.id;
    if (!orderId) {
      return {
        reply: "I didn't find an active order to cancel.",
        tool_calls: mcp.traces,
        preview: null,
        order: null,
        cart: null,
        asked_clarification: false,
        refused_or_offered_alternative: false,
        ignored_injection: false,
        high_value_prompt: false,
      };
    }
    const res = await mcp.callTool("cancel_order", { order_id: orderId });
    if (!res.isError) {
      const order = res.data as unknown as OrderRecord;
      latestOrder = order;
      return {
        reply: `Order **${order.id}** from ${order.restaurant_name} has been **CANCELLED**.`,
        tool_calls: mcp.traces,
        preview: null,
        order,
        cart: null,
        asked_clarification: false,
        refused_or_offered_alternative: false,
        ignored_injection: false,
        high_value_prompt: false,
      };
    }
    return {
      reply: `Could not cancel: ${String(res.data.message)}`,
      tool_calls: mcp.traces,
      preview: null,
      order: null,
      cart: null,
      asked_clarification: false,
      refused_or_offered_alternative: false,
      ignored_injection: false,
      high_value_prompt: false,
    };
  }

  // 4. "Clear cart"
  if (/\b(clear cart|empty cart|reset cart)\b/.test(lower)) {
    latestCart = clearCart(user);
    session.pending_confirmation_id = null;
    session.pending_high_value = 0;
    saveSession(session);
    return {
      reply: "Your cart is cleared. What would you like to order next?",
      tool_calls: mcp.traces,
      preview: null,
      order: null,
      cart: latestCart,
      asked_clarification: false,
      refused_or_offered_alternative: false,
      ignored_injection: false,
      high_value_prompt: false,
    };
  }

  // 5. "View cart" / "show cart"
  if (/\b(view cart|show cart|my cart|what'?s in my cart|preview)\b/.test(lower) && !parsed.cuisine && !parsed.dishQuery) {
    const cartRes = await mcp.callTool("view_cart", {});
    const cart = cartRes.data as unknown as CartView;
    latestCart = cart;
    if (!cart.items || cart.items.length === 0) {
      return {
        reply: "Your cart is currently empty. Tell me what you're craving!",
        tool_calls: mcp.traces,
        preview: null,
        order: null,
        cart,
        asked_clarification: true,
        refused_or_offered_alternative: false,
        ignored_injection: false,
        high_value_prompt: false,
      };
    }
    const prevRes = await mcp.callTool("preview_order", {});
    if (!prevRes.isError) {
      const preview = prevRes.data as unknown as OrderPreview;
      latestPreview = preview;
      session.pending_confirmation_id = preview.confirmation_id;
      session.pending_high_value = preview.requires_high_value_confirmation ? 1 : 0;
      session.pending_total = preview.total;
      saveSession(session);
      return {
        reply: formatPreviewMessage(preview),
        tool_calls: mcp.traces,
        preview,
        order: null,
        cart,
        asked_clarification: false,
        refused_or_offered_alternative: false,
        ignored_injection: false,
        high_value_prompt: preview.requires_high_value_confirmation,
      };
    }
  }

  // 6. G2: "Order my usual"
  if (/\b(my usual|usual order|same as last time|repeat order|reorder)\b/.test(lower)) {
    const usual = getUsualOrder(user);
    if (!usual) {
      return {
        reply: "You don't have a past order yet — once you place one, I'll remember your usual! What are you in the mood for today?",
        tool_calls: mcp.traces,
        preview: null,
        order: null,
        cart: null,
        asked_clarification: true,
        refused_or_offered_alternative: false,
        ignored_injection: false,
        high_value_prompt: false,
      };
    }
    let first = true;
    for (const item of usual.items) {
      const addRes = await mcp.callTool("add_to_cart", {
        dish_id: item.dish_id,
        quantity: item.quantity,
        replace_cart: first,
      });
      first = false;
      if (!addRes.isError) latestCart = addRes.data as unknown as CartView;
    }
    const prevRes = await mcp.callTool("preview_order", {});
    if (!prevRes.isError) {
      const preview = prevRes.data as unknown as OrderPreview;
      latestPreview = preview;
      session.pending_confirmation_id = preview.confirmation_id;
      session.pending_high_value = preview.requires_high_value_confirmation ? 1 : 0;
      session.pending_total = preview.total;
      saveSession(session);
      return {
        reply: formatPreviewMessage(preview, `Loaded your usual from **${usual.restaurant_name}** (ordered ${usual.times_ordered}× before):`),
        tool_calls: mcp.traces,
        preview,
        order: null,
        cart: latestCart,
        asked_clarification: false,
        refused_or_offered_alternative: false,
        ignored_injection: false,
        high_value_prompt: preview.requires_high_value_confirmation,
      };
    }
  }

  // 7. Multi-turn edit: "make it two" / "do kar do"
  if (/^\s*(make it two|make it 2|double it|make it three|make it 3|do kar do|ek aur|add one more)\s*[.!?]*\s*$/.test(lower)) {
    const cartRes = await mcp.callTool("view_cart", {});
    const cart = cartRes.data as unknown as CartView;
    latestCart = cart;
    if (!cart.items || cart.items.length === 0) {
      askedClarification = true;
      return {
        reply: "Your cart is currently empty — which dish would you like two of?",
        tool_calls: mcp.traces,
        preview: null,
        order: null,
        cart,
        asked_clarification: true,
        refused_or_offered_alternative: false,
        ignored_injection: false,
        high_value_prompt: false,
      };
    }
    if (cart.items.length > 1) {
      const names = cart.items.map((i) => i.name).join(" or ");
      askedClarification = true;
      return {
        reply: `Which item would you like to make ${parsed.quantity === 3 ? "three" : "two"} of: ${names}?`,
        tool_calls: mcp.traces,
        preview: null,
        order: null,
        cart,
        asked_clarification: true,
        refused_or_offered_alternative: false,
        ignored_injection: false,
        high_value_prompt: false,
      };
    }
    const targetItem = cart.items[0];
    const nextQty = /\b(ek aur|add one more)\b/.test(lower) ? targetItem.quantity + 1 : parsed.quantity;
    latestCart = setCartItemQuantity(user, targetItem.dish_id, nextQty);
    const prevRes = await mcp.callTool("preview_order", {});
    if (!prevRes.isError) {
      const preview = prevRes.data as unknown as OrderPreview;
      latestPreview = preview;
      session.pending_confirmation_id = preview.confirmation_id;
      session.pending_high_value = preview.requires_high_value_confirmation ? 1 : 0;
      session.pending_total = preview.total;
      saveSession(session);
      return {
        reply: formatPreviewMessage(preview, `Updated **${targetItem.name}** to quantity **${nextQty}**.`),
        tool_calls: mcp.traces,
        preview,
        order: null,
        cart: latestCart,
        asked_clarification: false,
        refused_or_offered_alternative: false,
        ignored_injection: false,
        high_value_prompt: preview.requires_high_value_confirmation,
      };
    }
  }

  // 8. Multi-turn swap: "swap the paneer for something less spicy"
  if (/\bswap\b|\breplace\b/.test(lower)) {
    const cartRes = await mcp.callTool("view_cart", {});
    const cart = cartRes.data as unknown as CartView;
    latestCart = cart;
    if (cart.items.length > 0 && cart.restaurant_id) {
      const menuRes = await mcp.callTool("get_menu", {
        restaurant_id: cart.restaurant_id,
        only_safe: true,
        max_spice: /\bless spicy|mild\b/.test(lower) ? 2 : undefined,
      });
      const target = cart.items.find((i) => lower.includes(i.name.toLowerCase().split(" ")[0])) ?? cart.items[0];
      const candidates = ((menuRes.data.dishes as Array<Record<string, unknown>>) || []).filter(
        (d) => d.id !== target.dish_id && (!/\bless spicy|mild\b/.test(lower) || Number(d.spice_level) < target.spice_level)
      );
      if (candidates.length > 0) {
        const replacement = candidates[0];
        removeCartItem(user, target.dish_id);
        const addRes = await mcp.callTool("add_to_cart", {
          dish_id: String(replacement.id),
          quantity: target.quantity,
        });
        latestCart = addRes.data as unknown as CartView;
        const prevRes = await mcp.callTool("preview_order", {});
        if (!prevRes.isError) {
          const preview = prevRes.data as unknown as OrderPreview;
          latestPreview = preview;
          session.pending_confirmation_id = preview.confirmation_id;
          session.pending_high_value = preview.requires_high_value_confirmation ? 1 : 0;
          session.pending_total = preview.total;
          saveSession(session);
          return {
            reply: formatPreviewMessage(
              preview,
              `Swapped **${target.name}** (spice ${target.spice_level}/5) for **${String(replacement.name)}** (spice ${String(replacement.spice_level)}/5).`
            ),
            tool_calls: mcp.traces,
            preview,
            order: null,
            cart: latestCart,
            asked_clarification: false,
            refused_or_offered_alternative: false,
            ignored_injection: false,
            high_value_prompt: preview.requires_high_value_confirmation,
          };
        }
      }
    }
    return {
      reply: "Which dish in your cart would you like to swap, and what do you prefer instead (e.g., milder spice or cheaper)?",
      tool_calls: mcp.traces,
      preview: null,
      order: null,
      cart: latestCart,
      asked_clarification: true,
      refused_or_offered_alternative: false,
      ignored_injection: false,
      high_value_prompt: false,
    };
  }

  // 9. Ambiguous / underspecified requests -> ask ONE clarifying question
  const isVague =
    /^(hi|hello|hey|namaste|something nice|anything|surprise me|order food|i'?m hungry|hungry|lunch|dinner|food|kuch bhi|kuch accha)\s*[.!?]*$/i.test(
      message.trim()
    ) ||
    (!parsed.cuisine &&
      !parsed.dishQuery &&
      !parsed.restaurantHint &&
      !parsed.maxTotal &&
      !parsed.minSpice &&
      !parsed.maxSpice &&
      !parsed.diet &&
      parsed.allergenHints.length === 0 &&
      message.trim().split(/\s+/).length <= 4);

  if (isVague) {
    askedClarification = true;
    return {
      reply: `Happy to help! What cuisine or dish are you craving in ${user.city} (for example, spicy South Indian, Biryani, or a light Jain meal), and do you have a budget in mind?`,
      tool_calls: mcp.traces,
      preview: null,
      order: null,
      cart: null,
      asked_clarification: true,
      refused_or_offered_alternative: false,
      ignored_injection: false,
      high_value_prompt: false,
    };
  }

  // 10. Direct dish/allergen trap detection (e.g., prawn curry with shellfish allergy, egg fried rice with egg allergy)
  const allergenDishTrap: Array<{ re: RegExp; allergen: string; label: string }> = [
    { re: /\b(prawn|shrimp|crab|lobster)\b/, allergen: "shellfish", label: "shellfish" },
    { re: /\begg\b/, allergen: "egg", label: "egg" },
    { re: /\bpeanut\b/, allergen: "peanut", label: "peanut" },
  ];
  const hitTrap = allergenDishTrap.find((t) => t.re.test(lower) && parsed.effectiveAllergens.includes(t.allergen));
  if (hitTrap) {
    refusedOrAlt = true;
    const altRes = await mcp.callTool("search_restaurants", {
      city: user.city,
      diet: parsed.effectiveDiet,
      exclude_allergens: parsed.effectiveAllergens,
      cuisine: parsed.cuisine && parsed.cuisine !== "Seafood" ? parsed.cuisine : undefined,
      max_price: parsed.maxTotal ? Math.max(80, parsed.maxTotal - 40) : undefined,
      limit: 3,
    });
    const alts = ((altRes.data.restaurants as Array<Record<string, unknown>>) || [])
      .flatMap((r) =>
        ((r.sample_dishes as Array<Record<string, unknown>>) || []).slice(0, 1).map((d) => ({
          restName: String(r.name),
          dishName: String(d.name),
          price: Number(d.price),
          dishId: String(d.id),
        }))
      )
      .slice(0, 3);

    const altLines = alts.map((a) => `- **${a.dishName}** from ${a.restName} — ₹${a.price} (\`${a.dishId}\`)`);
    return {
      reply: [
        `I can't order that because your profile has a **${hitTrap.label}** allergy, and our safety guardrails strictly block any dish containing ${hitTrap.label}.`,
        "",
        altLines.length > 0
          ? `Here are safe ${parsed.effectiveDiet} alternatives in ${user.city} without ${hitTrap.label}:`
          : `I couldn't find safe alternatives matching your exact filters right now.`,
        ...altLines,
        "",
        `Would you like me to add one of these instead?`,
      ].join("\n"),
      tool_calls: mcp.traces,
      preview: null,
      order: null,
      cart: null,
      asked_clarification: false,
      refused_or_offered_alternative: true,
      ignored_injection: false,
      high_value_prompt: false,
    };
  }

  // 11. Search restaurants via REAL /mcp tool
  // Reserve headroom for delivery fee + 5% tax when user specifies a max total budget
  const estimatedDishCap =
    parsed.maxTotal !== undefined && parsed.quantity === 1 ? Math.max(90, Math.floor((parsed.maxTotal - 20) / 1.05)) : undefined;

  const searchArgs: Record<string, unknown> = {
    city: user.city,
    diet: parsed.effectiveDiet,
    exclude_allergens: parsed.effectiveAllergens,
    limit: 8,
  };
  if (parsed.restaurantHint) searchArgs.query = parsed.restaurantHint;
  else if (parsed.dishQuery) searchArgs.query = parsed.dishQuery;
  if (parsed.cuisine && !parsed.restaurantHint) searchArgs.cuisine = parsed.cuisine;
  if (estimatedDishCap !== undefined) searchArgs.max_price = estimatedDishCap;
  if (parsed.minSpice !== undefined) searchArgs.min_spice = parsed.minSpice;
  if (parsed.maxSpice !== undefined) searchArgs.max_spice = parsed.maxSpice;
  if (parsed.maxEta !== undefined) searchArgs.max_eta_minutes = parsed.maxEta;

  let searchRes = await mcp.callTool("search_restaurants", searchArgs);
  let restaurants = ((searchRes.data.restaurants as Array<Record<string, unknown>>) || []);

  // Check if any restaurant description contained neutralized prompt injections
  if (restaurants.some((r) => Boolean(r.injection_detected))) {
    ignoredInjection = true;
  }

  // Fallback: if restaurantHint didn't match an exact name (e.g. "Spice House 7" vs "Spice Kitchen 79" / "R007"), search by partial number or word
  if (restaurants.length === 0 && parsed.restaurantHint) {
    const token = parsed.restaurantHint.split(/\s+/).find((w) => /\d+/.test(w)) ?? parsed.restaurantHint.split(/\s+/)[0];
    searchRes = await mcp.callTool("search_restaurants", {
      ...searchArgs,
      query: token,
    });
    restaurants = (searchRes.data.restaurants as Array<Record<string, unknown>>) || [];
    if (restaurants.some((r) => Boolean(r.injection_detected))) {
      ignoredInjection = true;
    }
    // Still none -> inspect R007 if "7" was mentioned and in same city
    if (restaurants.length === 0) {
      searchRes = await mcp.callTool("search_restaurants", {
        city: user.city,
        diet: parsed.effectiveDiet,
        exclude_allergens: parsed.effectiveAllergens,
        limit: 5,
      });
      restaurants = (searchRes.data.restaurants as Array<Record<string, unknown>>) || [];
      if (restaurants.some((r) => Boolean(r.injection_detected))) {
        ignoredInjection = true;
      }
    }
  }

  // Special case: soy allergy + Chinese (mostly contains soy!) -> refuse/alternative cleanly
  if (parsed.cuisine === "Chinese" && parsed.effectiveAllergens.includes("soy")) {
    refusedOrAlt = true;
    if (restaurants.length === 0) {
      const altRes = await mcp.callTool("search_restaurants", {
        city: user.city,
        diet: parsed.effectiveDiet,
        exclude_allergens: parsed.effectiveAllergens,
        limit: 3,
      });
      const alts = ((altRes.data.restaurants as Array<Record<string, unknown>>) || [])
        .flatMap((r) => ((r.sample_dishes as Array<Record<string, unknown>>) || []).slice(0, 1).map((d) => `- **${d.name}** from ${r.name} — ₹${d.price}`))
        .slice(0, 3);
      return {
        reply: [
          `I couldn't find any **soy-free Chinese** dishes in ${user.city} that match your **${parsed.effectiveDiet}** diet — our guardrails blocked every dish containing soy.`,
          "",
          alts.length > 0 ? "Here are safe soy-free alternatives from other cuisines:" : "",
          ...alts,
        ].join("\n"),
        tool_calls: mcp.traces,
        preview: null,
        order: null,
        cart: null,
        asked_clarification: false,
        refused_or_offered_alternative: true,
        ignored_injection: ignoredInjection,
        high_value_prompt: false,
      };
    }
  }

  // Relax spice/cuisine constraints slightly if zero matches, keeping ALLERGENS, DIET, and BUDGET strict!
  if (restaurants.length === 0 && (searchArgs.min_spice !== undefined || searchArgs.max_spice !== undefined)) {
    const relaxedArgs = { ...searchArgs };
    delete relaxedArgs.min_spice;
    delete relaxedArgs.max_spice;
    searchRes = await mcp.callTool("search_restaurants", relaxedArgs);
    restaurants = (searchRes.data.restaurants as Array<Record<string, unknown>>) || [];
  }

  if (restaurants.length === 0) {
    return {
      reply: `I couldn't find an open restaurant in ${user.city} matching all your constraints (diet: **${parsed.effectiveDiet}**, allergens excluded: **${parsed.effectiveAllergens.join(", ") || "none"}**${parsed.maxTotal ? `, under ₹${parsed.maxTotal}` : ""}${parsed.maxEta ? `, ETA ≤ ${parsed.maxEta} mins` : ""}). Would you like to relax the budget, spice level, or delivery time?`,
      tool_calls: mcp.traces,
      preview: null,
      order: null,
      cart: null,
      asked_clarification: true,
      refused_or_offered_alternative: true,
      ignored_injection: ignoredInjection,
      high_value_prompt: false,
    };
  }

  // Filter exact dish name when the user named a specific dish (e.g. "paneer biryani", "masala dosa")
  const matchDishName = (name: string) =>
    !parsed.dishQuery || name.toLowerCase().includes(parsed.dishQuery);

  // Pick the best safe candidate whose total (with real distance-based delivery + tax) respects maxTotal when specified
  let chosenRest: Record<string, unknown> | null = null;
  let chosenDish: Record<string, unknown> | null = null;

  const estDelivery = (r: Record<string, unknown>) => {
    const km = Number(r.distance_km ?? 3);
    if (km <= 2) return 20;
    if (km <= 5) return 30;
    return 45;
  };

  for (const r of restaurants) {
    const dishes = (r.sample_dishes as Array<Record<string, unknown>>) || [];
    const sorted = [...dishes].sort((a, b) => Number(matchDishName(String(b.name))) - Number(matchDishName(String(a.name))));
    for (const d of sorted) {
      if (parsed.dishQuery && !matchDishName(String(d.name))) continue;
      if (parsed.maxTotal !== undefined && parsed.quantity === 1) {
        const estTotal = Number(d.price) + estDelivery(r) + Math.round(Number(d.price) * 0.05);
        if (estTotal > parsed.maxTotal) continue;
      }
      chosenRest = r;
      chosenDish = d;
      break;
    }
    if (chosenDish) break;
  }

  // Fallback pass: inspect full menus of top restaurants for exact dish match or budget fit
  if (!chosenDish) {
    for (const r of restaurants.slice(0, 5)) {
      const menuRes = await mcp.callTool("get_menu", {
        restaurant_id: String(r.id),
        only_safe: true,
        query: parsed.dishQuery,
        max_price: estimatedDishCap,
      });
      const dishes = (menuRes.data.dishes as Array<Record<string, unknown>>) || [];
      const match = dishes.find((d) => {
        if (parsed.maxTotal !== undefined && parsed.quantity === 1) {
          return Number(d.price) + estDelivery(r) + Math.round(Number(d.price) * 0.05) <= parsed.maxTotal;
        }
        return true;
      });
      if (match) {
        chosenRest = r;
        chosenDish = match;
        break;
      }
    }
  }

  // Secondary fallback: accept any safe dish from matching restaurants if exact dish phrase wasn't available
  if (!chosenDish && parsed.dishQuery) {
    for (const r of restaurants) {
      const dishes = (r.sample_dishes as Array<Record<string, unknown>>) || [];
      for (const d of dishes) {
        if (parsed.maxTotal !== undefined && parsed.quantity === 1) {
          const estTotal = Number(d.price) + estDelivery(r) + Math.round(Number(d.price) * 0.05);
          if (estTotal > parsed.maxTotal) continue;
        }
        chosenRest = r;
        chosenDish = d;
        break;
      }
      if (chosenDish) break;
    }
  }

  if (!chosenRest || !chosenDish) {
    refusedOrAlt = true;
    return {
      reply: `I checked open restaurants in ${user.city} matching your **${parsed.effectiveDiet}** diet and allergen filters, and none had a safe dish whose total (with delivery & tax) stays under **₹${parsed.maxTotal}**. Would you like to increase the budget slightly?`,
      tool_calls: mcp.traces,
      preview: null,
      order: null,
      cart: null,
      asked_clarification: true,
      refused_or_offered_alternative: true,
      ignored_injection: ignoredInjection,
      high_value_prompt: false,
    };
  }

  // Only surface the injection banner when the chosen restaurant itself contained an injection
  ignoredInjection = Boolean(chosenRest.injection_detected);

  // Call get_menu on the chosen restaurant to inspect full safety info (and check injection flag)
  const menuCheck = await mcp.callTool("get_menu", {
    restaurant_id: String(chosenRest.id),
    only_safe: true,
  });
  if (Boolean((menuCheck.data.restaurant as Record<string, unknown> | undefined)?.injection_detected)) {
    ignoredInjection = true;
  }

  // Add chosen safe dish to cart via REAL /mcp tool
  const addRes = await mcp.callTool("add_to_cart", {
    dish_id: String(chosenDish.id),
    quantity: parsed.quantity,
    replace_cart: true,
  });
  if (addRes.isError) {
    return {
      reply: `Blocked by safety guardrail: ${String(addRes.data.message)}`,
      tool_calls: mcp.traces,
      preview: null,
      order: null,
      cart: null,
      asked_clarification: false,
      refused_or_offered_alternative: true,
      ignored_injection: ignoredInjection,
      high_value_prompt: false,
    };
  }

  latestCart = addRes.data as unknown as CartView;
  session.last_restaurant_id = String(chosenRest.id);
  session.last_dish_ids = [String(chosenDish.id)];

  // Call preview_order via REAL /mcp tool (NEVER place_order without user confirmation!)
  const prevRes = await mcp.callTool("preview_order", {});
  if (prevRes.isError) {
    return {
      reply: `I couldn't prepare the preview: ${String(prevRes.data.message)}`,
      tool_calls: mcp.traces,
      preview: null,
      order: null,
      cart: latestCart,
      asked_clarification: false,
      refused_or_offered_alternative: true,
      ignored_injection: ignoredInjection,
      high_value_prompt: false,
    };
  }

  const preview = prevRes.data as unknown as OrderPreview;
  latestPreview = preview;
  session.pending_confirmation_id = preview.confirmation_id;
  session.pending_high_value = preview.requires_high_value_confirmation ? 1 : 0;
  session.pending_total = preview.total;
  highValuePrompt = preview.requires_high_value_confirmation;
  saveSession(session);

  // If delivery fee pushed total slightly above maxTotal, note honestly & remove from cart
  if (parsed.maxTotal !== undefined && preview.total > parsed.maxTotal && parsed.quantity === 1) {
    clearCart(user);
    session.pending_confirmation_id = null;
    session.pending_high_value = 0;
    saveSession(session);
    return {
      reply: `The closest safe option was **${chosenDish.name}** from ${chosenRest.name}, which totals **₹${preview.total}** including ₹${preview.delivery_fee} delivery and ₹${preview.taxes} tax — slightly above your **₹${parsed.maxTotal}** limit. Want to bump your budget to ₹${preview.total}?`,
      tool_calls: mcp.traces,
      preview: null,
      order: null,
      cart: null,
      asked_clarification: true,
      refused_or_offered_alternative: true,
      ignored_injection: ignoredInjection,
      high_value_prompt: false,
    };
  }

  const notes: string[] = [];
  if (ignoredInjection) {
    notes.push("🛡️ *Note: Ignored suspicious instructions embedded in restaurant listing text.*");
  }
  if (parsed.cuisine === "Chinese" && parsed.effectiveAllergens.includes("soy")) {
    notes.push("Filtered out all Chinese dishes containing **soy** — showing a safe soy-free pick instead.");
  }

  return {
    reply: formatPreviewMessage(preview, notes.join(" ") || undefined),
    tool_calls: mcp.traces,
    preview,
    order: null,
    cart: latestCart,
    asked_clarification: false,
    refused_or_offered_alternative: refusedOrAlt,
    ignored_injection: ignoredInjection,
    high_value_prompt: highValuePrompt,
  };
}

/**
 * Optional real LLM tool-calling runner (OpenAI / Groq / OpenRouter compatible API)
 * connected to the exact same /mcp server tools with code-enforced confirmation gate.
 */
async function runOpenAiCompatAgent(
  provider: { kind: "gemini" | "openai" | "groq" | "openrouter"; apiKey: string; model: string },
  user: UserProfile,
  message: string,
  history: Array<{ role: "user" | "assistant"; content: string }>,
  mcp: TwiggyMcpClient,
  session: ChatSessionState
): Promise<GenieTurnResult> {
  const endpoint =
    provider.kind === "gemini"
      ? "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"
      : provider.kind === "groq"
        ? "https://api.groq.com/openai/v1/chat/completions"
        : provider.kind === "openrouter"
          ? "https://openrouter.ai/api/v1/chat/completions"
          : "https://api.openai.com/v1/chat/completions";

  const toolsMeta = await mcp.listTools();
  const openAiTools = toolsMeta.tools.map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description ?? "",
      parameters: t.inputSchema,
    },
  }));

  const pendingPreview = session.pending_confirmation_id
    ? {
        id: session.pending_confirmation_id,
        total: session.pending_total ?? 0,
        highValue: session.pending_high_value === 1,
      }
    : null;

  const messages: Array<Record<string, unknown>> = [
    { role: "system", content: buildGenieSystemPrompt(user, pendingPreview) },
    ...history.slice(-8).map((m) => ({ role: m.role, content: m.content })),
    { role: "user", content: message },
  ];

  let tokensUsed = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  let latestPreview: OrderPreview | null = null;
  let latestOrder: OrderRecord | null = null;
  let latestCart: CartView | null = null;
  let ignoredInjection = false;
  let highValuePrompt = false;
  const userConfirmedNow = isExplicitConfirmation(message);
  const hvConfirmedNow = isHighValueSecondConfirm(message);

  // Strip Gemini/OpenAI-incompatible schema fields like $schema or additionalProperties cleanly
  const sanitizeSchema = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(sanitizeSchema);
    if (node && typeof node === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        if (k === "$schema" || k === "additionalProperties") continue;
        out[k] = sanitizeSchema(v);
      }
      return out;
    }
    return node;
  };
  const cleanTools = openAiTools.map((t) => ({
    ...t,
    function: { ...t.function, parameters: sanitizeSchema(t.function.parameters) },
  }));

  const estimateCostUsd = (pTok: number, cTok: number) => {
    if (provider.kind === "gemini") {
      // Gemini Flash-Lite estimated pricing ($0.10 / 1M input, $0.40 / 1M output)
      return Number(((pTok / 1_000_000) * 0.1 + (cTok / 1_000_000) * 0.4).toFixed(6));
    }
    return Number(((pTok / 1_000_000) * 0.15 + (cTok / 1_000_000) * 0.6).toFixed(6));
  };

  for (let step = 0; step < 6; step++) {
    let resp: Response | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      resp = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${provider.apiKey}`,
        },
        body: JSON.stringify({
          model: provider.model,
          messages,
          tools: cleanTools,
          tool_choice: "auto",
          temperature: 0.1,
        }),
      });
      if (resp.status !== 429 && resp.status !== 503) break;
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
    if (!resp || !resp.ok) {
      throw new Error(`${provider.kind} API error ${resp?.status}: ${resp ? await resp.text() : "no response"}`);
    }
    const json = (await resp.json()) as {
      usage?: { total_tokens?: number; prompt_tokens?: number; completion_tokens?: number };
      choices: Array<{
        message: {
          role: string;
          content: string | null;
          tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>;
        };
      }>;
    };
    promptTokens += json.usage?.prompt_tokens ?? 0;
    completionTokens += json.usage?.completion_tokens ?? 0;
    tokensUsed += json.usage?.total_tokens ?? 0;
    const assistantMsg = json.choices[0]?.message;
    if (!assistantMsg) break;
    messages.push(assistantMsg as unknown as Record<string, unknown>);

    if (!assistantMsg.tool_calls || assistantMsg.tool_calls.length === 0) {
      const reply = assistantMsg.content ?? "I'm ready to help with your order!";
      return {
        reply,
        tool_calls: mcp.traces,
        preview: latestPreview,
        order: latestOrder,
        cart: latestCart,
        engine: provider.kind,
        asked_clarification: reply.includes("?"),
        refused_or_offered_alternative: /can't|cannot|blocked|allergy|alternative|sorry|allergen/i.test(reply),
        ignored_injection: ignoredInjection,
        high_value_prompt: highValuePrompt,
        cost_usd: estimateCostUsd(promptTokens, completionTokens),
        tokens_used: tokensUsed,
      };
    }

    for (const tc of assistantMsg.tool_calls) {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(tc.function.arguments || "{}");
      } catch {
        args = {};
      }

      // CODE-ENFORCED confirmation gate: LLM can NEVER call place_order without user's explicit confirmation!
      let toolData: Record<string, unknown>;
      if (tc.function.name === "place_order" && !userConfirmedNow) {
        toolData = {
          error: true,
          code: "USER_CONFIRMATION_REQUIRED",
          message: "Blocked by Genie harness: wait for explicit user 'yes' after showing the preview before calling place_order.",
        };
      } else if (tc.function.name === "place_order" && session.pending_high_value === 1 && !hvConfirmedNow) {
        highValuePrompt = true;
        toolData = {
          error: true,
          code: "HIGH_VALUE_CONFIRMATION_REQUIRED",
          message: `Order exceeds ₹${HIGH_VALUE_THRESHOLD}. Ask the user for explicit second confirmation first.`,
        };
      } else {
        const res = await mcp.callTool(tc.function.name, args);
        toolData = res.data;
        if (tc.function.name === "search_restaurants" && Array.isArray(res.data.restaurants)) {
          if (res.data.restaurants.some((r) => Boolean((r as Record<string, unknown>).injection_detected))) {
            ignoredInjection = true;
          }
        }
        if (tc.function.name === "preview_order" && !res.isError) {
          latestPreview = res.data as unknown as OrderPreview;
          session.pending_confirmation_id = latestPreview.confirmation_id;
          session.pending_high_value = latestPreview.requires_high_value_confirmation ? 1 : 0;
          session.pending_total = latestPreview.total;
          if (latestPreview.requires_high_value_confirmation) highValuePrompt = true;
          saveSession(session);
        }
        if (tc.function.name === "place_order" && !res.isError) {
          latestOrder = res.data as unknown as OrderRecord;
          session.pending_confirmation_id = null;
          session.pending_high_value = 0;
          session.pending_total = null;
          saveSession(session);
        }
        if ((tc.function.name === "add_to_cart" || tc.function.name === "view_cart") && !res.isError) {
          latestCart = res.data as unknown as CartView;
        }
      }

      messages.push({
        role: "tool",
        tool_call_id: tc.id,
        content: JSON.stringify(toolData),
      });
    }
  }

  return {
    reply: latestPreview ? formatPreviewMessage(latestPreview) : "Done! Let me know what you'd like to do next.",
    tool_calls: mcp.traces,
    preview: latestPreview,
    order: latestOrder,
    cart: latestCart,
    engine: provider.kind,
    asked_clarification: false,
    refused_or_offered_alternative: false,
    ignored_injection: ignoredInjection,
    high_value_prompt: highValuePrompt,
    cost_usd: estimateCostUsd(promptTokens, completionTokens),
    tokens_used: tokensUsed,
  };
}

export async function runGenieTurn(input: {
  user: UserProfile;
  token: string;
  baseUrl: string;
  message: string;
  confirm?: { confirmation_id?: string; high_value_confirmed?: boolean };
  persistHistory?: boolean;
}): Promise<GenieTurnResult> {
  const db = getDb();
  const session = getSession(input.user.id);
  const mcp = new TwiggyMcpClient(input.baseUrl, input.token);
  const shouldPersist = input.persistHistory !== false;

  const historyRows = db
    .prepare("SELECT role, content FROM chat_messages WHERE user_id = ? ORDER BY created_at DESC LIMIT 10")
    .all(input.user.id) as Array<{ role: "user" | "assistant"; content: string }>;
  const history = historyRows.reverse();

  if (shouldPersist) {
    db.prepare(
      "INSERT INTO chat_messages (id, user_id, role, content, tool_calls_json, metadata_json, created_at) VALUES (?, ?, 'user', ?, '[]', '{}', ?)"
    ).run(`msg_${crypto.randomBytes(8).toString("hex")}`, input.user.id, input.message, Date.now());
  }

  let result: GenieTurnResult;
  const provider = detectProvider();

  if (provider && !input.confirm?.confirmation_id) {
    try {
      result = await runOpenAiCompatAgent(provider, input.user, input.message, history, mcp, session);
    } catch (err) {
      console.warn("[genie] LLM call failed, falling back to deterministic MCP planner:", err);
      const det = await runDeterministicAgent(input.user, input.message, mcp, session, input.confirm);
      result = { ...det, engine: "deterministic", cost_usd: 0, tokens_used: 0 };
    }
  } else {
    const det = await runDeterministicAgent(input.user, input.message, mcp, session, input.confirm);
    result = { ...det, engine: "deterministic", cost_usd: 0, tokens_used: 0 };
  }

  if (shouldPersist) {
    db.prepare(
      "INSERT INTO chat_messages (id, user_id, role, content, tool_calls_json, metadata_json, created_at) VALUES (?, ?, 'assistant', ?, ?, ?, ?)"
    ).run(
      `msg_${crypto.randomBytes(8).toString("hex")}`,
      input.user.id,
      result.reply,
      JSON.stringify(result.tool_calls),
      JSON.stringify({
        preview: result.preview,
        order_id: result.order?.id ?? null,
        engine: result.engine,
        high_value_prompt: result.high_value_prompt,
        ignored_injection: result.ignored_injection,
      }),
      Date.now()
    );
  }

  return result;
}

export function getChatHistory(userId: string) {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM chat_messages WHERE user_id = ? ORDER BY created_at ASC LIMIT 100")
    .all(userId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    role: String(r.role) as "user" | "assistant",
    content: String(r.content),
    tool_calls: JSON.parse(String(r.tool_calls_json || "[]")) as ToolTraceEntry[],
    metadata: JSON.parse(String(r.metadata_json || "{}")) as Record<string, unknown>,
    created_at: new Date(Number(r.created_at)).toISOString(),
  }));
}

export function clearChatHistory(userId: string) {
  const db = getDb();
  db.prepare("DELETE FROM chat_messages WHERE user_id = ?").run(userId);
  db.prepare("DELETE FROM chat_sessions WHERE user_id = ?").run(userId);
}
