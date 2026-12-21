import { env } from "node:process";
import { z } from "zod";
import { countDays, formatDay, type Pin, type Travel } from "@itinerary/schema";
import { localityQuery } from "@itinerary/shared/locality";
import { kyotoWalk } from "./kyoto-routes.ts";
import { km, pinPoint, type Point } from "@itinerary/shared/play-trip";
import { startMapCall } from "../ops/ops-trace.ts";

type Place = { name: string; address?: string; pin?: Pin };
type Forecast = { day: number; location: string; forecast: string };
export type USLocation = { city: string; state?: string; zip?: string; street?: string; district?: string };

// Only the server calls Maps. Keep the key out of URLs, logs and shared caches.
async function request(
  path: string, params: Record<string, string>, signal: AbortSignal, body?: object,
): Promise<unknown> {
  const key = env.AZURE_MAPS_KEY;
  if (!key || signal.aborted) return null;
  const end = startMapCall(path, signal);
  try {
    const response = await fetch("https://atlas.microsoft.com/" + path + "?" + new URLSearchParams(params), {
      method: body ? "POST" : "GET",
      cache: "no-store",
      redirect: "error",
      signal,
      headers: { "subscription-key": key, "Accept-Language": "en-US", "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    });
    if (!response.ok || signal.aborted) {
      end(false, response.status);
      return null;
    }
    const data = await response.json();
    end(true);
    return data;
  } catch {
    end(false);
    // Missing coverage, connection failures and cancellation all mean no result.
    return null;
  }
}

export { request as requestMaps };

const longitude = z.number().min(-180).max(180);
const latitude = z.number().min(-90).max(90);
const point = z.tuple([longitude, latitude]);
const geocodes = z.object({
  features: z.array(z.object({
    geometry: z.object({ type: z.literal("Point"), coordinates: point }),
    properties: z.object({
      type: z.string(),
      confidence: z.string(),
      matchCodes: z.array(z.string()).optional(),
      address: z.object({
        locality: z.string().optional(),
        addressLine: z.string().optional(),
        adminDistricts: z.array(z.object({ shortName: z.string().optional() })).optional(),
        postalCode: z.string().optional(),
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

const area = /^(PopulatedPlace|Municipality|Neighborhood|AdminDivision|Postcode|PostalCode|Road|Street|City|Country|Continent|Region|Ocean|Sea)/i;
type Lookup = "general" | "landmark" | "intercity";

const states: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
  IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
  NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York",
  NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania",
  RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};

function stateCode(value: string) {
  const key = value.trim().toUpperCase();
  return Object.keys(states).find(code => code === key || states[code].toUpperCase() === key);
}

// Generated US addresses often include a neighborhood between street and
// city. Keep the original display address, but use the city for map queries.
export function usLocation(parts: string[]): USLocation | undefined {
  if (parts.length < 2) return;
  const tail = [...parts];
  const country = /^(?:u\.?s\.?(?:a\.?)?|united states(?: of america)?)$/i.test(tail.at(-1)!);
  if (country) tail.pop();
  const region = tail.at(-1)!;
  const zip = /\s+(\d{5})(?:-\d{4})?$/.exec(region);
  const key = region.slice(0, zip?.index).toUpperCase();
  // A bare New York or Washington is also a city. Georgia can be a country.
  const ambiguous = !country && !zip && ["NEW YORK", "WASHINGTON", "GEORGIA"].includes(key);
  const state = tail.length > 1 && !ambiguous ? stateCode(key) : undefined;
  if (state) tail.pop();
  const district = tail.at(-1)!;
  const city = district.replace(/^Downtown\s+/i, "");
  const first = parts[0];
  const crossing = /\b(?:St(?:reet)?|Ave(?:nue)?|Blvd|Boulevard|Rd|Road|Dr(?:ive)?)\.?\s+(?:&|and)\s+/i.test(first);
  const numbered = /^\d+[a-z]?\s+/i.test(first);
  if (!country && !state && !crossing && !(numbered && district !== city)) return;
  if (!city || /\d/.test(city)) return;
  return { city, state, zip: zip?.[1], street: numbered || crossing ? first : undefined,
    district: district !== city ? district : undefined };
}

// A high confidence US address can refer to the street itself, or to another
// building. Require the requested number and street, or both crossing roads.
function streetKey(line: string) {
  const words: Record<string, string> = {
    north: "n", south: "s", east: "e", west: "w", boulevard: "blvd", street: "st", avenue: "ave",
    road: "rd", drive: "dr", lane: "ln", place: "pl", parkway: "pkwy", highway: "hwy",
  };
  return line.split(/\s+(?:&|and|at)\s+/i).map(part =>
    normalized(part).split(" ").map(word => words[word] ?? word).join(" ")).sort().join(" & ");
}

export function matchesUSLocation(expected: USLocation, address: {
  locality?: string; postalCode?: string; formattedAddress?: string; addressLine?: string;
  adminDistricts?: { shortName?: string }[]; countryRegion?: { name?: string };
}) {
  const country = address.countryRegion?.name;
  if (country && !/^(?:u\.?s\.?(?:a\.?)?|united states(?: of america)?)$/i.test(country)) return false;
  const state = address.adminDistricts?.[0]?.shortName;
  if (expected.state && state && stateCode(state) !== expected.state) return false;
  if (expected.state && !state && !expected.zip) {
    const parts = address.formattedAddress?.split(",").slice(1) ?? [];
    if (!parts.some(part => stateCode(part.replace(/\s+\d{5}(?:-\d{4})?$/, "")) === expected.state)) return false;
  }
  if (expected.zip && address.postalCode?.split("-")[0] !== expected.zip) return false;
  const city = normalized(address.locality ?? "").replace(/^downtown /, "");
  // A US postal city can differ from the municipality governing it. Only
  // trust the postal label with an exact street match and state or ZIP.
  const postal = address.formattedAddress?.split(",")[1];
  const postalMatch = expected.street && (expected.state || expected.zip) && postal &&
    normalized(postal) === normalized(expected.city);
  if (city !== normalized(expected.city) && !postalMatch) return false;
  const line = address.addressLine || address.formattedAddress?.split(",")[0];
  return !expected.street || (!!line && streetKey(line) === streetKey(expected.street));
}

async function geocodeResults(query: string, signal: AbortSignal) {
  if (!query) return null;
  // Azure can mark the same street in a different borough as High/Good.
  // Standardize directional numbered streets and verify any explicit US ZIP.
  const zip = /,\s*[a-z]{2}\s+(\d{5})(?:-\d{4})?(?:,\s*(?:USA?|United States))?$/i.exec(query)?.[1];
  if (zip) query = query.replace(/\b(North|East|South|West)\s+(\d+(?:st|nd|rd|th))\s+Street\b/i,
    (_, direction: string, ordinal: string) => direction[0].toUpperCase() + " " + ordinal + " St");
  const result = geocodes.safeParse(await request("geocode", {
    "api-version": "2026-01-01", query, top: "4",
  }, signal));
  return result.success ? { query, candidates: result.data.features, zip } : null;
}

type GeocodeResults = NonNullable<Awaited<ReturnType<typeof geocodeResults>>>;

function preciseMatch({ query, candidates, zip }: GeocodeResults, lookup: Lookup, expected?: USLocation) {
  const initial = candidates[0]?.properties;
  // A city alone is useful for intercity connections. A city alongside a
  // landmark is context, not a second pin. Never substitute it for a POI.
  const city = lookup === "intercity" && initial?.type === "PopulatedPlace" &&
    initial.address?.formattedAddress?.split(",")[0].toLowerCase() ===
      query.split(",")[0].toLowerCase().replace(/ city$/, "");
  // Don't promote an unrelated POI just because the first match is a neighbourhood.
  if (lookup !== "general" && !city && initial && area.test(initial.type)) return null;
  const [best, ...others] = lookup === "general" ? candidates : candidates.filter(({ properties: p }) =>
    city ? p.type === "PopulatedPlace" : !area.test(p.type));
  if (!best) return null;
  // Azure assigns medium confidence to IATA codes such as LAX. Accept only
  // one matching airport, not arbitrary lower-confidence place names.
  const airport = lookup === "intercity" && /^[A-Z]{3}$/.test(query) &&
    best.properties.type === "Airport" && best.properties.confidence === "Medium" &&
    !others.some(h => h.properties.type === "Airport");
  if (!airport && best.properties.confidence !== "High") return null;
  const { address, type, matchCodes } = best.properties;
  if (matchCodes?.some(code => code !== "Good")) return null;
  if (zip && address?.postalCode?.split("-")[0] !== zip) return null;
  if (expected && (!address || !matchesUSLocation(expected, address) || (type === "Address" && !expected.street))) return null;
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
    if (lookup !== "general" && distanceKm < .15 && other && other === label) return false;
    if (lookup !== "general" && type === "Park" && hit.properties.type === "PointOfInterest" &&
      distanceKm < 3 && label && other === label &&
      address?.locality && address.locality === hit.properties.address?.locality) return false;
    return hit.properties.type !== type || distanceKm > .4 || !other || !label ||
      !(label === other || label.startsWith(other + " ") || other.startsWith(label + " "));
  })) return null;
  if (/^(Country|Continent|AdminDivision[12]|Region|Ocean|Sea)/i.test(type)) return null;
  const location = address?.locality
    ? [address.locality, address.countryRegion?.name].filter(Boolean).join(", ")
    : address?.formattedAddress;
  return { lon, lat, type, location, city: address?.locality && location, postalCode: address?.postalCode };
}

async function geocode(query: string, signal: AbortSignal) {
  const result = await geocodeResults(query, signal);
  return result && preciseMatch(result, "general");
}

async function waypoint(place: Place, signal: AbortSignal): Promise<Point | null> {
  if (place.pin) return pinPoint(place.pin);
  const query = queryFor(place);
  const match = await geocode(query, signal);
  if (match && !area.test(match.type)) return [match.lon, match.lat];
  if (query !== place.address?.trim() || !place.name.trim()) return null;
  // "Paris, France" identifies the city, so try the landmark with that context.
  const named = await geocode(place.name.trim() + ", " + query, signal);
  return named && !area.test(named.type) ? [named.lon, named.lat] : null;
}

const places = z.object({
  results: z.array(z.object({
    poi: z.object({ name: z.string() }),
    address: z.object({
      municipality: z.string().optional(), country: z.string().optional(), postalCode: z.string().optional(),
      freeformAddress: z.string().optional(), countrySubdivision: z.string().optional(),
      streetNumber: z.string().optional(), streetName: z.string().optional(),
    }),
    position: z.object({ lat: latitude, lon: longitude }),
  })),
});

function normalized(s: string) {
  return s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

// In unnumbered international addresses, a trailing numeric postal code
// identifies a district. Keep it as a constraint even on shorter queries.
export function numericPostcode(context: string) {
  return /(?:^|[\s,])(\d{4,6})\s*(?:,\s*[^,\d]+)?$/.exec(context)?.[1];
}

// A postal area or unrelated building is never a pin for the venue. It
// can still identify which part of the original address names the city.
function cityHint(result: GeocodeResults, context: string, postalCode?: string) {
  const address = result.candidates[0]?.properties.address;
  if (!address?.locality) return;
  const parts = context.split(",").map(part => normalized(postalCode ? part.replace(postalCode, "") : part));
  const index = parts.indexOf(normalized(address.locality));
  if (index < 0) return;
  const country = address.countryRegion?.name;
  return {
    locality: address.locality,
    country: country && parts.includes(normalized(country)) ? normalized(country) : undefined,
    districts: parts.slice(0, index).filter(Boolean),
  };
}

// Search can resolve named businesses that geocoding doesn't know. It also
// returns fuzzy guesses worldwide, so require a name *and* municipality match.
async function findPoi(name: string, context: string, signal: AbortSignal, expected?: USLocation,
  hint?: ReturnType<typeof cityHint>, postalCode?: string) {
  const result = places.safeParse(await request("search/poi/json", {
    "api-version": "1.0", query: name + ", " + (hint?.locality || context), limit: "5",
  }, signal));
  if (!result.success || signal.aborted) return null;
  const parts = context.split(",").map(normalized);
  const exact = normalized(name);
  const matches = result.data.results.filter(({ address, poi }) => {
    if (!address.municipality || normalized(poi.name) !== exact) return false;
    if (!expected) {
      const city = normalized(address.municipality);
      if (hint ? normalized(hint.locality) !== city : !parts.includes(city)) return false;
      if (hint?.country && normalized(address.country ?? "") !== hint.country) return false;
      if (!postalCode) return true;
      return address.postalCode ? address.postalCode === postalCode
        : normalized(address.freeformAddress ?? "").split(" ").includes(postalCode);
    }
    return matchesUSLocation(expected, {
      locality: address.municipality, postalCode: address.postalCode, formattedAddress: address.freeformAddress,
      countryRegion: { name: address.country }, adminDistricts: [{ shortName: address.countrySubdivision }],
      addressLine: address.streetNumber && address.streetName ? address.streetNumber + " " + address.streetName : undefined,
    });
  });
  // Two branches can share a name and city. Only narrow them by a whole
  // district component explicitly present before the requested city.
  const nearby = hint?.districts.length ? matches.filter(({ address }) =>
    address.freeformAddress?.split(",").some(part => hint.districts.includes(normalized(part)))) : [];
  const [hit, ...other] = nearby.length ? nearby : matches;
  if (!hit) return null;
  const { lon, lat } = hit.position;
  if (other.some(r => Math.hypot(lon - r.position.lon, lat - r.position.lat) > .004)) return null;
  const city = [hit.address.municipality, hit.address.country].filter(Boolean).join(", ");
  return { point: [lon, lat] as Point, city, cityOnly: false };
}

/** Prefer a numbered address, then the landmark with city context. A street
 * without a number can be kilometres long. Never route to a city centre. */
export async function mapWaypoint(place: Place, allowCity: boolean, signal: AbortSignal, hint?: string, expected?: USLocation) {
  if (place.pin) return { point: pinPoint(place.pin), city: undefined, cityOnly: false };
  const { name, address = "" } = place;
  const parts = address.split(",").map(s => s.trim());
  const context = expected
    ? [expected.city, [expected.state, expected.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ")
    : parts.slice(-2).join(", ") || hint || "";
  const named = [name, context].filter(Boolean).join(", ");
  const queries = /\d/.test(parts[0]) ? [address, named] : [named, address];
  if (expected?.street) {
    queries[0] = expected.street + ", " + context;
    queries[1] = expected.district ? expected.street + ", " + expected.district : address;
    if (queries[0] === queries[1]) queries[1] = named;
  }
  const landmark = !expected && !allowCity && !/\d/.test(parts[0]);
  const postalCode = landmark ? numericPostcode(address || context) : undefined;
  let city: ReturnType<typeof cityHint>;
  for (const query of new Set(queries)) {
    if (!query || signal.aborted) continue;
    const result = await geocodeResults(query, signal);
    if (!result) continue;
    const match = preciseMatch(result, allowCity ? "intercity" : "landmark", expected);
    if (landmark) {
      city ??= cityHint(result, address || context, postalCode);
      if (match?.type === "Address" || (postalCode && match?.postalCode !== postalCode)) continue;
    }
    if (match) return {
      point: [match.lon, match.lat] as Point, city: match.city, cityOnly: match.type === "PopulatedPlace",
    };
  }
  return context && !signal.aborted ? findPoi(name, context, signal, expected, city, postalCode) : null;
}

type RoutePoints = [Point, Point] | [Point, Point, Point];
function directions(
  points: RoutePoints, mode: "walk" | "drive", option: "routePath" | "routeSummary", signal: AbortSignal,
) {
  return request("route/directions", { "api-version": "2025-01-01" }, signal, {
    type: "FeatureCollection",
    travelMode: mode === "walk" ? "walking" : "driving",
    routeOutputOptions: [option],
    features: points.map((coordinates, pointIndex) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates },
      properties: { pointIndex, pointType: points.length === 3 && pointIndex === 1 ? "viaWaypoint" : "waypoint" },
    })),
  });
}

const routePaths = z.object({
  features: z.array(z.object({ properties: z.object({ type: z.string() }), geometry: z.unknown() })),
});
const line = z.array(point).min(2);
const geometry = z.discriminatedUnion("type", [
  z.object({ type: z.literal("MultiLineString"), coordinates: z.array(line).min(1) }),
  z.object({ type: z.literal("LineString"), coordinates: line }),
]);

/** Request just the path. A gap between parts must never render as an invented road. */
export async function mapPath(
  a: Point, b: Point, mode: "walk" | "drive", signal: AbortSignal,
): Promise<Point[] | null> {
  const result = routePaths.safeParse(await directions([a, b], mode, "routePath", signal));
  if (!result.success || signal.aborted) return null;
  const feature = result.data.features.find(f => f.properties.type === "RoutePath");
  const parsed = geometry.safeParse(feature?.geometry);
  if (!parsed.success) return null;
  if (parsed.data.type === "LineString") return parsed.data.coordinates;
  const [path, ...parts] = parsed.data.coordinates;
  for (const part of parts) {
    const last = path.at(-1)!;
    if (last[0] !== part[0][0] || last[1] !== part[0][1]) return null;
    for (let i = 1; i < part.length; i++) path.push(part[i]);
  }
  return path;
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

type Summary = { minutes: number; km: number };
const samePoint = (a: Point, b: Point) => a[0] === b[0] && a[1] === b[1];

function pathMeters(points: Point[]) {
  let meters = 0;
  for (let i = 1; i < points.length; i++) meters += 1000 * km(points[i - 1], points[i]);
  return meters;
}

// A river or a railway can make a perfectly valid walk much longer than the
// straight line. Reject a long detour only if Play Trip has a substantially
// shorter pedestrian path through every requested pin.
async function conflictsWithFootpaths(points: RoutePoints, meters: number) {
  let local = 0;
  for (let i = 1; i < points.length; i++) {
    const path = await kyotoWalk(points[i - 1], points[i]);
    if (!path) return false;
    local += pathMeters([points[i - 1], ...path, points[i]]);
  }
  return meters > 2 * local + 500;
}

async function routeSummary(points: RoutePoints, mode: "walk" | "drive", signal: AbortSignal): Promise<Summary | null> {
  const data = await directions(points, mode, "routeSummary", signal);
  const parsed = routes.safeParse(data);
  if (!parsed.success || signal.aborted) return null;
  const path = parsed.data.features.find(f => f.properties.type === "RoutePath")?.properties;
  if (!path?.distanceInMeters || !path.durationInSeconds) return null;
  // Limited road coverage can snap both endpoints onto the same small road.
  // Allow for entrance offsets, but reject a route that misses most of a leg.
  const minimum = pathMeters(points);
  if (path.distanceInMeters + 100 < 0.9 * minimum) return null;
  if (mode === "walk" && path.distanceInMeters > 2 * minimum + 500 &&
    await conflictsWithFootpaths(points, path.distanceInMeters)) return null;
  if (signal.aborted) return null;
  return {
    minutes: Math.ceil(path.durationInSeconds / 60),
    km: Math.round(path.distanceInMeters) / 1000,
  };
}

/** A route summary only. Do not send route geometry or turn-by-turn directions to the client. */
export async function routeTravel(
  from: Place, to: Place, mode: "walk" | "drive", signal: AbortSignal,
): Promise<Travel | null> {
  if (!env.AZURE_MAPS_KEY || signal.aborted || (mode !== "walk" && mode !== "drive")) return null;
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(6000)]);
  const [a, b] = await Promise.all([waypoint(from, deadline), waypoint(to, deadline)]);
  if (!a || !b || samePoint(a, b)) return null;
  const summary = await routeSummary([a, b], mode, deadline);
  return summary && { mode, source: "route", ...summary };
}

/** Compare travel only. Both routes share the same endpoints, mode and time budget.
 * A viaWaypoint forces the route through the stop without adding visit time. */
export async function compareDetour(
  from: Place, via: Place, to: Place, mode: "walk" | "drive", signal: AbortSignal,
): Promise<{ direct: Summary; via: Summary } | null> {
  if (!env.AZURE_MAPS_KEY || signal.aborted || (mode !== "walk" && mode !== "drive")) return null;
  const stops = [from, via, to];
  const keys = stops.map(stop => stop.pin
    ? JSON.stringify(pinPoint(stop.pin)) : normalized([stop.name, stop.address].join(" ")));
  if (keys.includes("") || new Set(keys).size !== stops.length) return null;
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(6000)]);
  const [a, b, c] = await Promise.all(stops.map(place => waypoint(place, deadline)));
  if (!a || !b || !c || samePoint(a, b) || samePoint(b, c) || samePoint(a, c)) return null;
  const [direct, detour] = await Promise.all([
    routeSummary([a, c], mode, deadline),
    routeSummary([a, b, c], mode, deadline),
  ]);
  return direct && detour && !deadline.aborted ? { direct, via: detour } : null;
}

const celsius = z.object({ unit: z.literal("C"), value: z.number() });
const dailyForecast = z.object({
  date: z.string(),
  day: z.object({ shortPhrase: z.string().nullish(), iconPhrase: z.string().nullish() }),
  temperature: z.object({ minimum: celsius, maximum: celsius }),
});

const windows = [1, 5, 10, 15, 25, 45];
const maxDays = windows.at(-1)!;
const dayMs = 86_400_000;
const calendarDate = (time: number) => new Date(time).toISOString().slice(0, 10);
type WeatherReport = { weather: Forecast[]; weatherNotice?: string };
type SkipReason = "past" | "future" | "location" | "unavailable";

const forecastEnvelope = z.object({ forecasts: z.array(z.unknown()) });

async function fetchForecast(query: string, duration: number, signal: AbortSignal) {
  const data = await request("weather/forecast/daily/json", {
    "api-version": "1.1", query, duration: String(duration), unit: "metric", language: "en-US",
  }, signal);
  const parsed = forecastEnvelope.safeParse(data);
  if (!parsed.success || signal.aborted) return null;
  // Each day stands on its own. One malformed value must not hide the rest.
  const forecasts = new Map<string, string>();
  for (const raw of parsed.data.forecasts) {
    const item = dailyForecast.safeParse(raw);
    if (!item.success) continue;
    const { date, day, temperature: { minimum, maximum } } = item.data;
    const phrase = day.shortPhrase || day.iconPhrase;
    if (!phrase || minimum.value > maximum.value) continue;
    // Keep the provider's calendar date in the destination's time zone.
    forecasts.set(date.split("T")[0], `${phrase} · ${Math.round(minimum.value)}–${Math.round(maximum.value)}°C`);
  }
  return forecasts;
}

async function forecastAt(stop: Place, through: string, earliest: string, signal: AbortSignal) {
  let point: { lat: number; lon: number; location: string } | undefined = stop.pin && { ...stop.pin, location: stop.name };
  if (!point) {
    const results = await geocodeResults(queryFor(stop), signal);
    if (!results) return "unavailable";
    let match = preciseMatch(results, "general");
    if (!match?.location) {
      // An ambiguous street can still have a clear city. Use this coordinate
      // for a city-labelled forecast only, never as a stop pin or route point.
      const fallback = localityQuery(stop.address);
      if (!fallback || signal.aborted) return "location";
      const city = await geocodeResults(fallback.query, signal);
      if (!city) return "unavailable";
      match = preciseMatch(city, "general", usLocation(fallback.query.split(", ")));
      const locality = city.candidates[0]?.properties.address?.locality;
      if (!match?.location || match.type !== "PopulatedPlace" ||
          !locality || normalized(locality) !== normalized(fallback.city)) return "location";
    }
    point = { lat: match.lat, lon: match.lon, location: match.location };
  }
  // Unlike GeoJSON, the weather API expects latitude first.
  const query = [point.lat, point.lon].join(",");
  const required = countDays(earliest, through)!;
  const duration = windows.find(size => size >= required) ?? maxDays;
  const forecasts = await fetchForecast(query, duration, signal);
  if (!forecasts) return "unavailable";

  // Around midnight the provider may still publish a window starting yesterday.
  // Widen a complete but shifted window only once, keeping any existing matches.
  const dates = [...forecasts.keys()].sort();
  const last = dates.at(-1);
  const full = dates.length === duration && last && countDays(dates[0], last) === duration;
  if (full && last < through && duration < maxDays && !signal.aborted) {
    const wider = windows.find(size => size > duration)!;
    const more = await fetchForecast(query, wider, signal);
    more?.forEach((forecast, date) => forecasts.set(date, forecast));
  }
  return { location: point.location, forecasts, horizon: full && duration === maxDays ? last : undefined };
}

function weatherNotice(skipped: Record<SkipReason, string[]>) {
  function dates(items: string[]) {
    const sorted = items.sort();
    if (sorted.length > 2 && countDays(sorted[0], sorted.at(-1)!) === sorted.length) {
      return formatDay(sorted[0]) + " to " + formatDay(sorted.at(-1)!);
    }
    return sorted.map(formatDay).join(", ");
  }
  const notices = [];
  if (skipped.future.length) {
    const first = skipped.future.sort()[0];
    const retry = calendarDate(Date.parse(first) - (maxDays - 1) * dayMs);
    notices.push(`Forecasts reach up to ${maxDays} days ahead. For ${formatDay(first)}, check again around ${formatDay(retry)}.`);
  }
  if (skipped.past.length) notices.push("Forecasts don’t cover past dates.");
  if (skipped.location.length) notices.push(`Add a stop with a pin or a clearer address for ${dates(skipped.location)}.`);
  if (skipped.unavailable.length) notices.push(`Forecast unavailable for ${dates(skipped.unavailable)}. Try again later.`);
  return notices.join(" ");
}

type WeatherDay = { day: number; date: string; stop: Place };

/** Group repeated locations, with two in flight and one deadline for the trip. */
export async function tripWeather(
  days: Array<{ date: string; stops: Place[] }>, signal: AbortSignal,
): Promise<WeatherReport> {
  if (signal.aborted) return { weather: [] };
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(6500)]);
  // Before lookup we only know the possible local dates (UTC−12 to UTC+14).
  // Cover the earliest start, then match the actual dates returned by Maps.
  const now = Date.now();
  const earliest = calendarDate(now - 12 * 3600000);
  const latest = calendarDate(now + 14 * 3600000 + (maxDays - 1) * dayMs);
  const skipped: Record<SkipReason, string[]> = { past: [], future: [], location: [], unavailable: [] };
  const groups = new Map<string, WeatherDay[]>();
  days.forEach(({ date, stops }, day) => {
    if (date < earliest) return skipped.past.push(date);
    if (date > latest) return skipped.future.push(date);
    const stop = stops.find(s => s.pin) ?? stops.find(s => s.address?.trim()) ?? stops[0];
    if (!stop) return skipped.location.push(date);
    const key = stop.pin ? JSON.stringify(pinPoint(stop.pin)) : queryFor(stop).toLowerCase();
    const group = groups.get(key) ?? [];
    group.push({ day, date, stop });
    groups.set(key, group);
  });

  const weather: Forecast[] = [];
  const pending = groups.values();
  async function worker() {
    for (const group of pending) {
      const through = group.map(item => item.date).sort().at(-1)!;
      const result = deadline.aborted ? "unavailable" : await forecastAt(group[0].stop, through, earliest, deadline);
      for (const { day, date, stop } of group) {
        if (typeof result === "string") {
          skipped[result].push(date);
          continue;
        }
        const forecast = result.forecasts.get(date);
        if (forecast) weather.push({ day, location: stop.pin ? stop.name : result.location, forecast });
        else if (result.horizon && date > result.horizon) skipped.future.push(date);
        else skipped.unavailable.push(date);
      }
    }
  }
  await Promise.all([worker(), worker()]);
  if (signal.aborted) return { weather: [] };
  const notice = weatherNotice(skipped);
  weather.sort((a, b) => a.day - b.day);
  return notice ? { weather, weatherNotice: notice } : { weather };
}
