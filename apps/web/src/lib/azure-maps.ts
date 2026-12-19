import { env } from "node:process";
import { z } from "zod";
import type { Travel } from "@itinerary/schema";

type Place = { name: string; address?: string };
type Forecast = { day: number; location: string; forecast: string };

// Only the server calls Maps. Keep the key out of URLs, logs and shared caches.
async function request(
  path: string, params: Record<string, string>, signal: AbortSignal, body?: object,
): Promise<unknown> {
  const key = env.AZURE_MAPS_KEY;
  if (!key || signal.aborted) return null;
  try {
    const response = await fetch("https://atlas.microsoft.com/" + path + "?" + new URLSearchParams(params), {
      method: body ? "POST" : "GET",
      cache: "no-store",
      redirect: "error",
      signal,
      headers: { "subscription-key": key, "Accept-Language": "en-US", "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    });
    if (!response.ok || signal.aborted) return null;
    return await response.json();
  } catch {
    // Missing coverage, connection failures and cancellation all mean no result.
    return null;
  }
}

const point = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const geocodes = z.object({
  features: z.array(z.object({
    geometry: z.object({ type: z.literal("Point"), coordinates: point }),
    properties: z.object({
      type: z.string(),
      confidence: z.string(),
      matchCodes: z.array(z.string()).optional(),
      address: z.object({
        locality: z.string().optional(),
        formattedAddress: z.string().optional(),
        countryRegion: z.object({ name: z.string().optional() }).optional(),
      }).optional(),
    }),
  })),
});

function queryFor(place: Place) {
  const address = place.address?.trim();
  // A full address or "landmark, city" is usually more precise than an
  // activity like "Lunch at the market". Include the name for bare districts.
  if (address && (address.includes(",") || /^\d+\w*\s+/.test(address))) return address;
  return [place.name.trim(), address].filter(Boolean).join(", ");
}

async function geocode(query: string, signal: AbortSignal) {
  if (!query) return null;
  const result = geocodes.safeParse(await request("geocode", {
    "api-version": "2026-01-01", query, top: "4",
  }, signal));
  if (!result.success) return null;
  const [best, ...others] = result.data.features;
  if (!best || best.properties.confidence !== "High") return null;
  const { address, type, matchCodes } = best.properties;
  if (matchCodes?.some(code => code !== "Good")) return null;
  const [lon, lat] = best.geometry.coordinates;
  // Separate entrances to one landmark can have slightly different coordinates.
  // Reject distinct high-confidence matches, even if a provider picks one first.
  const label = address?.formattedAddress?.split(",")[0]?.toLowerCase();
  if (others.some(hit => {
    if (hit.properties.confidence !== "High") return false;
    const [x, y] = hit.geometry.coordinates;
    if (x === lon && y === lat) return false;
    const other = hit.properties.address?.formattedAddress?.split(",")[0]?.toLowerCase();
    const distanceKm = 111 * Math.hypot(y - lat, (x - lon) * Math.cos(lat * Math.PI / 180));
    return hit.properties.type !== type || distanceKm > .4 || !other || !label ||
      !(label === other || label.startsWith(other + " ") || other.startsWith(label + " "));
  })) return null;
  if (/^(Country|Continent|AdminDivision[12]|Region|Ocean|Sea)/i.test(type)) return null;
  const location = address?.locality
    ? [address.locality, address.countryRegion?.name].filter(Boolean).join(", ")
    : address?.formattedAddress;
  return { lon, lat, type, location };
}

const area = /^(PopulatedPlace|Neighborhood|AdminDivision|Postcode|PostalCode|Road|Street|City)/i;

async function waypoint(place: Place, signal: AbortSignal) {
  const query = queryFor(place);
  const match = await geocode(query, signal);
  if (match && !area.test(match.type)) return match;
  if (query !== place.address?.trim() || !place.name.trim()) return null;
  // "Paris, France" identifies the city, so try the landmark with that context.
  const named = await geocode(place.name.trim() + ", " + query, signal);
  return named && !area.test(named.type) ? named : null;
}

const routes = z.object({
  features: z.array(z.object({
    properties: z.object({
      type: z.string(),
      distanceInMeters: z.number().positive().optional(),
      durationInSeconds: z.number().positive().optional(),
    }),
  })),
});

/** A route summary only. Do not send route geometry or turn-by-turn directions to the client. */
export async function routeTravel(
  from: Place, to: Place, mode: "walk" | "drive", signal: AbortSignal,
): Promise<Travel | null> {
  if (!env.AZURE_MAPS_KEY || signal.aborted || (mode !== "walk" && mode !== "drive")) return null;
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(6000)]);
  const [a, b] = await Promise.all([waypoint(from, deadline), waypoint(to, deadline)]);
  if (!a || !b || (a.lon === b.lon && a.lat === b.lat)) return null;
  const data = await request("route/directions", { "api-version": "2025-01-01" }, deadline, {
    type: "FeatureCollection",
    travelMode: mode === "walk" ? "walking" : "driving",
    routeOutputOptions: ["routeSummary"],
    features: [a, b].map(({ lon, lat }, pointIndex) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [lon, lat] },
      properties: { pointIndex, pointType: "waypoint" },
    })),
  });
  const parsed = routes.safeParse(data);
  if (!parsed.success || deadline.aborted) return null;
  const path = parsed.data.features.find(f => f.properties.type === "RoutePath")?.properties;
  if (!path?.distanceInMeters || !path.durationInSeconds) return null;
  return {
    mode, source: "route",
    minutes: Math.ceil(path.durationInSeconds / 60),
    km: Math.round(path.distanceInMeters) / 1000,
  };
}

