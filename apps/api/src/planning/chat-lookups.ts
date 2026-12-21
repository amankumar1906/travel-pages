import { z } from "zod";
import { formatDay, LIMITS, type Pin, type Travel } from "@itinerary/schema";
import { compareDetour, tripWeather } from "../maps/azure-maps.ts";
import type { Change, ChatEvent, ChatInput } from "@itinerary/shared/chat";
import { createVerifier } from "../maps/itinerary-verifier.ts";
import { insertIndex } from "@itinerary/shared/editor";
import { km, pinPoint, roadMode } from "@itinerary/shared/play-trip";
import { PlanningError } from "./plan-service.ts";

const index = z.int().nonnegative();
const leg = {
  fromDay: index, fromStop: index, toDay: index, toStop: index, mode: z.enum(["walk", "drive"]),
};
const place = {
  name: z.string().trim().min(1).max(LIMITS.name),
  address: z.string().trim().min(1).max(LIMITS.address),
};

export const lookups = {
  check_weather: {
    description: "Forecast on the actual trip date at a representative stop. Use day=null for all trip dates. Forecasts reach up to 45 days ahead. Do not infer weather for missing dates.",
    schema: z.strictObject({ day: index.nullable() }),
  },
  calculate_route: {
    description: "Measure one walking or driving leg between two saved stops.",
    schema: z.strictObject(leg),
  },
  compare_detour: {
    description: "Compare direct travel with going via a saved stop, even one on a different day.",
    schema: z.strictObject({ ...leg, viaDay: index, viaStop: index }),
  },
  compare_candidate: {
    description: "Locate a specific unsaved public place and compare travel directly between two saved stops with going via that place. Give its name and address including city.",
    schema: z.strictObject({ ...leg, ...place }),
  },
  locate_place: {
    description: "Check whether a specific public place can be located. Include city. Use compare_candidate instead when checking a detour.",
    schema: z.strictObject(place),
  },
};

function parseLookup(name: keyof typeof lookups, raw: unknown) {
  switch (name) {
    case "check_weather": return { kind: name, ...lookups[name].schema.parse(raw) };
    case "locate_place": return { kind: name, ...lookups[name].schema.parse(raw) };
    case "calculate_route": return { kind: name, ...lookups[name].schema.parse(raw) };
    case "compare_detour": return { kind: name, ...lookups[name].schema.parse(raw) };
    case "compare_candidate": return { kind: name, ...lookups[name].schema.parse(raw) };
  }
}

type Place = { name: string; address?: string; pin?: Pin };
type Comparison = NonNullable<Awaited<ReturnType<typeof compareDetour>>>;
type Send = (event: ChatEvent) => void;

export function distance(km: number) {
  return km < 1 ? Math.round(km * 1000) + " m" : Number(km.toFixed(1)) + " km";
}

export function detourText(from: Place, via: Place, to: Place, label: string, comparison: Comparison) {
  const { direct, via: detour } = comparison;
  const minutes = detour.minutes - direct.minutes;
  const km = Math.round((detour.km - direct.km) * 1000) / 1000;
  const extraTime = minutes === 0 ? "same time" : Math.abs(minutes) + " min " + (minutes > 0 ? "longer" : "shorter");
  const extraDistance = km === 0 ? "same distance" : distance(Math.abs(km)) + (km > 0 ? " more" : " less");
  return [
    `${from.name} → ${to.name}`,
    `Direct · ${direct.minutes} min · ${distance(direct.km)}`,
    `Via ${via.name} · ${detour.minutes} min · ${distance(detour.km)}`,
    `${label} only · ${extraTime} · ${extraDistance}`,
  ].join("\n");
}

const mismatch = "I couldn’t match that request to the itinerary. Try naming the day and stop.";
const checkLocation = "I couldn’t verify this location. Check the address or drop a pin before relying on the route.";
const placeKey = ({ name, address }: Place) => JSON.stringify([name.trim(), address?.trim()]).toLowerCase();

export async function checkWeather(days: ChatInput["days"], day: number | null, signal: AbortSignal, send: Send) {
  if (day !== null && !days[day]) throw new PlanningError(mismatch);
  send({ type: "progress", stage: "weather" });
  const { weather, weatherNotice } = await tripWeather(day === null ? days : [days[day]], signal);
  signal.throwIfAborted();
  if (!weather.length) return { status: "unavailable" as const, reason: weatherNotice ?? "Forecast unavailable." };

  const forecasts = weather.map(f => ({
    day: day ?? f.day, date: days[day ?? f.day].date, location: f.location.slice(0, 200), forecast: f.forecast.slice(0, 160),
  }));
  const lines = forecasts.map(f => `Day ${f.day + 1} · ${formatDay(f.date)} · ${f.location} · ${f.forecast}`);
  if (weatherNotice) lines.push(weatherNotice);
  send({ type: "reference", source: "weather", text: lines.join("\n") });
  return weatherNotice
    ? { status: "partial" as const, forecasts, reason: weatherNotice }
    : { status: "available" as const, forecasts };
}

