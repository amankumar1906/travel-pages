import { LIMITS, type Trip } from "@itinerary/schema";
import { describe, expect, it } from "vitest";
import { mergeTrip, sameTrip } from "./merge-trip";

function versions() {
  const base: Trip = {
    title: "Lisbon",
    cover: "coast",
    days: [
      { date: "2029-05-08", activities: [
        { name: "Coffee", time: "09:00", address: "Rua Nova", notes: "Try the tarts" },
        { name: "Museum", time: "10:00", travel: { mode: "walk", minutes: 12, source: "manual" } },
        { name: "Lunch", time: "13:00", travel: { mode: "drive", minutes: 20 } },
      ] },
      { date: "2029-05-09", cover: "garden", activities: [{ name: "Dinner", time: "19:00" }] },
      { date: "2029-05-10", activities: [] },
    ],
  };
  return { base, mine: structuredClone(base), latest: structuredClone(base) };
}

function moveLunch(trip: Trip, to: number) {
  const { name, time } = trip.days[0].activities.pop()!;
  trip.days[to].activities.push({ name, time });
}

describe("merging edits from two visitors", () => {
  const pin = { lat: 38.71, lon: -9.13, source: "manual" } as const;

  it("persists pin confirmation without losing travel to the same point", () => {
    const { base, mine, latest } = versions();
    base.days[0].activities[1].pin = mine.days[0].activities[1].pin = { ...pin, source: "auto" };
    latest.days[0].activities[1].pin = pin;
    mine.days[0].activities[1].notes = "Meet here";
    expect(sameTrip(base, latest)).toBe(false);
    const { trip, conflicts } = mergeTrip(base, mine, latest);
    expect(conflicts).toEqual([]);
    expect(trip.days[0].activities[1]).toEqual({ ...mine.days[0].activities[1], pin });
    expect(trip.days[0].activities[2].travel).toEqual(mine.days[0].activities[2].travel);
  });

  it("merges a pin and notes independently while clearing both travel legs to the old coordinates", () => {
    const { base, mine, latest } = versions();
    mine.days[0].activities[1].notes = "Book tickets";
    latest.days[0].activities[1].pin = pin;
    expect(sameTrip(base, latest)).toBe(false);
    const { trip, conflicts } = mergeTrip(base, mine, latest);
    expect(conflicts).toEqual([]);
    expect(trip.days[0].activities[1]).toMatchObject({ pin, notes: "Book tickets" });
    expect(trip.days[0].activities.map(s => s.travel)).toEqual([undefined, undefined, undefined]);
    expect(mergeTrip(base, latest, mine).trip).toEqual(trip);
  });

  it("keeps the full location on either side of a conflicting address and pin change", () => {
    const { base, mine, latest } = versions();
    mine.days[0].activities[0].pin = pin;
    latest.days[0].activities[0].address = "Other side of town";
    for (const [local, remote] of [[mine, latest], [latest, mine]]) {
      const { trip, conflicts } = mergeTrip(base, local, remote);
      expect(conflicts).toEqual(["Day 1 · Coffee · Location"]);
      expect(trip.days[0].activities[0]).toStrictEqual(local.days[0].activities[0]);
    }
  });

  it("detects two pins at the same address but accepts identical pins in different key order", () => {
    const { base, mine, latest } = versions();
    mine.days[0].activities[0].pin = pin;
    latest.days[0].activities[0].pin = { source: "manual", lon: pin.lon, lat: pin.lat };
    expect(sameTrip(mine, latest)).toBe(true);
    expect(mergeTrip(base, mine, latest).conflicts).toEqual([]);
    latest.days[0].activities[0].pin = { ...pin, lon: -9.12 };
    expect(mergeTrip(base, mine, latest).conflicts).toEqual(["Day 1 · Coffee · Location"]);
  });

  it("merges independent overnight plans with stop edits, even when the last activity moves", () => {
    const { base, mine, latest } = versions();
    mine.days[0].overnight = { kind: "stay", name: "Alfama House", arrival: "walk", departure: "drive" };
    latest.days[1].overnight = { kind: "transit", mode: "train" };
    expect(sameTrip(base, mine)).toBe(false);
    expect(sameTrip(base, latest)).toBe(false);
    moveLunch(latest, 1);
    const expected = structuredClone(latest);
    expected.days[0].overnight = mine.days[0].overnight;
    expect(mergeTrip(base, mine, latest)).toEqual({ trip: expected, conflicts: [] });
  });

  it("accepts identical overnight changes but asks before replacing another visitor's plan", () => {
    const { base, mine, latest } = versions();
    mine.days[0].overnight = { kind: "stay", name: "Inn", address: "Old Town", arrival: "walk" };
    latest.days[0].overnight = { arrival: "walk", address: "Old Town", name: "Inn", kind: "stay" };
    expect(sameTrip(mine, latest)).toBe(true);
    expect(mergeTrip(base, mine, latest)).toEqual({ trip: mine, conflicts: [] });
    latest.days[0].overnight.arrival = "drive";
    expect(mergeTrip(base, mine, latest)).toEqual({ trip: mine, conflicts: ["Day 1 · Overnight"] });
    base.days[0].overnight = mine.days[0].overnight;
    delete mine.days[0].overnight;
    latest.days[0].overnight = { kind: "transit", mode: "flight" };
    expect(mergeTrip(base, mine, latest)).toEqual({ trip: mine, conflicts: ["Day 1 · Overnight"] });
  });

  it("keeps a stay and its pin together when another visitor changes the hotel", () => {
    const { base, mine, latest } = versions();
    const stay = { kind: "stay", name: "Hotel" } as const;
    base.days[0].overnight = stay;
    mine.days[0].overnight = { ...stay, pin };
    latest.days[0].overnight = { ...stay, address: "A different branch" };
    expect(sameTrip(base, mine)).toBe(false);
    expect(mergeTrip(base, mine, latest)).toEqual({ trip: mine, conflicts: ["Day 1 · Overnight"] });
    expect(mergeTrip(base, latest, mine)).toEqual({ trip: latest, conflicts: ["Day 1 · Overnight"] });
  });

  it("merges independent title, cover, legacy day cover and day edits without mutating inputs", () => {
    const { base, mine, latest } = versions();
    mine.title = "A weekend in Lisbon";
    mine.days[0].activities[0].notes = "Meet at the cafe";
    mine.days[1].cover = "spring";
    delete latest.cover;
    latest.days[1].activities[0].name = "Sunset cruise";
    const snapshot = structuredClone({ base, mine, latest });
    const { trip, conflicts } = mergeTrip(base, mine, latest);
    expect(conflicts).toEqual([]);
    expect(trip).toEqual({
      title: mine.title,
      days: [mine.days[0], { ...latest.days[1], cover: "spring" }, base.days[2]],
    });
    expect({ base, mine, latest }).toEqual(snapshot);
  });

  it("merges a deleted note and a new time on the same card", () => {
    const { base, mine, latest } = versions();
    delete mine.days[0].activities[0].notes;
    latest.days[0].activities[0].time = "08:45";
    const { trip, conflicts } = mergeTrip(base, mine, latest);
    expect(conflicts).toEqual([]);
    expect(trip.days[0].activities[0]).toEqual({ name: "Coffee", time: "08:45", address: "Rua Nova" });
  });

  it("keeps only disputed values local and preserves the collaborator's other fields", () => {
    const { base, mine, latest } = versions();
    mine.title = "Morning in Lisbon";
    latest.title = "Lisbon by night";
    mine.days[0].activities[0].time = "08:45";
    latest.days[0].activities[0].time = "09:15";
    latest.days[0].activities[0].notes = "Meet outside";
    latest.cover = "river";
    latest.days[1].activities.push({ name: "Dessert" });
    const { trip, conflicts } = mergeTrip(base, mine, latest);
    expect(conflicts).toEqual(["Trip title", "Day 1 · Coffee · Time"]);
    expect(trip.title).toBe(mine.title);
    expect(trip.cover).toBe(latest.cover);
    expect(trip.days[0].activities[0]).toEqual({ ...latest.days[0].activities[0], time: "08:45" });
    expect(trip.days[1]).toEqual(latest.days[1]);
  });

  it("accepts the same changes twice regardless of object key order", () => {
    const { base, mine, latest } = versions();
    mine.title = latest.title = "Belém";
    mine.days[0].activities[1].travel = { mode: "bike", minutes: 5 };
    latest.days[0].activities[1].travel = { minutes: 5, mode: "bike" };
    expect(mergeTrip(base, mine, latest)).toEqual({ trip: mine, conflicts: [] });
  });

  it("treats a single journey as a unit so a driving duration cannot become a walking duration", () => {
    const { base, mine, latest } = versions();
    mine.days[0].activities[1].travel = { mode: "walk", minutes: 14 };
    latest.days[0].activities[1].travel = { mode: "drive", minutes: 4 };
    expect(mergeTrip(base, mine, latest)).toEqual({ trip: mine, conflicts: ["Day 1 · Museum · Travel"] });
  });

  it("clears both legs adjacent to a changed address, including an estimate for the old place", () => {
    const { base, mine, latest } = versions();
    mine.days[0].activities[1].address = "New wing";
    latest.days[0].activities[2].travel = { mode: "walk", minutes: 9, source: "estimate" };
    const { trip, conflicts } = mergeTrip(base, mine, latest);
    expect(conflicts).toEqual([]);
    expect(trip.days[0].activities.map(s => s.travel)).toEqual([undefined, undefined, undefined]);
  });

  it("merges disjoint insertions at a shared position without keeping travel for the wrong pair", () => {
    const { base, mine, latest } = versions();
    mine.days[0].activities.splice(1, 0, { name: "Park", time: "09:40", travel: { mode: "walk", minutes: 8 } });
    latest.days[0].activities.splice(1, 0, { name: "Kiosk", time: "09:15", travel: { mode: "walk", minutes: 3 } });
    const { trip, conflicts } = mergeTrip(base, mine, latest);
    expect(conflicts).toEqual([]);
    expect(trip.days[0].activities.map(s => [s.name, s.travel?.minutes])).toEqual([
      ["Coffee", undefined], ["Kiosk", 3], ["Park", undefined], ["Museum", undefined], ["Lunch", 20],
    ]);
  });

  it("coalesces identical additions but flags differing additions with the same name", () => {
    const { base, mine, latest } = versions();
    mine.days[2].activities.push({ name: "Airport" });
    latest.days[2].activities.push({ name: "Airport" });
    expect(mergeTrip(base, mine, latest)).toEqual({ trip: mine, conflicts: [] });
    latest.days[2].activities[0].time = "18:00";
    expect(mergeTrip(base, mine, latest)).toEqual({ trip: mine, conflicts: ["Day 3 · Stops"] });
  });

  it("requires a decision instead of producing a day over the size limit", () => {
    const { base, mine, latest } = versions();
    mine.days[2].activities = Array.from({ length: LIMITS.activitiesPerDay }, (_, i) => ({ name: String(i) }));
    latest.days[2].activities.push({ name: "Airport" });
    expect(mergeTrip(base, mine, latest)).toEqual({ trip: mine, conflicts: ["Day 3 · Stops"] });
  });

  it("does not silently match repeated names by position", () => {
    const { base, mine, latest } = versions();
    for (const trip of [base, mine, latest]) trip.days[1].activities.push({ name: "Dinner" });
    latest.days[1].activities.reverse();
    mine.days[1].activities[0].notes = "Booked";
    expect(mergeTrip(base, mine, latest)).toEqual({ trip: mine, conflicts: ["Day 2 · Stops"] });
  });

  it("asks before applying a remote rename to a locally edited stop", () => {
    const { base, mine, latest } = versions();
    mine.days[0].activities[0].time = "08:00";
    latest.days[0].activities[0].name = "Breakfast";
    latest.days[0].activities[1].notes = "Ticketed";
    const { trip, conflicts } = mergeTrip(base, mine, latest);
    expect(conflicts).toEqual(["Day 1 · Stops"]);
    expect(trip.days[0].activities[0]).toEqual(mine.days[0].activities[0]);
    expect(trip.days[0].activities[1].notes).toBe("Ticketed");
  });

  it("can move a card while someone edits another card on the same day", () => {
    const { base, mine, latest } = versions();
    moveLunch(latest, 1);
    mine.days[0].activities[0].notes = "Booked";
    const { trip, conflicts } = mergeTrip(base, mine, latest);
    expect(conflicts).toEqual([]);
    expect(trip.days[0].activities).toEqual(mine.days[0].activities.slice(0, 2));
    expect(trip.days[1]).toEqual(latest.days[1]);
  });

  it("never duplicates a stop when two people move it to different destinations", () => {
    const { base, mine, latest } = versions();
    moveLunch(mine, 1);
    moveLunch(latest, 2);
    latest.days[1].activities[0].notes = "Confirmed";
    const { trip, conflicts } = mergeTrip(base, mine, latest);
    expect(conflicts.join(", ")).toContain("Moved stops");
    expect(trip.days.map(d => d.activities.map(s => s.name))).toEqual([["Coffee", "Museum"], ["Dinner", "Lunch"], []]);
    expect(trip.days[1].activities[0].notes).toBe("Confirmed");
  });

  it("keeps both ends of a remote move together when a local edit conflicts at its source", () => {
    const { base, mine, latest } = versions();
    moveLunch(latest, 1);
    mine.days[0].activities[2].time = "12:45";
    const { trip, conflicts } = mergeTrip(base, mine, latest);
    expect(conflicts.length).toBeGreaterThan(0);
    expect(trip).toEqual(mine);
  });

  it("preserves a remote addition on an unrelated day when a move conflicts", () => {
    const { base, mine, latest } = versions();
    moveLunch(latest, 1);
    latest.days[2].activities.push({ name: "Airport" });
    mine.days[0].activities[2].notes = "Reserved";
    const { trip, conflicts } = mergeTrip(base, mine, latest);
    expect(conflicts).toEqual(["Day 1 & Day 2 · Moved stops"]);
    expect(trip.days).toEqual([mine.days[0], mine.days[1], latest.days[2]]);
  });

  it("recognizes that a removed stop could have been moved and renamed", () => {
    const { base, mine, latest } = versions();
    moveLunch(latest, 1);
    latest.days[1].activities[1].name = "Brunch";
    mine.days[0].activities[2].notes = "Reserved";
    const { trip, conflicts } = mergeTrip(base, mine, latest);
    expect(conflicts).toEqual(["Day 1 & Day 2 · Moved stops"]);
    expect(trip).toEqual(mine);
  });

  it("does not match days by index after the date range changes", () => {
    const { base, mine, latest } = versions();
    latest.days.shift();
    mine.days[0].activities[0].time = "08:00";
    expect(mergeTrip(base, mine, latest)).toEqual({ trip: mine, conflicts: ["Trip dates and days"] });
  });
});
