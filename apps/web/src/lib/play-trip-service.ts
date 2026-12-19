import type { TravelMode } from "@itinerary/schema";
import { mapPath, mapWaypoint } from "./azure-maps";
import { kyotoPoint, kyotoWalk } from "./kyoto-routes";
import { pinPoint, type PlayRequest, type PlayStop, type PlayTrip, type Point } from "./play-trip";

type Waypoint = { point: Point; city?: string; cityOnly?: boolean } | null;
type RoadMode = "walk" | "drive";

function km(a: Point, b: Point) {
  const rad = Math.PI / 180;
  const h = Math.sin((a[1] - b[1]) * rad / 2) ** 2 +
    Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin((a[0] - b[0]) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function roadMode(distance: number, mode?: TravelMode): RoadMode | null {
  if (distance < .005) return null;
  if (mode === "walk") return distance <= 100 ? mode : null;
  if (mode === "drive") return distance <= 2500 ? mode : null;
  // Don't silently use a driving path for rail, flights, cycling, etc.
  if (mode || distance > 500) return null;
  return distance <= 1.6 ? "walk" : "drive";
}

async function road(a: Point, b: Point, mode: RoadMode, signal: AbortSignal): Promise<Point[] | null> {
  const local = mode === "walk" ? await kyotoWalk(a, b) : null;
  const path = local ?? await mapPath(a, b, mode, signal);
  if (!path || path.length < 2 || signal.aborted || km(path[0], path.at(-1)!) < .001) return null;

  // Limited map coverage can snap a waypoint kilometres away from a real stop.
  // Never show those detours or insert fake line segments to the front door.
  const tolerance = Math.min(mode === "walk" ? .25 : .5, Math.max(.05, km(a, b) / 2));
  if (km(a, path[0]) > tolerance || km(b, path.at(-1)!) > tolerance) return null;

  // Long intercity drives can contain tens of thousands of vertices.
  const max = 2048;
  return path.length <= max ? path : Array.from({ length: max }, (_, i) =>
    path[Math.round(i * (path.length - 1) / (max - 1))]);
}

/** Work is bounded per request, with no trip or location data kept between requests. */
export async function playTrip(input: PlayRequest, signal: AbortSignal): Promise<PlayTrip> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(14_000)]);
  const jobSignal = () => AbortSignal.any([deadline, AbortSignal.timeout(4_000)]);
  // Resolve a hotel as a waypoint without changing the activity list or
  // storing a route on tomorrow's first stop. Only explicit plans join days.
  const visits = input.days.map(({ stops, overnight }, d) => {
    const previous = input.days[d - 1]?.overnight;
    const fromNight = previous?.kind === "stay" ? previous.departure : previous?.mode;
    const places = stops.map((stop, i) => ({ ...stop, mode: i ? stop.mode : fromNight }));
    if (overnight?.kind === "stay") {
      places.push({ name: overnight.name, address: overnight.address, pin: overnight.pin, mode: overnight.arrival });
    }
    return places;
  });
  const days = visits.map(stops => ({
    stops: stops.map(({ mode, pin }): PlayStop => ({
      point: pin ? pinPoint(pin) : null, path: null, ...(mode && { mode }),
    })),
  }));
  const all = visits.flatMap((stops, d) =>
    stops.map((place, i) => ({ place, d, i, stop: days[d].stops[i] })));

  async function run(list: typeof all, task: (entry: typeof all[number]) => Promise<void>) {
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(6, list.length) }, async () => {
      while (next < list.length && !deadline.aborted) await task(list[next++]);
    }));
  }

  const pins = new Map<string, Promise<Waypoint>>();
  const cities = days.map(() => new Set<string>());
  const cityOnly = new Set<PlayStop>();
  async function locate({ place, d, i, stop }: typeof all[number], hint?: string) {
    const day = days[d].stops;
    const transfer = input.days[d].overnight;
    const outgoing = i === day.length - 1 && transfer?.kind === "transit" ? transfer.mode : day[i + 1]?.mode;
    const intercity = [stop.mode, outgoing].some(mode =>
      mode === "flight" || mode === "train" || mode === "transit" || mode === "ferry");
    if (intercity || place.name.includes(",")) hint = undefined;
    const address = place.address || hint;
    const isStay = i === input.days[d].stops.length;
    const allowCity = !isStay && (intercity || (!address && (i === 0 || i === day.length - 1)));
    const { name } = place;
    const key = JSON.stringify([name, address, allowCity]);
    let lookup = pins.get(key);
    if (!lookup) {
      const point = kyotoPoint(name, address);
      lookup = point
        ? Promise.resolve({ point, city: "Kyoto, Japan" })
        : mapWaypoint(place, allowCity, jobSignal(), hint);
      pins.set(key, lookup);
    }
    const pin = await lookup;
    if (pin) {
      stop.point = pin.point;
      if (pin.cityOnly) cityOnly.add(stop);
      if (pin.city) cities[d].add(pin.city);
    }
  }
  // Only infer a city if the resolved stops agree. Freeze hints before each
  // pass so network completion order can't affect where a stop is placed.
  const hints = () => cities.map(set => set.size === 1 ? [...set][0] : undefined);
  // A saved pin is authoritative even if a different stop with the same name
  // needs geocoding, or slow lookups exhaust this request's time budget.
  const unresolved = all.filter(s => !s.stop.point);
  const bare = unresolved.filter(s => !s.place.address);
  await run(unresolved.filter(s => s.place.address), locate);
  const byAddress = hints();
  await run(bare, entry => locate(entry, byAddress[entry.d]));
  // An address-free itinerary can still contain a recognizable landmark.
  const byName = hints();
  await run(bare.filter(({ stop, d }) => !stop.point && !byAddress[d] && byName[d]),
    entry => locate(entry, byName[entry.d]));

  const paths = new Map<string, Promise<Point[] | null>>();
  await run(all, async ({ d, i, stop }) => {
    const previous = i ? days[d].stops[i - 1]
      : input.days[d - 1]?.overnight && input.days[d].stops.length ? days[d - 1].stops.at(-1) : undefined;
    const a = previous?.point;
    const b = stop.point;
    if (!a || !b || cityOnly.has(stop) || cityOnly.has(previous)) return;
    const mode = roadMode(km(a, b), stop.mode);
    if (!mode) return;
    const key = JSON.stringify([a, b, mode]);
    const lookup = paths.get(key) ?? road(a, b, mode, jobSignal());
    paths.set(key, lookup);
    stop.path = await lookup;
    if (stop.path) stop.mode = mode;
  });

  return { days: days.map(({ stops }, d) => {
    if (input.days[d].overnight?.kind !== "stay") return { stops };
    const stay = stops.pop()!;
    return { stops, stay };
  }) };
}
