import { describe, expect, it } from "vitest";
import type { OpsEvent } from "@itinerary/schema";
import { finishChecks, observeOutput } from "./ops-checks.ts";

const event = (task: OpsEvent["task"]): OpsEvent => ({
  id: crypto.randomUUID(), task, durationMs: 34, status: 200, modelCalls: 1, mapsCalls: 0, tools: 0,
  days: 0, stops: 0, pins: 0, legs: 0, routed: 0, repairs: 0, adjusted: 0, conflicts: 0, savedMinutes: 0,
  proposal: false, issue: "none", outcome: "ok", evaluations: [], spans: [],
});

describe("live AI evaluations", () => {
  it("keeps failures across days and distinguishes connections from measured routes", () => {
    const e = event("draft");
    const input = { from: 3, plan: { headings: Array(6).fill("Private day") } };
    const activities = [
      { name: "Private stop", time: "09:00", pin: {} },
      { name: "Next", time: "10:00", travel: { source: "estimate", minutes: 10 } },
    ];
    observeOutput(e, input, { type: "progress", stage: "repairing" });
    observeOutput(e, input, { type: "day", activities, checks: { conflicts: 1, adjusted: 1, savedMinutes: 30 } });
    observeOutput(e, input, { type: "day", activities: [activities[0], { ...activities[1], pin: {}, travel: { minutes: 20, source: "route" } }] });
    finishChecks(e, input);
    expect(e).toMatchObject({ stops: 4, pins: 3, days: 2, routed: 1, legs: 2, repairs: 1, adjusted: 1, savedMinutes: 30 });
    expect(e.evaluations).toEqual([
      { check: "coverage", pass: false }, { check: "order", pass: false },
      { check: "connections", pass: true }, { check: "completion", pass: false },
    ]);
    expect(JSON.stringify(e)).not.toContain("Private");
  });

  it("detects a missing journey for a real replacement and skips non-road connections", () => {
    for (const mode of ["drive", "train"]) {
      const e = event("chat");
      const input = { days: [{ stops: [{}, {}, { travel: { mode } }] }] };
      const change = { kind: "replace", day: 0, stop: 1, pin: {}, journeys: { inbound: { minutes: 7 } } };
      observeOutput(e, input, { type: "done", change });
      finishChecks(e, input);
      expect(e.proposal).toBe(true);
      expect(e.evaluations).toContainEqual({ check: "connections", pass: mode === "train" });
    }
  });

  it("checks actual limits, duplicate headings, and restricted booking edits", () => {
    const e = event("booking");
    e.modelCalls = 2;
    observeOutput(e, { days: [{ stops: [] }] }, { type: "done", change: { kind: "remove", day: 0, stop: 5 } });
    finishChecks(e, {});
    expect(e.evaluations.filter(g => !g.pass).map(g => g.check)).toEqual(["target", "booking", "budget"]);
    const b = event("brief");
    observeOutput(b, {}, { plan: { headings: ["Morning", "MORNING "], start: "2026-12-25", end: "2026-12-30" } });
    expect(b.evaluations).toEqual([{ check: "dates", pass: false }, { check: "outline", pass: false }]);
    const cancelled = { ...event("draft"), outcome: "cancelled" as const };
    finishChecks(cancelled, {});
    expect(cancelled.evaluations).toEqual([]);
  });
});

it("grades the whole stay range and pin even on an empty day", () => {
  const input = { days: ["2026-12-27", "2026-12-28", "2026-12-29"].map(date => ({ date, stops: [] })) };
  for (const ok of [false, true]) {
    const e = event("chat");
    observeOutput(e, input, { type: "done", change: { kind: "stay", day: 0, toDay: ok ? 2 : 3, name: "Hotel", pin: ok ? {} : undefined } });
    expect(e.evaluations).toEqual([{ check: "target", pass: ok }, { check: "grounding", pass: ok }]);
  }
});

describe("web evidence in Travelbot", () => {
  const search = { kind: "web", startMs: 0, durationMs: 10, ok: true } as const;
  const memory = { ...search, kind: "memory" } as const;
  const source = { title: "Private destination", url: "https://www.getty.edu/visit/" };

  it("counts verified source links without storing URLs or titles", () => {
    const e = event("chat");
    e.tools = 1;
    e.spans.push(search);
    observeOutput(e, {}, { type: "sources", sources: [source] });
    finishChecks(e, {});
    expect(e.webSources).toBe(1);
    expect(e.evaluations).toContainEqual({ check: "sources", pass: true });
    expect(JSON.stringify(e)).not.toMatch(/Private|getty|https:/);
  });

  it("keeps the citation check open on a partially cited multi-part answer", () => {
    const e = event("chat");
    e.spans.push(search);
    e.webOutcome = "uncited";
    observeOutput(e, {}, { type: "sources", sources: [source] });
    finishChecks(e, {});
    expect(e.webSources).toBe(1);
    expect(e.evaluations).toContainEqual({ check: "sources", pass: false });
  });

  it("flags missing, unsafe or unverified links even when the request succeeded", () => {
    for (const [span, sources] of [
      [search, undefined], [search, []], [search, [{ ...source, url: "javascript:alert(1)" }]],
      [{ ...search, ok: false }, [source]], [undefined, [source]],
    ] as const) {
      const e = event("chat");
      if (span) e.spans.push(span);
      if (sources) observeOutput(e, {}, { type: "sources", sources });
      finishChecks(e, {});
      expect(e.evaluations).toContainEqual({ check: "sources", pass: false });
    }
    const ordinary = event("chat");
    finishChecks(ordinary, {});
    expect(ordinary.evaluations).not.toContainEqual(expect.objectContaining({ check: "sources" }));
  });

  it("counts the search and Maps handoff toward the tool limits without grading a citation", () => {
    for (const [modelCalls, tools, pass] of [[4, 4, true], [4, 5, false], [5, 4, false]] as const) {
      const e = event("chat");
      e.modelCalls = modelCalls;
      e.tools = tools;
      e.spans.push(search);
      e.webOutcome = "continued";
      finishChecks(e, {});
      expect(e.webSources).toBe(0);
      expect(e.evaluations).toEqual([{ check: "budget", pass }]);
    }
  });

  it("counts native web within four agent rounds, in addition to three custom lookups", () => {
    for (const [spans, modelCalls, tools, pass] of [
      [[search], 1, 1, true], [[search], 4, 4, true], [[search, memory], 5, 4, true],
      [[search], 5, 3, false], [[search, memory], 6, 4, false], [[search], 4, 5, false],
      [[search, search], 4, 3, false], [[], 4, 4, false], [[], 5, 1, false],
    ] as const) {
      const e = event("chat");
      e.modelCalls = modelCalls;
      e.tools = tools;
      e.spans.push(...spans);
      finishChecks(e, {});
      expect(e.evaluations).toContainEqual({ check: "budget", pass });
    }
  });
});