// This state only lives for one request. Only the small return values from
// lookup() go back to the model. Pins, raw provider data and citations do not.
export function createLookups({ days }: ChatInput, signal: AbortSignal, send: Send, journeys = true) {
  const verifier = createVerifier(signal);
  const seen = new Set<string>();
  const candidates = new Map<string, Pin | null>();
  const comparisons: { day: number; stop: number; mode: "walk" | "drive"; candidate?: string; minutes: number }[] = [];

  async function locate(candidate: Place, showMatch = true) {
    const key = placeKey(candidate);
    if (!candidates.has(key)) {
      send({ type: "progress", stage: "place" });
      const pin = await verifier.locate(candidate);
      signal.throwIfAborted();
      candidates.set(key, pin);
      if (pin && showMatch) send({ type: "reference", source: "place", text: `Location matched · ${candidate.name}` });
    }
    return candidates.get(key);
  }

  async function pinned(stop: Place) {
    const pin = stop.pin ?? await verifier.locate(stop);
    return pin ? { ...stop, pin } : null;
  }

  async function runLookup(name: keyof typeof lookups, raw: unknown) {
    const args = parseLookup(name, raw);
    const key = JSON.stringify(args).toLowerCase().replace(/\s+/g, " ");
    if (seen.has(key)) return null;
    seen.add(key);
    if (args.kind === "check_weather") return checkWeather(days, args.day, signal, send);
    if (args.kind === "locate_place") {
      const pin = await locate({ name: args.name, address: args.address });
      return { status: pin ? "located" : "unresolved" };
    }
    const { fromDay, fromStop, toDay, toStop, mode } = args;
    const from = days[fromDay]?.stops[fromStop];
    const to = days[toDay]?.stops[toStop];
    if (!from || !to || from === to) throw new PlanningError(mismatch);
    let via: Place | undefined;
    if (args.kind === "compare_detour") {
      via = days[args.viaDay]?.stops[args.viaStop];
      if (!via || via === from || via === to) throw new PlanningError(mismatch);
    } else if (args.kind === "compare_candidate") {
      const candidate = { name: args.name, address: args.address };
      const pin = await locate(candidate, false);
      if (!pin) return { status: "unresolved", reason: "candidate location could not be confirmed" };
      via = { ...candidate, pin };
    }
    send({ type: "progress", stage: via ? "detour" : "route" });
    const [a, b, c] = await Promise.all([pinned(from), pinned(to), via && pinned(via)]);
    signal.throwIfAborted();
    if (!a || !b || (via && !c)) return { status: "unresolved", reason: "saved stop needs a precise location" };
    const label = mode === "walk" ? "Walking" : "Driving";
    if (c) {
      const comparison = await compareDetour(a, c, b, mode, signal);
      signal.throwIfAborted();
      if (!comparison) return { status: "unavailable", reason: "could not measure both routes" };
      send({ type: "reference", source: "route", text: detourText(a, c, b, label, comparison) });
      const { direct, via } = comparison;
      // Only comparisons around this exact slot can support a replacement.
      if (fromDay === toDay && fromStop + 2 === toStop) {
        const leg = { day: fromDay, stop: fromStop + 1, mode, minutes: via.minutes };
        if (args.kind === "compare_candidate") comparisons.push({ ...leg, candidate: placeKey(c) });
        if (args.kind === "compare_detour" && args.viaDay === leg.day && args.viaStop === leg.stop) {
          comparisons.push(leg);
        }
      }
      return {
        status: "measured", mode, directMinutes: direct.minutes, viaMinutes: via.minutes,
        extraMinutes: via.minutes - direct.minutes, directKm: direct.km, viaKm: via.km, excludesVisit: true,
      };
    }
    const route = await verifier.route(a, b, mode);
    signal.throwIfAborted();
    if (!route?.minutes || !route.km) return { status: "unavailable", reason: "route could not be measured" };
    const text = `${from.name} → ${to.name} · ${label} · ${route.minutes} min · ${distance(route.km)}`;
    send({ type: "reference", source: "route", text });
    return { status: "measured", mode, minutes: route.minutes, km: route.km };
  }

  // A detour comparison only gives a total. Measure each new leg separately
  // so the board and the saved itinerary show the actual incoming times.
  async function measureJourneys(change: Change, place: Place & { pin: Pin }) {
    const stops = days[change.day].stops;
    const adding = change.kind === "add";
    const index = adding ? insertIndex(stops, change.time ?? "") : change.stop;
    const before = stops[index - 1];
    const after = stops[index + (adding ? 0 : 1)];
    if (!before && !after) return;
    send({ type: "progress", stage: "route" });
    async function measure(neighbour: Place | undefined, incoming: boolean, old?: Travel) {
      if (!neighbour) return;
      // Preserve an explicit mode choice, never borrow a bus/train duration
      // or assume that changing a station or airport implies a road journey.
      if (old && old.mode !== "walk" && old.mode !== "drive") return;
      const other = await pinned(neighbour);
      if (!other) return;
      const distance = km(pinPoint(place.pin), pinPoint(other.pin));
      const mode = roadMode(distance, old?.source === "manual" ? old.mode : undefined);
      if (!mode) return;
      const travel = incoming ? await verifier.route(other, place, mode) : await verifier.route(place, other, mode);
      if (travel?.source !== "route" || !travel.minutes) return;
      return { mode, source: "route" as const, minutes: travel.minutes, km: travel.km };
    }
    const [inbound, outbound] = await Promise.all([
      measure(before, true, stops[index]?.travel),
      measure(after, false, after?.travel),
    ]);
    if (inbound || outbound) change.journeys = { inbound, outbound };
    if ((before && !inbound) || (after && !outbound)) missing.add("all travel times");
  }

  // A terminal proposal might bypass the optional lookup tools. Verify its
  // exact public fields here, even if another candidate was just checked.
  async function proposalReason(change: Change) {
    const current = days[change.day].stops[change.stop];
    if (change.kind === "stay" || change.kind === "replace" || change.kind === "add" ||
        (change.kind === "update" && (change.name !== null || change.address !== null))) {
      const name = change.name ?? current.name;
      const address = change.address ?? (change.kind === "update" ? current.address : undefined);
      const candidate = { name, address };
      const pin = await locate(candidate);
      if (!pin) return checkLocation;
      if (change.kind === "stay") {
        change.pin = { lat: pin.lat, lon: pin.lon, source: "auto" };
        return "Approval updates your itinerary. It doesn’t reserve a room.";
      }
      // The model cannot set a pin. Only verified, server-resolved public
      // locations can accompany a terminal proposal for a new place.
      if ((change.kind === "replace" || change.kind === "add") && pin.source === "auto") {
        change.pin = { lat: pin.lat, lon: pin.lon, source: "auto" };
        if (journeys) await measureJourneys(change, { ...candidate, pin });
      }
      if (change.kind === "replace" && (change.time === null || change.time === current.time)) {
        const slot = comparisons.filter(c => c.day === change.day && c.stop === change.stop);
        const via = slot.find(c => c.candidate === placeKey(candidate));
        if (via) {
          const original = slot.find(c => !c.candidate && c.mode === via.mode);
          if (original) {
            const journey = via.mode === "walk" ? "walk" : "drive";
            const time = via.minutes < original.minutes ? "less time" : via.minutes > original.minutes ? "more time" : "the same time";
            return `The ${journey} between your surrounding stops takes ${time} via this place. Check opening hours before you go.`;
          }
          return "I checked the route via this place between your surrounding stops. Allow time for the visit itself.";
        }
      }
      return "Check opening hours before you go.";
    }
  }

  // A proposal replaces model prose. Keep failed checks visible even when
  // Maps confirmed the destination or a later check succeeded.
  const missing = new Set<string>();
  async function lookup(name: keyof typeof lookups, raw: unknown) {
    const result = await runLookup(name, raw);
    if (result?.status === "partial") missing.add("every day’s forecast");
    if (result?.status === "unavailable" || result?.status === "unresolved") {
      if (name === "check_weather") missing.add("the forecast");
      else if (name !== "locate_place") missing.add("all travel times");
    }
    return result;
  }

  async function checkProposal(change: Change) {
    const reason = await proposalReason(change);
    if (!missing.size) return reason;
    const warning = "I couldn’t verify " + [...missing].join(" or ") + ".";
    return [warning, reason].filter(Boolean).join(" ");
  }

  return { lookup, checkProposal };
}
