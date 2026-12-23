import type { Pin, Travel } from "@itinerary/schema";
import { routeTravel } from "./azure-maps.ts";
import { km, pinPoint, roadMode } from "@itinerary/shared/play-trip";
import { resolvePlace } from "./place-search.ts";

type Place = { name: string; address?: string; pin?: Pin };
type Mode = "walk" | "drive";
type Issue = { kind: "location" | "timing" | "route"; index: number };
export type PlannedStop = {
  name: string; address: string; time: string; notes?: string; pin?: Pin; travel?: Travel;
  visitMinutes: number; fixed: boolean; required: boolean;
};

function minutes(time: string) {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

function clock(time: number) {
  return [Math.floor(time / 60), time % 60].map(n => String(n).padStart(2, "0")).join(":");
}

// Subtract all preceding visits and journeys. What remains at each stop is
// the cumulative free time, which can only increase. The minimum total shift
// occurs at an original value or an interval boundary. Prefer later starts in a tie, keeping the first
// stop in place when delaying the next one would be equally good.
function schedule(stops: PlannedStop[], issues: Issue[]) {
  let elapsed = 0;
  const offset = stops.map(stop => {
    elapsed += stop.travel?.minutes ?? 0;
    const start = elapsed;
    elapsed += stop.visitMinutes;
    return start;
  });
  const target = stops.map((s, i) => minutes(s.time) - offset[i]);
  const latest = 1440 - elapsed;
  // A long drive shouldn't quietly turn an afternoon visit into a midnight one.
  const maxShift = 90;
  const boundaries = target.flatMap(t => [t, t - maxShift, t + maxShift]);
  const choices = [...new Set([...boundaries, 0, latest])].filter(t => t >= 0 && t <= latest).sort((a, b) => b - a);
  let paths = [{ cost: 0, times: [] as number[] }];
  for (const [i, stop] of stops.entries()) {
    paths = choices.flatMap(t => {
      if (Math.abs(t - target[i]) > (stop.fixed ? 0 : maxShift)) return [];
      const before = paths.find(p => (p.times.at(-1) ?? 0) <= t);
      return before ? [{ cost: before.cost + Math.abs(t - target[i]), times: [...before.times, t] }] : [];
    }).sort((a, b) => a.cost - b.cost);
  }
  if (!paths.length || stops.some((s, i) => i && !s.travel?.minutes)) {
    // With incomplete journeys, the offsets are only lower bounds. Flag
    // definite conflicts, but never move visits assuming a zero-minute leg.
    target.forEach((t, i) => {
      if (t < (target[i - 1] ?? 0) || (i === stops.length - 1 && t > latest)) {
        issues.push({ kind: "timing", index: i });
      }
    });
    return stops;
  }
  return stops.map((s, i) => ({ ...s, time: clock(offset[i] + paths[0].times[i]) }));
}

// Straight-line distance only chooses which single alternative to check.
// Savings are always computed from actual, directional route summaries.
function span(stops: PlannedStop[]) {
  let length = 0;
  for (let i = 1; i < stops.length; i++) {
    length += km(pinPoint(stops[i - 1].pin!), pinPoint(stops[i].pin!));
  }
  return length;
}

function alternative(stops: PlannedStop[]) {
  let distance = span(stops);
  let best: PlannedStop[] | undefined;
  // Keep the departure point, bookings and must-see stops anchored. Swap
  // only two adjacent flexible visits and retain the day's time slots.
  for (let i = 1; i + 1 < stops.length; i++) {
    const a = stops[i], b = stops[i + 1];
    if (a.fixed || b.fixed || a.required || b.required) continue;
    const option = stops.slice();
    option[i] = { ...b, time: a.time };
    option[i + 1] = { ...a, time: b.time };
    const length = span(option);
    if (length < distance) {
      distance = length;
      best = option;
    }
  }
  return best;
}

/** Scope the cache to one draft day, pin batch or chat turn. Never share results across trips. */
export function createVerifier(signal: AbortSignal) {
  const locations = new Map<string, Promise<Pin | null>>();
  const routes = new Map<string, Promise<Travel | null>>();

  // Share in-flight work as well as results, including misses. Provider
  // timeouts degrade to estimates. Cancelling planning cancels the whole day.
  function lookup<T>(cache: Map<string, Promise<T | null>>, key: string, limit: number, ms: number,
    load: (deadline: AbortSignal) => Promise<T | null>) {
    signal.throwIfAborted();
    const hit = cache.get(key);
    if (hit) return hit;
    if (cache.size >= limit) return Promise.resolve(null);
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(ms)]);
    const result = new Promise<T | null>(resolve => {
      const expired = () => resolve(null);
      deadline.addEventListener("abort", expired, { once: true });
      void load(deadline).then(resolve, expired).finally(() => deadline.removeEventListener("abort", expired));
    }).then(value => {
      signal.throwIfAborted();
      return deadline.aborted ? null : value;
    });
    cache.set(key, result);
    return result;
  }

  // Allow room for the initial stops, corrections and alternate venues.
  // Route using the matched pins rather than geocoding those places again.
  async function locate({ name, address, pin }: Place): Promise<Pin | null> {
    signal.throwIfAborted();
    if (pin) return pin;
    const key = JSON.stringify([name.trim(), address?.trim() || ""]);
    return lookup(locations, key, 16, 2200, async deadline => {
      const point = await resolvePlace({ name, address }, deadline);
      return point ? { ...point, source: "auto" as const } : null;
    });
  }

  async function route(from: Place, to: Place, mode: Mode): Promise<Travel | null> {
    signal.throwIfAborted();
    const a = from.pin, b = to.pin;
    if (!a || !b || (a.lon === b.lon && a.lat === b.lat)) return null;
    const key = JSON.stringify([mode, a.lon, a.lat, b.lon, b.lat]);
    return lookup(routes, key, 21, 1800, deadline => routeTravel(
      { name: from.name, pin: a }, { name: to.name, pin: b }, mode, deadline,
    ));
  }

  async function measure(stops: PlannedStop[], issues: Issue[]): Promise<PlannedStop[]> {
    const legs = await Promise.all(stops.map((stop, i) => {
      if (!i) return null;
      const from = stops[i - 1];
      if (!from.pin || !stop.pin) return null;
      // Use the same local fallback as Play Trip only for an unspecified
      // mode. A train or ferry must never be routed as a drive.
      const mode = stop.travel?.mode ?? roadMode(km(pinPoint(from.pin), pinPoint(stop.pin)));
      if (mode !== "walk" && mode !== "drive") return null;
      return route(from, stop, mode);
    }));
    return stops.map((stop, i) => {
      const { travel, ...visit } = stop;
      if (!i) return visit;
      if (legs[i]) return { ...visit, travel: legs[i] };
      if (!travel?.minutes || ((travel.mode === "walk" || travel.mode === "drive") && stop.pin && stops[i - 1].pin)) {
        issues.push({ kind: "route", index: i });
      }
      return travel ? { ...visit, travel: { ...travel, source: "estimate" as const } } : visit;
    });
  }

  async function verify(input: PlannedStop[]) {
    signal.throwIfAborted();
    const issues: Issue[] = [];
    const pins = await Promise.all(input.map(locate));
    const located = input.map((stop, i) => {
      if (pins[i]) return { ...stop, pin: pins[i] };
      issues.push({ kind: "location", index: i });
      return { ...stop };
    });
    const measured = await measure(located, issues);
    signal.throwIfAborted();
    const total = (list: PlannedStop[]) => list.reduce((sum, s) => sum + (s.travel?.minutes ?? 0), 0);
    const original = total(measured);
    // A multi-day journey needs explicit attention rather than a savings claim.
    if (!issues.length && measured.length >= 3 && original > 20 && original <= 1440 &&
        measured.slice(1).every(s => s.travel?.source === "route" && s.travel.mode === measured[1].travel?.mode)) {
      const option = alternative(measured);
      if (option) {
        const rejected: Issue[] = [];
        const candidate = schedule(await measure(option, rejected), rejected);
        signal.throwIfAborted();
        const savedMinutes = original - total(candidate);
        if (!rejected.length && savedMinutes >= 20 && savedMinutes * 5 >= original) {
          return { stops: candidate, issues, savedMinutes };
        }
      }
    }
    return { stops: schedule(measured, issues), issues, savedMinutes: 0 };
  }
  return { locate, route, verify };
}
