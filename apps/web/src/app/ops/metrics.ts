import type { OpsEvent, OpsRun, OpsSnapshot } from "@itinerary/schema";

export type Row = OpsSnapshot["events"][number];
export type Run = OpsSnapshot["runs"][number];
export type Check = OpsEvent["evaluations"][number]["check"];

export const labels = {
  brief: "Trip outline", draft: "Day planning", booking: "Ticket or booking", chat: "Travelbot",
  review: "AI review", play: "Play trip", places: "Place search", estimate: "Travel time",
};
export const outcomes = {
  ok: "Completed", failed: "Failed", cancelled: "Cancelled", limited: "Rate limited", invalid: "Invalid",
};
export const checks: Record<Check, string> = {
  dates: "Heading count matches trip dates", outline: "Distinct day headings", coverage: "All planned stops have pins",
  connections: "Travel times between stops", order: "Start times in order, no flagged conflicts",
  completion: "All requested days returned", target: "Valid card position", grounding: "New venue has a pin",
  memory: "Older turns summarized successfully", sources: "Web citation check",
  budget: "Within model and tool limits", booking: "Booking only adds or updates, without notes",
};

export const scenarios: Record<OpsRun["cases"][number]["scenario"], [string, string]> = {
  la_dates: ["Count both travel dates", "December 25 to 30 in Los Angeles gives six distinct day headings."],
  clarification: ["Ask for missing dates", "Travelbot asks a follow-up question before building a plan."],
  la_draft: ["Build three days in LA", "Every stop has a pin, the schedule fits and Maps measures at least one journey per day."],
  park_swap: ["Replace a beach with a park", "Tongva Park keeps the original time. Both neighboring journeys get measured."],
  flight: ["Read an overnight flight", "Use the local arrival date and time at Kansai. Leave the booking code out."],
  detour: ["Compare a detour", "Measure the direct route and the detour. Leave the itinerary unchanged."],
  hotel_stay: ["Add a three-night hotel stay", "One proposal covers all three nights and pins the Colaba hotel in Mumbai."],
  nearby_backup: ["Find a nearby alternative", "Suggest a different place near Tongva Park after two failed replies, leaving the trip unchanged."],
  web_hours: ["Check Getty Center hours", "Catch the April 6, 2027 closure and cite Getty in one model request, leaving the trip unchanged."],
  memory_recall: ["Recall a dietary preference", "Keep the group’s diet in memory and recall it after 30 unrelated exchanges."],
  memory_correction: ["Use a corrected preference", "Propose the newer breakfast time, even when memory holds an earlier one."],
  memory_avoid: ["Respect a rejected stop", "Choose the alternative park without suggesting the one the group ruled out."],
  memory_board: ["Prioritize the current board", "Report the time on the pier card when an older plan in memory disagrees."],
};

export function time(value: string, full = false) {
  return new Date(value).toLocaleString("en-US", { ...(full ? { month: "short", day: "numeric" } : {}),
    hour: "numeric", minute: "2-digit", ...(full ? {} : { second: "2-digit" }) });
}
export function elapsed(ms: number) {
  return ms < 1000 ? ms + " ms" : Number((ms / 1000).toFixed(2)) + " s";
}
export function count(n: number, noun: string, plural = noun + "s") {
  return n + " " + (n === 1 ? noun : plural);
}
export const needsAttention = (row: Row) => row.outcome !== "ok" || row.evaluations.some(e => !e.pass);
export function summarize(events: Row[]) {
  const completed = events.filter(e => e.outcome === "ok");
  const durations = completed.map(e => e.durationMs).sort((a, b) => a - b);
  const p95 = durations[Math.ceil(.95 * durations.length) - 1];
  const drafts = events.filter(e => e.task === "draft");
  const sum = (key: "stops" | "pins" | "repairs" | "days" | "routed" | "legs") =>
    drafts.reduce((total, row) => total + row[key], 0);
  return {
    p95, completed: completed.length, stops: sum("stops"), pins: sum("pins"),
    repairs: sum("repairs"), days: sum("days"), routed: sum("routed"), legs: sum("legs"),
  };
}

export function histogram({ hours, events, asOf }: OpsSnapshot) {
  const end = Date.parse(asOf);
  const start = end - 3600_000 * hours;
  const bins = hours === 168 ? 28 : hours === 1 ? 12 : 24;
  const width = (end - start) / bins;
  const points = Array.from({ length: bins }, (_, i) => ({ start: start + i * width, total: 0, failed: 0 }));
  for (const row of events) {
    const at = Date.parse(row.at);
    if (at < start || at > end) continue;
    const point = points[Math.min(Math.floor((at - start) / width), bins - 1)];
    point.total++;
    if (row.outcome !== "ok") point.failed++;
  }
  return points;
}
