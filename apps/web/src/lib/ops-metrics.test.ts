import { expect, it } from "vitest";
import type { OpsEvent } from "@itinerary/schema";
import { histogram, summarize } from "../app/ops/metrics";

const event = (task: OpsEvent["task"]): OpsEvent => ({
  id: crypto.randomUUID(), task, durationMs: 34, status: 200, modelCalls: 1, mapsCalls: 0, tools: 0,
  days: 0, stops: 0, pins: 0, legs: 0, routed: 0, repairs: 0, adjusted: 0, conflicts: 0, savedMinutes: 0,
  proposal: false, issue: "none", outcome: "ok", evaluations: [], spans: [],
});

it("uses the nearest rank for p95, counts incomplete calls separately, and shows no fake latency on empty windows", () => {
  const asOf = "2026-12-25T12:00:00.000Z";
  const events = Array.from({ length: 20 }, (_, i) => ({ ...event("review"), durationMs: i + 1, at: asOf }));
  events.push({ ...event("review"), durationMs: 40000, at: "2026-12-25T11:00:00.000Z", outcome: "failed" });
  expect(summarize(events)).toMatchObject({ p95: 19, completed: 20 });
  expect(summarize([]).p95).toBeUndefined();
  const points = histogram({ events, hours: 1, asOf, runs: [], truncated: false });
  expect(points[0].failed).toBe(1);
  expect(points.at(-1)?.total).toBe(20);
});
