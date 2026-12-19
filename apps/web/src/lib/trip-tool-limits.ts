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
