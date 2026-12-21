import { LIMITS } from "@itinerary/schema";
import { z } from "zod";
import { mapWaypoint, matchesUSLocation, numericPostcode, requestMaps, usLocation, type USLocation } from "./azure-maps.ts";
import { kyotoPoint } from "./kyoto-routes.ts";
import type { PlacePoint, PlaceResult, PlaceResults } from "@itinerary/shared/places";

type Search = { query: string; near?: PlacePoint; context?: string };
const lat = z.number().min(-90).max(90);
const lon = z.number().min(-180).max(180);
const label = z.string().trim().min(1).max(LIMITS.address);
const geocode = z.object({
  geometry: z.object({ type: z.literal("Point"), coordinates: z.tuple([lon, lat]) }),
  properties: z.object({
    type: z.string(),
    confidence: z.string(),
    matchCodes: z.array(z.string()).optional(),
    address: z.object({
      formattedAddress: label,
      locality: z.string().optional(),
      postalCode: z.string().optional(),
      adminDistricts: z.array(z.object({ shortName: z.string().optional() })).optional(),
      countryRegion: z.object({ name: z.string().optional() }).optional(),
    }),
  }),
});
const suggestion = z.object({
  type: z.enum(["POI", "Point Address"]),
  poi: z.object({ name: label }).optional(),
  position: z.object({ lat, lon }),
  address: z.object({
    freeformAddress: label,
    country: z.string().optional(),
    municipality: z.string().optional(),
  }),
});

