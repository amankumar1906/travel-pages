import { describe, expect, it } from "vitest";
import { fromTrip, toTrip } from "@itinerary/shared/editor";
import { previewMove, timingChecks, type Suggestion } from "./planner";

const activities = [
  { name: "Train", time: "08:00" },
  { name: "Cafe", time: "09:00" },
  { name: "Museum", time: "13:00" },
];
const move: Suggestion = {
  kind: "move", day: 0, stop: 2, to: 1, title: "Visit earlier", reason: "The museum is by the station.", name: "", address: "",
};
const date = "2027-01-02";
const doc = fromTrip({ title: "Trip", days: [{ date, activities }] });

describe("review", () => {
  it("leaves the user in control of a small move and shows the exact time slots", () => {
    const after = previewMove(doc, move)!;
    expect(toTrip(after).days[0].activities).toEqual([
      activities[0], { name: "Museum", time: "09:00" }, { name: "Cafe", time: "13:00" },
    ]);
    expect(toTrip(doc).days[0].activities).toEqual(activities);
    expect(previewMove(doc, { ...move, to: 3 })).toBeNull();
    expect(previewMove(doc, { ...move, day: -1 })).toBeNull();
  });

  it("sums travel times over untimed stops, with no invented duration for visits", () => {
    const plan = fromTrip({ title: "Trip", days: [{ date, activities: [
      activities[0], { name: "Hotel", travel: { mode: "drive", minutes: 35 } },
      { ...activities[1], travel: { mode: "walk", minutes: 26 } },
    ] }] });
    expect(timingChecks(plan)[0].reason).toContain("61 minutes");
    expect(timingChecks(doc)).toEqual([]);
  });
});
