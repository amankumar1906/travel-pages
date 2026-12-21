import { describe, expect, it } from "vitest";
import { type Doc, type StopFields, findStop, fromTrip, insertIndex, reduce, toTrip } from "./editor.ts";
import { buildTrip, LIMITS, parseTrip, type Trip } from "@itinerary/schema";
import { kyoto } from "./kyoto.ts";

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

describe("nights on the board", () => {
  it("keeps a pinned stay over several nights without overwriting another branch", () => {
    const doc = fromTrip(buildTrip("Portugal", "2027-05-15", "2027-05-18"));
    const overnight = { kind: "stay", name: "Inn", pin: { lat: 38.71, lon: -9.14, source: "manual" } } as const;
    const next = reduce(doc, { type: "overnight", day: 0, through: 2, overnight });
    expect(toTrip(next).days.map(day => day.overnight)).toEqual([overnight, overnight, overnight, undefined]);
    const other = { ...overnight, pin: { ...overnight.pin, lat: 38.73 } };
    const changed = reduce(next, { type: "overnight", day: 1, overnight: other });
    expect(changed.days[1].overnight).toEqual(other);
    expect(reduce(changed, { type: "overnight", day: 0, through: 2 })).toBe(changed);
  });

  it("can extend or replace an existing run but never overwrites a different plan by applying a range", () => {
    const trip = buildTrip("Portugal", "2027-05-15", "2027-05-19");
    trip.days[0].overnight = { kind: "stay", name: "Old Inn", departure: "walk" };
    trip.days[1].overnight = { kind: "stay", departure: "walk", name: "Old Inn" };
    trip.days[3].overnight = { kind: "transit", mode: "flight" };
    const doc = fromTrip(trip);
    const overnight = { kind: "stay", name: "New Inn" } as const;
    expect(reduce(doc, { type: "overnight", day: 0, through: 3, overnight })).toBe(doc);
    const next = reduce(doc, { type: "overnight", day: 0, through: 2, overnight });
    expect(next.days.map(d => d.overnight)).toEqual([
      overnight, overnight, overnight, { kind: "transit", mode: "flight" }, undefined,
    ]);
    expect(reduce(next, { type: "overnight", day: 0, through: 2, overnight })).toBe(next);
  });

  it("ignores invalid plans and invalid ranges, including the last day", () => {
    const doc = fromTrip(TRIP);
    const overnight = { kind: "stay", name: "Inn" } as const;
    for (const [day, through] of [[-1, 0], [0, -1], [0, .5], [0, 1], [1, 1]]) {
      expect(reduce(doc, { type: "overnight", day, through, overnight })).toBe(doc);
    }
    expect(reduce(doc, { type: "overnight", day: 0, overnight: { kind: "stay", name: " " } })).toBe(doc);
    expect(reduce(doc, { type: "overnight", day: 0 })).toBe(doc);
  });

  it("saves several nights, edits one into a train, and removes one without touching stops or other nights", () => {
    const trip = buildTrip("Portugal", "2027-05-15", "2027-05-18");
    trip.days[0].activities.push({ name: "Dinner", time: "19:00" });
    const stay = { kind: "stay", name: "Inn", address: "Lisbon", arrival: "drive" } as const;
    const doc = fromTrip(trip);
    let next = reduce(doc, { type: "overnight", day: 0, through: 2, overnight: stay });
    expect(next.days.map(d => d.overnight)).toEqual([stay, stay, stay, undefined]);
    next = reduce(next, { type: "overnight", day: 1, overnight: { kind: "transit", mode: "train" } });
    next = reduce(next, { type: "overnight", day: 2 });
    next = reduce(next, { type: "update", key: next.days[0].stops[0].key, patch: { time: "20:00" } });
    const saved = toTrip(next);
    expect(saved.days[0].activities).toEqual([{ name: "Dinner", time: "20:00" }]);
    expect(saved.days.map(d => d.overnight)).toEqual([stay, { kind: "transit", mode: "train" }, undefined, undefined]);
    expect(saved.days[2]).not.toHaveProperty("overnight");
    expect(parseTrip(saved)).toEqual({ ok: true, trip: saved });
    expect(toTrip(fromTrip(saved))).toEqual(saved);
    expect(toTrip(doc)).toEqual(trip);
  });
});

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

