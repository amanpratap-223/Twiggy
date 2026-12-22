export const CITY_COORDS: Record<string, { lat: number; lng: number; defaultAddress: string }> = {
  Bengaluru: {
    lat: 12.9716,
    lng: 77.5946,
    defaultAddress: "12 MG Road, Indiranagar, Bengaluru 560038",
  },
  Mumbai: {
    lat: 19.076,
    lng: 72.8777,
    defaultAddress: "42 Linking Road, Bandra West, Mumbai 400050",
  },
  Delhi: {
    lat: 28.6139,
    lng: 77.209,
    defaultAddress: "18 Connaught Place, New Delhi 110001",
  },
  Hyderabad: {
    lat: 17.385,
    lng: 78.4867,
    defaultAddress: "88 Jubilee Hills Road 36, Hyderabad 500033",
  },
  Pune: {
    lat: 18.5204,
    lng: 73.8567,
    defaultAddress: "24 Koregaon Park Lane 7, Pune 411001",
  },
  Chennai: {
    lat: 13.0827,
    lng: 80.2707,
    defaultAddress: "15 Cathedral Road, Gopalapuram, Chennai 600086",
  },
};

export const SUPPORTED_CITIES = Object.keys(CITY_COORDS);

export function resolveCity(raw?: string | null): { city: string; lat: number; lng: number; defaultAddress: string } {
  if (!raw) return { city: "Bengaluru", ...CITY_COORDS.Bengaluru };
  const lower = raw.trim().toLowerCase();
  const aliases: Record<string, string> = {
    bangalore: "Bengaluru",
    blr: "Bengaluru",
    bengaluru: "Bengaluru",
    mumbai: "Mumbai",
    bombay: "Mumbai",
    delhi: "Delhi",
    "new delhi": "Delhi",
    ncr: "Delhi",
    hyderabad: "Hyderabad",
    hyd: "Hyderabad",
    pune: "Pune",
    chennai: "Chennai",
    madras: "Chennai",
  };
  const match = aliases[lower] ?? SUPPORTED_CITIES.find((c) => c.toLowerCase() === lower) ?? "Bengaluru";
  return { city: match, ...CITY_COORDS[match] };
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

/**
 * Delivery ETA = prep_minutes + travel time at 25 km/h urban speed (minimum 2 min travel).
 */
export const DELIVERY_SPEED_KMH = 25;

export function computeEtaMinutes(
  prepMinutes: number,
  restLat: number,
  restLng: number,
  userLat: number,
  userLng: number
): { distance_km: number; travel_minutes: number; eta_minutes: number } {
  const distance_km = haversineKm(restLat, restLng, userLat, userLng);
  const travel_minutes = Math.max(2, Math.ceil((distance_km / DELIVERY_SPEED_KMH) * 60));
  return {
    distance_km,
    travel_minutes,
    eta_minutes: Math.round(prepMinutes + travel_minutes),
  };
}

export function computeDeliveryFee(distanceKm: number): number {
  if (distanceKm <= 2) return 20;
  if (distanceKm <= 5) return 30;
  return 45;
}

export function computeTaxes(subtotal: number): number {
  return Math.round(subtotal * 0.05);
}

