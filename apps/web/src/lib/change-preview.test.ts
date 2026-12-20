import { describe, expect, it } from "vitest";
import { LIMITS, threadSchema, type Activity } from "@itinerary/schema";
import { chatEventSchema, type Change } from "./chat";
import { previewChange } from "./change-preview";
import { fromTrip, toTrip } from "./editor";

const leg = { mode: "walk", minutes: 12, km: 0.8, source: "manual" } as const;
const day = [
  { name: "Hotel", time: "08:00" },
  { name: "Lunch", time: "12:00", address: "Market", notes: "Meet at the gate", travel: leg },
  { name: "Museum", time: "14:00", travel: leg },
  { name: "Garden", time: "17:00", travel: leg },
];
const other = [{ name: "Station" }, { name: "Hotel", travel: leg }];
const trip = (activities: Activity[] = day) => fromTrip({
  title: "Kyoto", cover: "plain",
  days: [{ date: "2027-04-02", activities }, { date: "2027-04-03", activities: other }],
});
const base: Change = {
  kind: "update", day: 0, stop: 1, toDay: null, to: null,
  name: null, address: null, time: null, notes: null,
};

describe("previewChange", () => {
  const pin = { lat: 35.012, lon: 135.77, source: "auto" } as const;

  it("attaches new journeys to the actual insertion point and clears only obsolete legs", () => {
    const inbound = { mode: "walk", minutes: 9, source: "route" } as const;
    const outbound = { mode: "drive", minutes: 14, source: "route" } as const;
    const doc = trip();
    const edit = { ...base, name: "Tearoom", address: "Station", time: "13:00", pin };
    const addition = previewChange(doc, { ...edit, kind: "add", journeys: { inbound, outbound } })!;
    expect(addition.next.days[0].stops.map(s => s.travel)).toEqual([undefined, leg, inbound, outbound, leg]);
    expect(addition.clearedLegs).toBe(0);
    const partial = previewChange(doc, { ...edit, kind: "replace", journeys: { inbound } })!;
    expect(partial.next.days[0].stops.map(s => s.travel)).toEqual([undefined, inbound, undefined, leg]);
    expect(partial.clearedLegs).toBe(1);
    expect(doc.days[0].stops[2].travel).toEqual(leg);
    expect(previewChange(doc, { ...edit, kind: "replace", stop: 0, journeys: { inbound } })).toBeNull();
    expect(previewChange(doc, { ...edit, kind: "add", pin: undefined, journeys: { inbound } })).toBeNull();
  });

  it.each(["add", "replace"] as const)("keeps a resolved %s pin pending until its preview is applied", kind => {
    const doc = trip();
    const old = { ...pin, source: "manual" as const, lat: 35.03 };
    doc.days[0].stops[1].pin = old;
    const change = { ...base, kind, name: "Tearoom", address: "Market", time: "13:00", pin };
    const event = chatEventSchema.parse({ type: "done", change });
    if (event.type !== "done") throw new Error("Missing proposal");
    const saved = JSON.stringify({
      reviewed: false, suggestions: [], dismissed: [], turns: [],
      pending: { question: "Tea?", answer: "Try here.", change: event.change },
    });
    const { pending } = threadSchema.parse(JSON.parse(saved));
    const result = previewChange(doc, pending!.change)!;
    expect(doc.days[0].stops[1].pin).toEqual(old);
    expect(result.rows).toContainEqual(kind === "add"
      ? { label: "Location", before: "", after: "Pinned" }
      : { label: "Location", before: "Pinned", after: "New pin" });
    expect(result.clearedLegs).toBe(kind === "add" ? 1 : 2);
    const approved = toTrip(result.next).days[0].activities;
    expect(approved[kind === "add" ? 2 : 1]).toMatchObject({ name: "Tearoom", address: "Market", pin });
    if (kind === "add") expect(approved[1].pin).toEqual(old);
  });

  it("does not claim a location moved when the replacement resolves to the same coordinates", () => {
    const doc = trip();
    doc.days[0].stops[1].pin = { ...pin, source: "search" };
    const preview = previewChange(doc, { ...base, kind: "replace", name: "Tearoom", address: "Market", pin })!;
    expect(preview.rows).toContainEqual({ label: "Location", before: "Pinned", after: "Same location" });
    expect(preview.next.days[0].stops[1].pin).toEqual(pin);
  });

  it("rejects invalid pins, non-automatic sources and pins bundled with unrelated edits", () => {
    for (const invalid of [
      { ...pin, lat: 91 }, { ...pin, lon: -181 }, { ...pin, source: "manual" }, { ...pin, source: "search" },
      { ...pin, extra: "untrusted" }, null,
    ]) {
      expect(previewChange(trip(), { ...base, kind: "add", name: "Tea", pin: invalid } as Change)).toBeNull();
    }
    for (const patch of [
      { kind: "move", toDay: 1, to: 0 }, { kind: "remove" }, { kind: "update", time: "12:15" },
    ] as const) {
      const change = { ...base, ...patch, pin };
      expect(chatEventSchema.safeParse({ type: "done", change }).success).toBe(false);
      expect(previewChange(trip(), change)).toBeNull();
    }
  });

  it("shows pin removal for a replacement at the same address, and preserves the pin for a time edit", () => {
    const doc = trip();
    const pin = { lat: 35.123, lon: 135.83, source: "manual" } as const;
    doc.days[0].stops[1].pin = pin;
    const changedTime = previewChange(doc, { ...base, time: "12:15" })!;
    expect(changedTime.next.days[0].stops[1].pin).toEqual(pin);
    expect(changedTime.rows).toHaveLength(1);
    for (const edit of [
      { ...base, kind: "replace" as const, name: "Tearoom", address: "Market" },
      { ...base, address: "New market" },
    ]) {
      const result = previewChange(doc, edit)!;
      expect(result.before.days[0].stops[1].pin).toEqual(pin);
      expect(result.next.days[0].stops[1]).not.toHaveProperty("pin");
      expect(result.rows).toContainEqual({ label: "Location", before: "Pinned", after: "Unpinned" });
      expect(result.clearedLegs).toBe(2);
    }
  });

  it("shows only changed fields and preserves the original snapshot for discard and undo", () => {
    const doc = trip();
    const original = structuredClone(doc);
    const result = previewChange(doc, { ...base, time: "12:45", address: "Market", notes: "" })!;
    expect(result.before).toBe(doc);
    expect(doc).toEqual(original);
    expect(result.rows).toEqual([
      { label: "Time", before: "12:00", after: "12:45" },
      { label: "Notes", before: "Meet at the gate", after: "" },
    ]);
    expect(result.clearedLegs).toBe(0);
    expect(result.next.days[1]).toBe(doc.days[1]);
    expect(toTrip(result.next).days[0].activities).toEqual([
      day[0], { name: "Lunch", time: "12:45", address: "Market", travel: leg }, day[2], day[3],
    ]);
  });

  it("replaces the selected place, retaining notes, time, identity and unaffected travel", () => {
    const doc = trip();
    const result = previewChange(doc, { ...base, kind: "replace", name: " Cafe ", address: "" })!;
    expect(result.key).toBe(doc.days[0].stops[1].key);
    expect(result.rows).toEqual([
      { label: "Name", before: "Lunch", after: "Cafe" },
      { label: "Address", before: "Market", after: "" },
    ]);
    expect(result.clearedLegs).toBe(2);
    expect(toTrip(result.next).days[0].activities).toEqual([
      day[0], { name: "Cafe", time: "12:00", notes: "Meet at the gate" },
      { name: "Museum", time: "14:00" }, day[3],
    ]);
  });

  it("gives a new stop its own key and inserts it by time", () => {
    const doc = trip();
    const result = previewChange(doc, { ...base, kind: "add", name: "Tea", time: "13:00" })!;
    expect(result.next.days[0].stops[2]).toEqual({ key: result.key, name: "Tea", time: "13:00" });
    expect(doc.days[0].stops.some(stop => stop.key === result.key)).toBe(false);
    expect(result.rows).toEqual([
      { label: "Name", before: "", after: "Tea" }, { label: "Time", before: "", after: "13:00" },
    ]);
    expect(result.clearedLegs).toBe(1);
    expect(result.next.days[0].stops[3].travel).toBeUndefined();
    expect(result.next.days[0].stops[4].travel).toBe(leg);
    expect(previewChange(trip([]), { ...base, kind: "add", name: "First" })?.next.days[0].stops).toHaveLength(1);
  });

  it("moves one stop across days with its time, shows the destination and counts all broken connections", () => {
    const doc = trip();
    const result = previewChange(doc, { ...base, kind: "move", toDay: 1, to: 1 })!;
    expect(result.day).toBe(0);
    expect(result.rows).toEqual([{
      label: "Position", before: "Day 1, stop 2 · after Hotel", after: "Day 2, stop 2 · after Station",
    }]);
    expect(result.next.days[1].stops[1]).toEqual({
      key: result.key, name: "Lunch", time: "12:00", address: "Market", notes: "Meet at the gate",
    });
    expect(result.clearedLegs).toBe(3);
    expect(result.next.days[0].stops[2].travel).toBe(leg);
  });

  it("interprets a same-day move as a final position and leaves everyone's time alone", () => {
    const result = previewChange(trip(), { ...base, kind: "move", toDay: 0, to: 3 })!;
    expect(result.next.days[0].stops.map(s => [s.name, s.time])).toEqual([
      ["Hotel", "08:00"], ["Museum", "14:00"], ["Garden", "17:00"], ["Lunch", "12:00"],
    ]);
    expect(result.clearedLegs).toBe(2);
  });

  it("shows all removed fields and clears only affected travel", () => {
    const result = previewChange(trip(), { ...base, kind: "remove" })!;
    expect(result.rows).toEqual([
      { label: "Name", before: "Lunch", after: "" },
      { label: "Time", before: "12:00", after: "" },
      { label: "Address", before: "Market", after: "" },
      { label: "Notes", before: "Meet at the gate", after: "" },
    ]);
    expect(result.clearedLegs).toBe(2);
    expect(toTrip(result.next).days[0].activities).toEqual([day[0], { name: "Museum", time: "14:00" }, day[3]]);
  });

  it.each<Partial<Change>>([
    {}, { time: "12:00" }, { name: "" }, { address: "  " }, { notes: "x".repeat(LIMITS.notes + 1) },
    { time: "24:00" }, { day: -1, time: "12:45" }, { stop: 99, time: "12:45" }, { kind: "add" },
    { kind: "replace", name: "Cafe" }, { kind: "replace", name: "Lunch", address: "New" },
    { kind: "move", toDay: 0, to: 4 }, { kind: "move", toDay: 0, to: 1 },
    { kind: "move", toDay: 91, to: 0 }, { kind: "move", toDay: 0, to: 2, time: "12:15" },
    { kind: "remove", notes: "" }, { kind: "remove", to: 1 },
  ])("declines invalid, bundled or redundant edits (%#)", invalid => {
    expect(previewChange(trip(), { ...base, ...invalid })).toBeNull();
  });

  it("rejects extra properties, overflowing days and documents over the API byte limit", () => {
    expect(previewChange(trip(), { ...base, time: "13:00", title: "Unrelated" } as Change)).toBeNull();
    const full = trip(Array.from({ length: LIMITS.activitiesPerDay }, () => ({ name: "Tea" })));
    expect(previewChange(full, { ...base, kind: "add", name: "Lunch" })).toBeNull();
    const large = trip(Array.from({ length: 83 }, () => ({ name: "Tea", notes: "茶".repeat(LIMITS.notes) })));
    expect(previewChange(large, { ...base, time: "15:30" })).not.toBeNull();
    expect(previewChange(large, { ...base, kind: "add", name: "Lunch", notes: "茶".repeat(LIMITS.notes) })).toBeNull();
  });
});