describe("trip covers", () => {
  it("sets a trip cover without touching days, then resets it to the default", () => {
    const original = fromTrip(TRIP);
    const updated = reduce(original, { type: "cover", cover: "coast" });
    expect(updated.days).toBe(original.days);
    expect(toTrip(updated)).toStrictEqual({ ...TRIP, cover: "coast" });
    const reset = reduce(updated, { type: "cover" });
    expect(reset).not.toHaveProperty("cover");
    expect(toTrip(reset)).toStrictEqual(TRIP);
  });

  it("preserves legacy day photos through stop moves and changes to the trip cover", () => {
    const photo = "data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAUAmJaQAA3AA/vfwgAA=";
    let doc = fromTrip({
      ...TRIP,
      cover: photo,
      days: [{ ...TRIP.days[0], cover: "street" }, { ...TRIP.days[1], cover: "river" }],
    });
    doc = reduce(doc, { type: "drop", key: keyOf(doc, "Wander"), day: 0, index: 1 });
    doc = reduce(doc, { type: "drop", key: keyOf(doc, "Lunch"), day: 1, index: 0 });
    expect(toTrip(doc).cover).toBe(photo);
    for (const cover of ["grove", undefined]) {
      doc = reduce(doc, { type: "cover", cover });
      const saved = toTrip(doc);
      expect(saved.cover).toBe(cover);
      expect(saved.days.map((day) => day.cover)).toEqual(["street", "river"]);
      expect(parseTrip(saved)).toEqual({ ok: true, trip: saved });
    }
  });

  it("ignores an invalid cover or a redundant selection", () => {
    const doc = fromTrip({ ...TRIP, cover: "island" });
    expect(reduce(doc, { type: "cover", cover: "https://example.org/a.jpg" })).toBe(doc);
    expect(reduce(doc, { type: "cover", cover: "island" })).toBe(doc);
  });
});

