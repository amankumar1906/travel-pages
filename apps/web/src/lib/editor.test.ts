import { describe, expect, it } from "vitest";
import { type Doc, findStop, fromTrip, insertIndex, reduce, toTrip } from "./editor";
import { parseTrip, type Trip } from "@itinerary/schema";

const TRIP: Trip = {
  title: "Lisbon",
  days: [
    {
      date: "2027-05-15",
      activities: [
        { name: "Coffee", time: "09:00" },
        { name: "Lunch", time: "13:00", address: "Market Hall", notes: "Meet outside" },
        { name: "Wander" },
      ],
    },
    { date: "2027-05-16", activities: [] },
  ],
};

const names = (doc: Doc, day: number) => doc.days[day].stops.map((stop) => stop.name);
const keyOf = (doc: Doc, name: string) =>
  doc.days.flatMap((day) => day.stops).find((stop) => stop.name === name)!.key;
const fields = (name: string, time = "") => ({ name, time, address: "", notes: "" });

describe("fromTrip and toTrip", () => {
  it("round-trips a trip without leaking editor keys", () => {
    const doc = fromTrip(TRIP);
    expect(toTrip(doc)).toEqual(TRIP);
    expect(JSON.stringify(toTrip(doc))).not.toContain("key");
  });

  it("gives every stop its own key", () => {
    const keys = fromTrip(TRIP).days.flatMap((day) => day.stops.map((stop) => stop.key));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("trims text and leaves blank optionals out of the saved trip", () => {
    let doc = fromTrip(TRIP);
    doc = reduce(doc, { type: "update", key: keyOf(doc, "Wander"), patch: { name: "Wander  ", address: "  ", notes: " Bring water " } });
    const saved = toTrip(doc).days[0].activities[2];
    expect(saved).toEqual({ name: "Wander", notes: "Bring water" });
    expect(parseTrip(toTrip(doc)).ok).toBe(true);
  });
});

describe("day covers", () => {
  it("changes a single cover without touching stops, then resets it to the default", () => {
    const original = fromTrip(TRIP);
    const updated = reduce(original, { type: "cover", day: 0, cover: "coast" });
    expect(updated.days[0].stops).toBe(original.days[0].stops);
    expect(updated.days[1]).toBe(original.days[1]);
    expect(toTrip(updated).days[0].cover).toBe("coast");
    const reset = reduce(updated, { type: "cover", day: 0 });
    expect(reset.days[0]).not.toHaveProperty("cover");
    expect(toTrip(reset)).toStrictEqual(TRIP);
  });

  it("keeps imported covers on their days when stops change position or day", () => {
    const photo = "data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAUAmJaQAA3AA/vfwgAA=";
    let doc = fromTrip({
      ...TRIP,
      days: [{ ...TRIP.days[0], cover: photo }, { ...TRIP.days[1], cover: "river" }],
    });
    doc = reduce(doc, { type: "move", key: keyOf(doc, "Wander"), by: -1 });
    doc = reduce(doc, { type: "moveToDay", key: keyOf(doc, "Lunch"), day: 1 });
    const saved = toTrip(doc);
    expect(saved.days.map((day) => day.cover)).toEqual([photo, "river"]);
    expect(parseTrip(saved)).toEqual({ ok: true, trip: saved });
  });

  it("ignores an invalid day or cover and redundant selections", () => {
    const doc = fromTrip(TRIP);
    expect(reduce(doc, { type: "cover", day: -1, cover: "plain" })).toBe(doc);
    expect(reduce(doc, { type: "cover", day: 0, cover: "https://example.org/a.jpg" })).toBe(doc);
    expect(reduce(doc, { type: "cover", day: 0 })).toBe(doc);
  });
});

describe("editing stops", () => {
  it("changes a time and leaves the order alone", () => {
    let doc = fromTrip(TRIP);
    doc = reduce(doc, { type: "update", key: keyOf(doc, "Lunch"), patch: { time: "13:30" } });
    expect(toTrip(doc).days[0].activities[1]).toEqual({
      name: "Lunch",
      time: "13:30",
      address: "Market Hall",
      notes: "Meet outside",
    });
    expect(names(doc, 0)).toEqual(["Coffee", "Lunch", "Wander"]);
  });

  it("clears an optional field with an empty value", () => {
    let doc = fromTrip(TRIP);
    doc = reduce(doc, { type: "update", key: keyOf(doc, "Lunch"), patch: { time: "", address: "" } });
    expect(toTrip(doc).days[0].activities[1]).toEqual({ name: "Lunch", notes: "Meet outside" });
  });

  it("never lets a stop lose its name", () => {
    let doc = fromTrip(TRIP);
    doc = reduce(doc, { type: "update", key: keyOf(doc, "Lunch"), patch: { name: "   " } });
    expect(names(doc, 0)).toEqual(["Coffee", "Lunch", "Wander"]);
  });

  it("ignores a blank title", () => {
    const doc = fromTrip(TRIP);
    expect(reduce(doc, { type: "title", title: " " })).toBe(doc);
    expect(reduce(doc, { type: "title", title: "Porto" }).title).toBe("Porto");
  });
});

describe("adding stops", () => {
  it("puts a timed stop before the first later one", () => {
    let doc = fromTrip(TRIP);
    doc = reduce(doc, { type: "add", day: 0, key: "new-1", fields: fields("Museum", "11:00") });
    expect(names(doc, 0)).toEqual(["Coffee", "Museum", "Lunch", "Wander"]);
  });

  it("puts an untimed stop, or the latest one, last", () => {
    let doc = fromTrip(TRIP);
    doc = reduce(doc, { type: "add", day: 0, key: "new-1", fields: fields("Sunset") });
    doc = reduce(doc, { type: "add", day: 0, key: "new-2", fields: fields("Dinner", "20:00") });
    expect(names(doc, 0)).toEqual(["Coffee", "Lunch", "Wander", "Sunset", "Dinner"]);
  });

  it("adds to an empty day and refuses a nameless stop", () => {
    let doc = fromTrip(TRIP);
    doc = reduce(doc, { type: "add", day: 1, key: "new-1", fields: fields("Tram 28") });
    expect(names(doc, 1)).toEqual(["Tram 28"]);
    expect(reduce(doc, { type: "add", day: 1, key: "new-2", fields: fields("  ") })).toBe(doc);
  });

  it("finds the slot by time", () => {
    const stops = fromTrip(TRIP).days[0].stops;
    expect(insertIndex(stops, "08:00")).toBe(0);
    expect(insertIndex(stops, "13:00")).toBe(3);
    expect(insertIndex(stops, "")).toBe(3);
  });
});

describe("moving stops", () => {
  it("moves up and down within a day, timed or not", () => {
    let doc = fromTrip(TRIP);
    doc = reduce(doc, { type: "move", key: keyOf(doc, "Wander"), by: -1 });
    expect(names(doc, 0)).toEqual(["Coffee", "Wander", "Lunch"]);
    doc = reduce(doc, { type: "move", key: keyOf(doc, "Coffee"), by: 1 });
    expect(names(doc, 0)).toEqual(["Wander", "Coffee", "Lunch"]);
  });

  it("stops at the ends of the day", () => {
    const doc = fromTrip(TRIP);
    expect(reduce(doc, { type: "move", key: keyOf(doc, "Coffee"), by: -1 })).toBe(doc);
    expect(reduce(doc, { type: "move", key: keyOf(doc, "Wander"), by: 1 })).toBe(doc);
  });

  it("moves a stop to the end of another day and keeps its key", () => {
    let doc = fromTrip(TRIP);
    const key = keyOf(doc, "Wander");
    doc = reduce(doc, { type: "moveToDay", key, day: 1 });
    expect(names(doc, 0)).toEqual(["Coffee", "Lunch"]);
    expect(names(doc, 1)).toEqual(["Wander"]);
    expect(findStop(doc, key)).toMatchObject({ day: 1, index: 0 });
  });
});

describe("deleting stops", () => {
  it("removes a stop and can put it back where it was", () => {
    const before = fromTrip(TRIP);
    const found = findStop(before, keyOf(before, "Lunch"))!;
    let doc = reduce(before, { type: "delete", key: found.stop.key });
    expect(names(doc, 0)).toEqual(["Coffee", "Wander"]);
    doc = reduce(doc, { type: "restore", day: found.day, index: found.index, stop: found.stop });
    expect(toTrip(doc)).toEqual(TRIP);
  });

  it("does not restore the same stop twice", () => {
    const doc = fromTrip(TRIP);
    const found = findStop(doc, keyOf(doc, "Lunch"))!;
    expect(reduce(doc, { type: "restore", day: 0, index: 0, stop: found.stop })).toBe(doc);
  });
});