function normalize(s: string) {
  return s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function distanceKm(a: PlacePoint, b: PlacePoint) {
  const d = Math.abs(a.lon - b.lon);
  return 111 * Math.hypot(a.lat - b.lat, Math.min(d, 360 - d) * Math.cos(a.lat * Math.PI / 180));
}

// A previous stop can suggest a city. Never append its street number or
// override a destination explicitly typed into the search box.
function cityHint(query: string, context = "") {
  if (query.includes(",")) return "";
  const parts = context.split(",").map(s => s.trim()).filter(Boolean);
  if (parts.length > 1) parts.shift();
  return parts.slice(-2).map(p => p.replace(/\s*\b\d{4,}(?:-\d+)?\b/g, "").trim())
    .filter(p => p && !/\d/.test(p) && normalize(p) !== normalize(query)).join(", ");
}

const area = /^(PopulatedPlace|Municipality|Neighborhood|AdminDivision|Postcode|PostalCode|Road|Street|City|Country|Continent|Region|Ocean|Sea)/i;
const collection = z.object({ features: z.array(z.unknown()) });
const matches = z.object({ results: z.array(z.unknown()) });

/** Geocoding recognizes complete landmarks and addresses. Fuzzy search's
 * typeahead index also covers partial names and businesses with coordinates. */
export async function searchPlaces({ query, near, context }: Search, signal: AbortSignal): Promise<PlaceResults | null> {
  const hint = cityHint(query, context);
  const text = hint ? query + ", " + hint : query;
  const nearby = query.includes(",") ? undefined : near;
  const [locations, places] = await Promise.all([
    requestMaps("geocode", {
      "api-version": "2026-01-01", query: text, top: "5",
      ...(nearby && { coordinates: nearby.lon + "," + nearby.lat }),
    }, signal).then(data => collection.safeParse(data)),
    requestMaps("search/fuzzy/json", {
      "api-version": "1.0", typeahead: "true", query: nearby ? query : text, limit: "8",
      idxSet: "POI,PAD", language: "en-US",
      ...(nearby && { lat: String(nearby.lat), lon: String(nearby.lon) }),
    }, signal).then(data => matches.safeParse(data)),
  ]);
  if (signal.aborted || (!locations.success && !places.success)) return null;

  const results: PlaceResult[] = [];
  const [name, ...locality] = text.split(",").map(normalize);
  const zip = /,\s*[a-z]{2}\s+(\d{5})\b/i.exec(query)?.[1];
  const number = /^(\d+\w*)\s/.exec(name)?.[1];
  let center: PlacePoint | undefined;
  function add(candidate: PlaceResult) {
    if (!candidate.name || candidate.address.length > LIMITS.address) return;
    if (zip && !candidate.address.includes(zip)) return;
    if (number && !normalize(candidate.address).split(" ").includes(number)) return;
    if (nearby && distanceKm(nearby, candidate) > 100) return;
    if (results.some(r => r.name === candidate.name && r.address === candidate.address)) return;
    if (results.some(r => distanceKm(candidate, r) < .04 &&
      (normalize(r.name) === normalize(candidate.name) || /^\d/.test(candidate.name) && /^\d/.test(r.name)))) return;
    results.push(candidate);
  }

  for (const raw of locations.data?.features ?? []) {
    const match = geocode.safeParse(raw);
    if (!match.success) continue;
    const { geometry, properties: p } = match.data;
    const [lon, lat] = geometry.coordinates;
    const address = p.address.formattedAddress;
    if (area.test(p.type)) {
      if ((p.confidence === "High" || p.confidence === "Medium") &&
          (!nearby || distanceKm(nearby, { lat, lon }) <= 100)) center ??= { lat, lon };
      continue;
    }
    if (p.confidence !== "High" || p.matchCodes?.some(code => code !== "Good")) continue;
    const title = address.split(",")[0].trim();
    // Geocoders sometimes return an entire street for a building number.
    if (p.type === "Address" && !/\d/.test(title)) continue;
    const district = p.address.adminDistricts?.[0]?.shortName;
    const town = p.address.locality || district;
    const display = town && p.type !== "Address" && address.split(",").length <= 2 &&
        !normalize(address).includes(normalize(town))
      ? [title, town, p.address.countryRegion?.name].filter(Boolean).join(", ") : address;
    add({ name: title, address: display, lat, lon });
  }

  // Fuzzy matches can be unrelated POIs on another continent. Require the
  // actual name prefix and a matching locality or a nearby position.
  const anchor = nearby || center || results[0];
  for (const raw of places.data?.results ?? []) {
    const match = suggestion.safeParse(raw);
    if (!match.success) continue;
    const { type, poi, position, address } = match.data;
    const title = type === "POI" ? poi?.name : address.freeformAddress.split(",")[0].trim();
    if (!title || !name || !normalize(title).startsWith(name)) continue;
    const region = normalize([address.freeformAddress, address.municipality, address.country].join(" "));
    if (anchor) {
      if (distanceKm(anchor, position) > 100) continue;
    } else if (locality.length && !locality.some(s => s && region.includes(s))) continue;
    const country = address.country;
    const full = country && !address.freeformAddress.includes(country)
      ? address.freeformAddress + ", " + country : address.freeformAddress;
    add({ name: title, address: full, ...position });
  }
  // Keep exact landmarks ahead of businesses that merely start with
  // the same words, then prefer a nearer branch for otherwise equal hits.
  results.sort((a, b) => Number(normalize(b.name) === name) - Number(normalize(a.name) === name)
    || (nearby ? distanceKm(a, nearby) - distanceKm(b, nearby) : 0));
  return { results: results.slice(0, 5), ...(center && { center }) };
}

// Some landmark indexes recognize "Ueno Park, Tokyo" but miss the landmark
// when a district intervenes. Retrying with less context requires both an
// exact name and independent confirmation of the city in the returned address.
async function cityLandmark(name: string, city: string, signal: AbortSignal, expected?: USLocation): Promise<PlacePoint | null> {
  const response = collection.safeParse(await requestMaps("geocode", {
    "api-version": "2026-01-01", query: name + ", " + city, top: "5",
  }, signal));
  if (!response.success || signal.aborted) return null;
  const exact = [];
  for (const raw of response.data.features) {
    const hit = geocode.safeParse(raw);
    if (!hit.success) continue;
    const { properties: p, geometry } = hit.data;
    if (p.confidence !== "High" || area.test(p.type) || p.type === "Address" ||
      p.matchCodes?.some(code => code !== "Good")) continue;
    if (normalize(p.address.formattedAddress.split(",")[0]) !== normalize(name)) continue;
    if (expected && !matchesUSLocation(expected, p.address)) continue;
    const locality = normalize(p.address.locality ?? "");
    // Tokyo stations may identify the ward as their locality.
    const inWard = locality.endsWith(" ku") &&
      p.address.adminDistricts?.some(d => normalize(d.shortName ?? "") === normalize(city));
    if (locality !== normalize(city) && !inWard) continue;
    const [lon, lat] = geometry.coordinates;
    exact.push({ lon, lat });
  }
  return exact.length === 1 ? exact[0] : null;
}

/** Drafts use the stricter playback matcher, never the first suggestion.
 * Treat AI-provided districts as context only. Otherwise a station named
 * for the district could become the pin for an entirely different stop. */
export async function resolvePlace(
  { name, address }: { name: string; address?: string }, signal: AbortSignal,
): Promise<PlacePoint | null> {
  if (signal.aborted) return null;
  const local = kyotoPoint(name, address);
  if (local) return { lon: local[0], lat: local[1] };
  const parts = address?.split(",").map(s => s.trim()).filter(Boolean) ?? [];
  const first = parts[0] ?? "";
  const numbered = /\d/.test(first) && !/\d[ -]?(?:ch[oō]me|丁目)$/i.test(first);
  const expected = usLocation(parts);
  const street = numbered || !!expected?.street;
  const place = street ? { name, address } : { name };
  const match = await mapWaypoint(place, false, signal, street ? undefined : address, expected);
  if (signal.aborted) return null;
  if (match && !match.cityOnly) return { lon: match.point[0], lat: match.point[1] };
  // At most three lookups. A city-only query must never drop an explicit
  // street or postal constraint. US retries separately validate ZIPs.
  if (!expected && address && numericPostcode(address)) return null;
  const city = expected?.city ?? parts.at(-1);
  if (street || parts.length < 2 || !city || !/^\p{L}[\p{L}\p{M} .'-]+$/u.test(city)) return null;
  return cityLandmark(name, city, signal, expected);
}