describe("editing stops", () => {
  const pin = { lat: 38.71, lon: -9.13, source: "manual" } as const;

  it("keeps a dropped pin through renaming, moving, saving and reloading a stop with no address", () => {
    const key = "meet";
    let doc = reduce(fromTrip(TRIP), { type: "add", key, day: 0, fields: { ...fields("Meet"), pin } });
    doc = reduce(doc, { type: "update", key, patch: { name: "Meeting point", notes: "Outside", time: "09:00" } });
    doc = reduce(doc, { type: "drop", key, day: 1, index: 0 });
    const saved = toTrip(doc);
    expect(saved.days[1].activities).toStrictEqual([{ name: "Meeting point", notes: "Outside", time: "09:00", pin }]);
    expect(toTrip(fromTrip(saved))).toStrictEqual(saved);
  });

  it("invalidates a pin on address edits or explicit removal while accepting a new pin with a new address", () => {
    const initial = fromTrip(TRIP);
    const key = keyOf(initial, "Lunch");
    const doc = reduce(initial, { type: "update", key, patch: { pin } });
    const edited = (patch: Partial<StopFields>) =>
      toTrip(reduce(doc, { type: "update", key, patch })).days[0].activities[1];
    for (const patch of [{ pin: null }, { address: "" }, { address: "New Street" }]) {
      expect(edited(patch)).not.toHaveProperty("pin");
    }
    expect(edited({ address: " Market Hall " }).pin).toEqual(pin);
    expect(edited({ address: "New Street", pin }).pin).toEqual(pin);
    const replacement = { ...pin, lon: -9.14 };
    expect(edited({ address: "New Street", pin: replacement })).toMatchObject({ address: "New Street", pin: replacement });
    expect(findStop(doc, key)?.stop.pin).toEqual(pin);
  });

  it("retires an automatic match when the name used for the lookup changes", () => {
    const initial = fromTrip(TRIP);
    const key = keyOf(initial, "Lunch");
    const doc = reduce(initial, { type: "update", key, patch: { pin: { ...pin, source: "auto" } } });
    const renamed = reduce(doc, { type: "update", key, patch: { name: "Museum" } });
    expect(findStop(renamed, key)?.stop).not.toHaveProperty("pin");
  });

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

describe("travel between stops", () => {
  const trip: Trip = {
    title: "Two days",
    days: [
      {
        date: "2027-05-15",
        activities: [
          { name: "A", time: "08:00" },
          { name: "B", time: "09:00", travel: { mode: "bike", minutes: 10, source: "route" } },
          { name: "C", time: "10:00", travel: { mode: "drive", minutes: 20, source: "manual" } },
          { name: "D", travel: { mode: "walk", minutes: 30, km: 2, source: "estimate" } },
          { name: "E", travel: { mode: "train", minutes: 40 } },
        ],
      },
      {
        date: "2027-05-16",
        activities: [
          { name: "F" },
          { name: "G", travel: { mode: "transit", minutes: 50 } },
          { name: "H", travel: { mode: "flight", minutes: 60 } },
        ],
      },
    ],
  };
  const minutes = (doc: Doc, day = 0) => doc.days[day].stops.map((stop) => stop.travel?.minutes);

  it("round-trips all travel metadata and marks the Kyoto sample as estimates", () => {
    expect(toTrip(fromTrip(trip))).toStrictEqual(trip);
    expect(parseTrip(kyoto)).toEqual({ ok: true, trip: kyoto });
    for (const day of kyoto.days) {
      expect(day.activities[0]).not.toHaveProperty("travel");
      for (const stop of day.activities.slice(1)) expect(stop.travel?.source).toBe("estimate");
    }
  });

  it("sets and removes an inbound leg and ignores invalid legs and first stops", () => {
    const doc = fromTrip(TRIP);
    const key = keyOf(doc, "Lunch");
    const travel = { mode: "ferry", minutes: 20, source: "manual" } as const;
    expect(reduce(doc, { type: "travel", key: keyOf(doc, "Coffee"), travel })).toBe(doc);
    expect(reduce(doc, { type: "travel", key, travel: { mode: "walk", minutes: -1 } })).toBe(doc);
    const updated = reduce(doc, { type: "travel", key, travel });
    expect(toTrip(updated).days[0].activities[1].travel).toEqual(travel);
    expect(toTrip(reduce(updated, { type: "travel", key }))).toStrictEqual(TRIP);
  });

  it("drops just the incoming and outgoing legs of a renamed or relocated stop", () => {
    const doc = fromTrip(trip);
    const key = keyOf(doc, "C");
    for (const patch of [{ name: "New place" }, { address: "New street" }]) {
      const updated = reduce(doc, { type: "update", key, patch });
      expect(minutes(updated)).toEqual([undefined, 10, undefined, undefined, 40]);
    }
    const patch = { name: " C ", address: " ", notes: "Meet here", time: "10:30" };
    expect(minutes(reduce(doc, { type: "update", key, patch }))).toEqual(minutes(doc));
    expect(toTrip(doc)).toStrictEqual(trip);
  });

  it("invalidates only trips to and from a moved pin, even with identical address text", () => {
    const pinned = structuredClone(trip);
    const pin = { lat: 38.71, lon: -9.13, source: "search" } as const;
    pinned.days[0].activities[2].pin = pin;
    const doc = fromTrip(pinned);
    const key = keyOf(doc, "C");
    const unchanged = reduce(doc, { type: "update", key, patch: { pin: { ...pin }, notes: "Meet here" } });
    expect(minutes(unchanged)).toEqual(minutes(doc));
    const confirmed = reduce(doc, { type: "update", key, patch: { pin: { ...pin, source: "manual" } } });
    expect(minutes(confirmed)).toEqual(minutes(doc));
    const moved = reduce(doc, { type: "update", key, patch: { pin: { ...pin, lat: 38.72 } } });
    expect(minutes(moved)).toEqual([undefined, 10, undefined, undefined, 40]);
    expect(toTrip(doc)).toStrictEqual(pinned);
  });

  it("clears only the affected connections when adding or removing a stop", () => {
    const doc = fromTrip(trip);
    const added = reduce(doc, { type: "add", day: 0, key: "new", fields: fields("Park", "09:30") });
    expect(minutes(added)).toEqual([undefined, 10, undefined, undefined, 30, 40]);
    const removed = reduce(doc, { type: "delete", key: keyOf(doc, "C") });
    expect(minutes(removed)).toEqual([undefined, 10, undefined, 40]);
    expect(minutes(reduce(doc, { type: "delete", key: keyOf(doc, "A") }))).toEqual([undefined, 20, 30, 40]);
  });

  it("keeps unchanged pairs when moving stops within a day and between days", () => {
    const doc = fromTrip(trip);
    const key = keyOf(doc, "C");
    const same = reduce(doc, { type: "drop", key, day: 0, index: 0 });
    expect(names(same, 0)).toEqual(["C", "A", "B", "D", "E"]);
    expect(minutes(same)).toEqual([undefined, undefined, 10, undefined, 40]);
    expect(same.days[0].stops[0]).not.toHaveProperty("travel");
    const across = reduce(doc, { type: "drop", key, day: 1, index: 1 });
    expect(minutes(across)).toEqual([undefined, 10, undefined, 40]);
    expect(minutes(across, 1)).toEqual([undefined, undefined, undefined, 60]);
    expect(toTrip(doc)).toStrictEqual(trip);
  });
});

describe("dropping stops", () => {
  it("uses the final index in either direction within a day, regardless of time", () => {
    const original = fromTrip(TRIP);
    const key = keyOf(original, "Coffee");
    let doc = reduce(original, { type: "drop", key, day: 0, index: 2 });
    expect(names(doc, 0)).toEqual(["Lunch", "Wander", "Coffee"]);
    expect(names(original, 0)).toEqual(["Coffee", "Lunch", "Wander"]);
    expect(doc.days[1]).toBe(original.days[1]);
    doc = reduce(doc, { type: "drop", key, day: 0, index: 1 });
    expect(names(doc, 0)).toEqual(["Lunch", "Coffee", "Wander"]);
    doc = reduce(doc, { type: "drop", key, day: 0, index: 0 });
    expect(toTrip(doc)).toStrictEqual(TRIP);
  });

  it("drops into an empty day, at the end and between stops without losing metadata", () => {
    const original = fromTrip({
      ...TRIP,
      cover: "coast",
      days: [{ ...TRIP.days[0], cover: "street" }, { ...TRIP.days[1], cover: "garden" }],
    });
    const [coffee, lunch, wander] = original.days[0].stops;
    let doc = reduce(original, { type: "drop", key: coffee.key, day: 1, index: 0 });
    doc = reduce(doc, { type: "drop", key: wander.key, day: 1, index: 1 });
    doc = reduce(doc, { type: "drop", key: lunch.key, day: 1, index: 1 });
    expect(doc.days[0].stops).toEqual([]);
    expect(doc.days[1].stops).toEqual([coffee, lunch, wander]);
    expect(doc.days[1].stops[1]).toBe(lunch);
    expect(names(original, 1)).toEqual([]);
    const saved = toTrip(doc);
    expect(saved.cover).toBe("coast");
    expect(saved.days.map((day) => day.cover)).toEqual(["street", "garden"]);
    expect(saved.days[1].activities).toEqual(TRIP.days[0].activities);
  });

  it("ignores missing stops, unchanged positions and invalid insertion points", () => {
    const doc = fromTrip(TRIP);
    const key = keyOf(doc, "Lunch");
    for (const [day, index] of [
      [0, 1], [0, 3], [0, -1], [0, 1.5], [0, NaN], [1, 1], [-1, 0], [2, 0], [0.5, 1],
    ]) {
      expect(reduce(doc, { type: "drop", key, day, index })).toBe(doc);
    }
    expect(reduce(doc, { type: "drop", key: "missing", day: 0, index: 0 })).toBe(doc);
  });

  it("allows reordering a full day and refuses to overfill it from another day", () => {
    const activities = Array.from({ length: LIMITS.activitiesPerDay }, (_, i) => ({ name: String(i) }));
    const doc = fromTrip({ ...TRIP, days: [TRIP.days[0], { ...TRIP.days[1], activities }] });
    expect(reduce(doc, { type: "drop", key: keyOf(doc, "Coffee"), day: 1, index: 0 })).toBe(doc);
    const moved = reduce(doc, { type: "drop", key: keyOf(doc, "1"), day: 1, index: 0 });
    expect(names(moved, 1).slice(0, 2)).toEqual(["1", "0"]);
    expect(moved.days[1].stops).toHaveLength(LIMITS.activitiesPerDay);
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
