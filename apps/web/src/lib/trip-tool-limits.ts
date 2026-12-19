import type { Overnight, Pin } from "@itinerary/schema";

// Bound whole-trip tools separately from the larger editable document.
// A stay consumes mapping quota but doesn't count as an activity.
export const TOOL_LIMITS = {
  days: 31,
  stops: 100,
  mapBytes: 100_000,
  planBytes: 28_000,
} as const;

export const tripCapacity = `up to ${TOOL_LIMITS.stops} stops across ${TOOL_LIMITS.days} days`;

export function countStops(days: { stops: unknown[] }[]) {
  return days.reduce((total, day) => total + day.stops.length, 0);
}

// Allow at most one pin per stop or stay. A validated pin contains only two
// finite numbers and a short ASCII enum, so string length is also UTF-8 size.
export const maxPinBytes = (TOOL_LIMITS.stops + TOOL_LIMITS.days) * 100;
const fieldBytes = (pin?: Pin) => pin ? ',"pin":'.length + JSON.stringify(pin).length : 0;

export function pinBytes(days: { stops: { pin?: Pin }[]; overnight?: Overnight }[]) {
  let total = 0;
  for (const { stops, overnight } of days) {
    for (const stop of stops) total += fieldBytes(stop.pin);
    if (overnight?.kind === "stay") total += fieldBytes(overnight.pin);
  }
  return total;
}
