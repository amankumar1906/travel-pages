import { describe, expect, it } from "vitest";
import type { Suggestion } from "@itinerary/schema";
import { planRequest, selectSuggestions } from "./plan-service.ts";

const activities = [
  { name: "Train", time: "08:00" },
  { name: "Cafe", time: "09:00" },
  { name: "Museum", time: "13:00" },
];
const move: Suggestion = {
  kind: "move", day: 0, stop: 2, to: 1, title: "Visit earlier", reason: "The museum is by the station.", name: "", address: "",
};
const date = "2027-01-02";

describe("review", () => {
  it("does not pass unrequested fields through the planner endpoint", () => {
    const input = { task: "review", days: [{ date, stops: activities }] };
    expect(planRequest.safeParse(input).success).toBe(true);
    expect(planRequest.safeParse({ ...input, notes: "private" }).success).toBe(false);
    expect(planRequest.safeParse({ ...input, days: [{ date, stops: [{ name: "A", notes: "secret" }] }] }).success).toBe(false);
    expect(planRequest.safeParse({ ...input, days: [{ date, stops: Array(101).fill({ name: "A" }) }] }).success).toBe(false);
    expect(planRequest.safeParse({ task: "estimate", from: { name: "" }, to: { name: "Cafe" }, mode: "drive" }).success).toBe(false);
  });

  it("allows exactly 100 stops over 31 days and rejects either extra stop or day", () => {
    const days = [{ date, stops: Array(100).fill({ name: "A" }) }, ...Array(30).fill({ date, stops: [] })];
    for (const tool of [{ task: "review" }, { task: "chat", message: "Summarize", history: [] }]) {
      expect(planRequest.safeParse({ ...tool, days }).success).toBe(true);
      expect(planRequest.safeParse({ ...tool, days: [...days, { date, stops: [] }] }).success).toBe(false);
      expect(planRequest.safeParse({ ...tool, days: [days[0], { date, stops: [{ name: "Extra" }] }] }).success).toBe(false);
    }
  });

  it("rejects model references outside the trip, excess moves and unnamed places", () => {
    const picked = selectSuggestions([{ date, stops: activities }], [
      { ...move, stop: 3 }, { ...move, day: 1 }, { ...move, to: -1 },
      { ...move, kind: "place" }, move, { ...move, to: 0 },
    ]);
    expect(picked).toEqual([move]);
  });
});
