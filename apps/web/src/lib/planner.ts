import type { Travel, TravelMode, Suggestion } from "@itinerary/schema";
import { reduce, type Doc, type Stop } from "@itinerary/shared/editor";

export type { Suggestion } from "@itinerary/schema";
export type Finding = Suggestion & { local?: boolean };

function minuteOfDay(time: string) {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

/** Only flag conflicts that follow directly from the times the user entered. */
export function timingChecks(doc: Doc): Finding[] {
  const issues: Finding[] = [];
  doc.days.forEach(({ stops }, day) => {
    let previous = -1;
    let travel = 0;
    stops.forEach((stop, i) => {
      travel += stop.travel?.minutes ?? 0;
      if (!stop.time) return;
      if (previous >= 0) {
        const prior = stops[previous];
        const gap = minuteOfDay(stop.time) - minuteOfDay(prior.time!);
        const issue = { day, stop: i, to: 0, name: "", address: "", local: true };
        if (gap < 0) {
          const to = stops.findIndex(s => s.time && s.time > stop.time!);
          issues.push({ ...issue, kind: "move", to, title: "Stops out of time order",
            reason: stop.name + " starts at " + stop.time + ", before " + prior.name + " at " + prior.time + "." });
        } else if (gap === 0) {
          issues.push({ ...issue, kind: "tip", title: "Same start time",
            reason: prior.name + " and " + stop.name + " both start at " + stop.time + "." });
        } else if (gap <= travel) {
          issues.push({ ...issue, kind: "tip", title: "Tight connection",
            reason: "There are " + gap + " minutes between start times. Travel alone takes about " + travel + " minutes, leaving no time at " + prior.name + "." });
        }
      }
      previous = i;
      travel = 0;
    });
  });
  return issues;
}

/** A suggested change can move one card within a day. Preview and apply use
 * the same result. Timed AI moves keep the schedule's slots in their order. */
export function previewMove(doc: Doc, suggestion: Finding): Doc | null {
  const { kind, day, stop, to, local } = suggestion;
  const stops = doc.days[day]?.stops;
  if (kind !== "move" || !stops?.[stop] || !stops[to] || to === stop) return null;
  const start = Math.min(stop, to);
  const end = Math.max(stop, to);
  const segment = stops.slice(start, end + 1);
  if (!local && (segment.length > 4 ||
    segment.some((s, i) => i && s.time && segment[i - 1].time && s.time <= segment[i - 1].time!))) return null;
  let result = reduce(doc, { type: "drop", key: stops[stop].key, day, index: to });
  if (!local) {
    segment.forEach((slot, i) => {
      const next = result.days[day].stops[start + i];
      if (next.time !== slot.time) {
        result = reduce(result, { type: "update", key: next.key, patch: { time: slot.time ?? "" } });
      }
    });
  }
  return result;
}

function location(stop: Stop, includePin = true) {
  return { name: stop.name, address: stop.address, pin: includePin ? stop.pin : undefined };
}

async function plan(body: object, signal?: AbortSignal) {
  const response = await fetch("/api/plan", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body), signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error || "Couldn’t reach the planner. Try again in a moment.");
  return data;
}

export async function estimateTravel(from: Stop, to: Stop, mode: TravelMode, signal?: AbortSignal, ai?: boolean): Promise<Travel> {
  const route = !ai && (mode === "walk" || mode === "drive");
  const result = await plan({ task: "estimate", from: location(from, route), to: location(to, route), mode, ai }, signal);
  return result.travel;
}

export type Forecast = { day: number; location: string; forecast: string };
export type Review = { suggestions: Suggestion[]; weather: Forecast[]; weatherNotice?: string };

export async function reviewTrip(doc: Doc, signal: AbortSignal): Promise<Review> {
  const days = doc.days.map(({ date, stops }) => ({
    date, stops: stops.map(stop => ({ ...location(stop), time: stop.time, travel: stop.travel })),
  }));
  const result = await plan({ task: "review", days }, signal);
  return result;
}
