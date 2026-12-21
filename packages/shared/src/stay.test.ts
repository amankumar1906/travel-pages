import { expect, it } from "vitest";
import { type Activity, type Change, changeSchema, type Overnight } from "@itinerary/schema";
import { planStay } from "./stay.ts";

const hotel = { name: "Abode Bombay", address: "Lansdowne House, Colaba, Mumbai" };
const stay: Change = {
  ...hotel, kind: "stay", day: 0, toDay: 3, stop: 0, to: null, time: null, notes: null,
};
const days: { date: string; stops: Activity[]; overnight?: Overnight }[] = [
  { date: "2026-12-27", stops: [hotel] },
  { date: "2026-12-28", stops: [hotel] },
  { date: "2026-12-29", stops: [] },
  { date: "2026-12-30", stops: [hotel] },
];

it("only consolidates bare hotel duplicates inside the stay, preserving all explicit user data", () => {
  const travel = { mode: "walk" as const, minutes: 5 };
  const stops: Activity[] = [hotel, { ...hotel, time: "15:00" }, { ...hotel, notes: "private" },
    { ...hotel, pin: { lat: 1, lon: 1, source: "manual" } }, { ...hotel, travel }, hotel,
    { name: "Museum", travel }, { ...hotel, address: "A different branch" }];
  expect(planStay([{ ...days[0], stops }, ...days.slice(1)], stay)).toEqual({
    add: [0, 1, 2], convert: [{ day: 0, stop: 0 }, { day: 1, stop: 0 }], existing: [], skipped: [],
  });
});

it("keeps competing hotels, existing arrangements and overnight travel untouched", () => {
  expect(planStay([
    { ...days[0], overnight: { kind: "stay", ...hotel, arrival: "bike" } },
    { ...days[1], overnight: { kind: "transit", mode: "train" } },
    { ...days[2], overnight: { kind: "stay", ...hotel, address: "Another city" } }, days[3],
  ], stay)).toEqual({ add: [], existing: [0], skipped: [1, 2], convert: [{ day: 0, stop: 0 }] });
});

it("never bridges calendar gaps or targets a nonexistent checkout", () => {
  expect(planStay([days[0], days[2], days[3]], { ...stay, toDay: 2 })).toBeNull();
  expect(planStay(days, { ...stay, toDay: 4 })).toBeNull();
  expect(planStay(days, { ...stay, toDay: 0 })).toBeNull();
});

it("keeps stay ranges and single stop proposals distinct on the shared wire format", () => {
  const pin = { lat: 1, lon: 1, source: "auto" };
  expect(changeSchema.safeParse({ ...stay, pin }).success).toBe(true);
  for (const patch of [{ toDay: null }, { toDay: 0 }, { day: 3 }, { stop: 2 }, { name: " " }, { name: null }, { time: "08:00" },
    { notes: "extra" }, { to: 0 }, { pin: { ...pin, source: "manual" } }, { pin, journeys: { inbound: { mode: "drive", minutes: 10, source: "route" } } }]) {
    expect(changeSchema.safeParse({ ...stay, ...patch }).success).toBe(false);
  }
});
