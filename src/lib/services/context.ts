import type { UserProfile } from "@/lib/types";
import { getUsualOrder } from "./orders";

export interface ContextSuggestion {
  label: string;
  prompt: string;
  tag: string;
}

export function getContextualSuggestions(user: UserProfile, now = new Date()): {
  time_of_day: string;
  weather: { label: string; temp_c: number; icon: string };
  usual: ReturnType<typeof getUsualOrder>;
  chips: ContextSuggestion[];
} {
  // Use IST (UTC+5:30) for authentic Indian meal timing
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const istDate = new Date(now.getTime() + istOffsetMs);
  const hour = istDate.getUTCHours();

  let timeOfDay = "afternoon";
  if (hour >= 5 && hour < 11) timeOfDay = "morning";
  else if (hour >= 11 && hour < 16) timeOfDay = "lunch";
  else if (hour >= 16 && hour < 19) timeOfDay = "evening";
  else if (hour >= 19 && hour < 23) timeOfDay = "dinner";
  else timeOfDay = "late_night";

  const weatherByCity: Record<string, { label: string; temp_c: number; icon: string }> = {
    Bengaluru: { label: "Light Drizzle", temp_c: 22, icon: "🌧️" },
    Mumbai: { label: "Warm & Humid", temp_c: 30, icon: "⛅" },
    Delhi: { label: "Crisp & Clear", temp_c: 19, icon: "🌤️" },
    Hyderabad: { label: "Pleasant Breeze", temp_c: 25, icon: "🌤️" },
    Pune: { label: "Cool Evening", temp_c: 23, icon: "🌥️" },
    Chennai: { label: "Coastal Breeze", temp_c: 29, icon: "☀️" },
  };
  const weather = weatherByCity[user.city] ?? { label: "Pleasant", temp_c: 24, icon: "🌤️" };

  const usual = getUsualOrder(user);
  const chips: ContextSuggestion[] = [];

  if (usual) {
    chips.push({
      label: `Your usual from ${usual.restaurant_name}`,
      prompt: `Order my usual from ${usual.restaurant_name}`,
      tag: "Memory",
    });
  }

  const budgetCap = Math.min(user.default_budget, 400);
  if (timeOfDay === "morning") {
    chips.push({
      label: "Quick South Indian breakfast",
      prompt: `Quick South Indian breakfast under ${budgetCap} arriving in 30 minutes`,
      tag: "Morning",
    });
  } else if (timeOfDay === "lunch") {
    chips.push({
      label: `Light lunch under ₹${budgetCap}`,
      prompt: `order something spicy under ${budgetCap} that arrives in 30 minutes`,
      tag: "Lunch",
    });
  } else if (timeOfDay === "evening") {
    chips.push({
      label: weather.label.includes("Drizzle") ? "Rainy-day street food" : "Evening chaat & snacks",
      prompt: `street food snacks under ${budgetCap}`,
      tag: weather.icon + " " + weather.label,
    });
  } else if (timeOfDay === "dinner") {
    chips.push({
      label: `Dinner under ₹${budgetCap}`,
      prompt: `spicy dinner under ${budgetCap} arriving in 30 minutes`,
      tag: "Dinner",
    });
  } else {
    chips.push({
      label: "Late-night biryani",
      prompt: `spicy biryani under ${budgetCap}`,
      tag: "Late Night",
    });
  }

  chips.push({
    label: "Hinglish: teekha kuch bhej do",
    prompt: `kuch teekha ${budgetCap} ke andar bhej do`,
    tag: "Hinglish",
  });

  if (user.diet === "jain") {
    chips.push({ label: "Light Jain meal", prompt: "get me a light jain lunch", tag: "Jain" });
  } else {
    chips.push({ label: "Sweet dessert under ₹200", prompt: "a dessert under 200", tag: "Dessert" });
  }

  return { time_of_day: timeOfDay, weather, usual, chips };
}