const celsius = z.object({ unit: z.literal("C"), value: z.number() });
const weather = z.object({
  forecasts: z.array(z.object({
    date: z.string(),
    day: z.object({ shortPhrase: z.string().optional(), iconPhrase: z.string().optional() }),
    temperature: z.object({ minimum: celsius, maximum: celsius }),
  })),
});

async function forecastAt(query: string, signal: AbortSignal) {
  const place = await geocode(query, signal);
  if (!place?.location) return null;
  // Unlike GeoJSON, the weather API expects latitude first.
  const data = await request("weather/forecast/daily/json", {
    "api-version": "1.1", query: [place.lat, place.lon].join(","), duration: "5", unit: "metric", language: "en-US",
  }, signal);
  const parsed = weather.safeParse(data);
  if (!parsed.success || signal.aborted) return null;
  return { location: place.location, forecasts: parsed.data.forecasts };
}

/** At most five days, two requests per day, two days in flight, one budget for the whole review. */
export async function tripWeather(
  days: Array<{ date: string; stops: Place[] }>, signal: AbortSignal,
): Promise<Forecast[]> {
  if (!env.AZURE_MAPS_KEY || signal.aborted) return [];
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(6500)]);
  // The local day at the destination may differ from the server's by one date.
  const now = Date.now();
  const earliest = new Date(now - 12 * 3600000).toISOString().slice(0, 10);
  const latest = new Date(now + (4 * 24 + 14) * 3600000).toISOString().slice(0, 10);
  const candidates = days.flatMap(({ date, stops }, day) => {
    if (date < earliest || date > latest || !stops.length) return [];
    const stop = stops.find(s => s.address?.trim()) ?? stops[0];
    return [{ day, date, query: queryFor(stop) }];
  }).slice(0, 5);

  const lookups = new Map<string, ReturnType<typeof forecastAt>>();
  const results: Forecast[] = [];
  for (let i = 0; i < candidates.length && !deadline.aborted; i += 2) {
    const batch = await Promise.all(candidates.slice(i, i + 2).map(async ({ day, date, query }) => {
      const lookup = lookups.get(query) ?? forecastAt(query, deadline);
      lookups.set(query, lookup);
      const result = await lookup;
      // Compare the provider's local calendar date without converting it to UTC.
      const forecast = result?.forecasts.find(f => f.date.split("T")[0] === date);
      const phrase = forecast?.day.shortPhrase || forecast?.day.iconPhrase;
      if (!result || !forecast || !phrase) return null;
      const { minimum, maximum } = forecast.temperature;
      if (minimum.value > maximum.value) return null;
      return {
        day, location: result.location,
        forecast: `${phrase} · ${Math.round(minimum.value)}–${Math.round(maximum.value)}°C`,
      };
    }));
    for (const item of batch) if (item) results.push(item);
  }
  return signal.aborted ? [] : results;
}
