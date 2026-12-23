import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Pin, Travel } from "@itinerary/schema";
import { routeTravel } from "./azure-maps.ts";
import { resolvePlace } from "./place-search.ts";
import { createVerifier, type PlannedStop } from "./itinerary-verifier.ts";

vi.mock("./azure-maps.ts", () => ({ routeTravel: vi.fn() }));
vi.mock("./place-search.ts", () => ({ resolvePlace: vi.fn() }));

const search = vi.mocked(resolvePlace);
const directions = vi.mocked(routeTravel);
const verifier = () => createVerifier(new AbortController().signal);
const pin = (lon: number): Pin => ({ lat: 42, lon, source: "manual" });
const leg = (minutes: number, mode: Travel["mode"] = "walk"): Travel => ({ minutes, mode, source: "estimate" });
const stop = (name: string, time: string, fields: Partial<PlannedStop> = {}): PlannedStop => ({
  name, time, address: "Downtown", visitMinutes: 30, fixed: false, required: false, ...fields,
});
const times = (list: PlannedStop[]) => list.map(s => s.time);

beforeEach(() => {
  search.mockResolvedValue(null);
  directions.mockResolvedValue(null);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

describe("server-side map evidence", () => {
  it("keeps a saved pin and deduplicates precise lookups without sending notes or sharing across requests", async () => {
    const place = stop("Garden", "09:00", { notes: "Booking code" });
    const check = verifier();
    search.mockResolvedValue({ lon: 0, lat: 42 });
    const found = { lon: 0, lat: 42, source: "auto" };
    expect(await Promise.all([check.locate(place), check.locate(place)])).toEqual([found, found]);
    expect(await check.locate({ ...place, pin: pin(1) })).toEqual(pin(1));
    expect(search).toHaveBeenCalledTimes(1);
    expect(search.mock.calls[0][0]).toEqual({ name: "Garden", address: "Downtown" });
    await verifier().locate(place);
    expect(search).toHaveBeenCalledTimes(2);
  });

  it("requires two distinct pins and caches a directed route by mode and endpoints", async () => {
    const { route } = verifier();
    const a = { name: "A", pin: pin(0) }, b = { name: "B", pin: pin(1) };
    expect(await route(a, { name: "B" }, "walk")).toBeNull();
    expect(await route(a, a, "walk")).toBeNull();
    expect(directions).not.toHaveBeenCalled();
    await Promise.all([route(a, b, "walk"), route({ ...a, name: "Alias" }, b, "walk")]);
    await route(b, a, "walk");
    await route(a, b, "drive");
    expect(directions).toHaveBeenCalledTimes(3);
    expect(search).not.toHaveBeenCalled();
  });

  it("retains estimates on misses, skips unsupported modes and rechecks just the changed place and legs", async () => {
    const check = verifier();
    search.mockRejectedValueOnce(new Error("No coverage")).mockResolvedValue({ lat: 42, lon: 2 });
    directions.mockRejectedValueOnce(new Error("Unavailable"))
      .mockResolvedValue({ mode: "drive", minutes: 12, km: 3, source: "route" });
    const input = [
      stop("A", "08:00", { pin: pin(0) }),
      stop("B", "09:00", { travel: leg(5, "drive") }),
      stop("C", "10:00", { pin: pin(3), travel: leg(9, "train") }),
      stop("D", "11:00", { pin: pin(4), travel: leg(8) }),
    ];
    const first = await check.verify(input);
    expect(first.issues).toEqual([{ kind: "location", index: 1 }, { kind: "route", index: 3 }]);
    expect(first.stops).toEqual(input);
    expect(directions).toHaveBeenCalledTimes(1);
    const next = await check.verify(input.map(s => s.name === "B" ? { ...s, address: "10 King St" } : s));
    expect(next.issues).toEqual([{ kind: "route", index: 3 }]);
    expect(next.stops[1]).toMatchObject({ pin: { source: "auto" }, travel: { mode: "drive", minutes: 12, source: "route" } });
    expect(next.stops[2].travel).toEqual(leg(9, "train"));
    expect(directions).toHaveBeenCalledTimes(2);
    expect(search).toHaveBeenCalledTimes(2);
  });

  it("measures only local gaps in the same modes as Play Trip", async () => {
    directions.mockImplementation(async (_from, _to, mode) => ({ mode, minutes: 12, source: "route" }));
    const result = await verifier().verify([
      stop("A", "08:00", { pin: pin(0) }),
      stop("B", "09:00", { pin: pin(.01) }),
      stop("C", "10:00", { pin: pin(.1) }),
      stop("D", "18:00", { pin: pin(50) }),
    ]);
    expect(directions.mock.calls.map(call => call[2])).toEqual(["walk", "drive"]);
    expect(result.stops[1].travel).toEqual({ mode: "walk", source: "route", minutes: 12 });
    expect(result.stops[2].travel).toEqual({ mode: "drive", source: "route", minutes: 12 });
    expect(result.stops[3].travel).toBeUndefined();
    expect(result.issues).toEqual([{ kind: "route", index: 3 }]);
  });

  it("bounds spending even on repeated attempts and returns cached evidence after the cap", async () => {
    const check = verifier();
    search.mockResolvedValue({ lat: 42, lon: 0 });
    directions.mockResolvedValue({ minutes: 5, source: "route", mode: "walk" });
    const a = { name: "A", pin: pin(0) };
    for (let i = 1; i < 25; i++) {
      await check.locate({ name: String(i) });
      await check.route(a, { name: "B", pin: pin(i) }, "walk");
    }
    expect(search).toHaveBeenCalledTimes(16);
    expect(directions).toHaveBeenCalledTimes(21);
    expect(await check.locate({ name: "1" })).toMatchObject({ lon: 0 });
    expect(await check.route(a, { name: "B", pin: pin(1) }, "walk")).toMatchObject({ minutes: 5 });
  });

  it("falls back on a provider deadline, but propagates caller cancellation even if Maps hangs", async () => {
    const deadline = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(deadline.signal);
    search.mockImplementation(() => new Promise(() => {}));
    const result = verifier().verify([stop("Garden", "10:00")]);
    deadline.abort();
    expect((await result).issues).toEqual([{ kind: "location", index: 0 }]);
    const caller = new AbortController();
    const request = createVerifier(caller.signal).verify([stop("Museum", "09:00")]);
    caller.abort();
    await expect(request).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("schedule repair", () => {
  it("flags a long journey instead of shifting an afternoon visit to the middle of the night", async () => {
    const input = [stop("Lunch", "12:30", { pin: pin(1), fixed: true }),
      stop("Museum", "13:15", { pin: pin(2), travel: leg(300, "train") })];
    const result = await verifier().verify(input);
    expect(times(result.stops)).toEqual(times(input));
    expect(result.issues).toEqual([{ kind: "timing", index: 1 }]);
  });

  it("leaves time for lunch and a measured walk, without pushing later stops unnecessarily", async () => {
    directions.mockResolvedValue({ mode: "walk", source: "route", minutes: 40, km: 2.8 });
    const input = [
      stop("Lunch", "12:30", { pin: pin(1), visitMinutes: 60 }),
      stop("Museum", "13:15", { pin: pin(2), travel: leg(10) }),
      stop("Tea", "15:00", { pin: pin(3), travel: leg(10, "transit") }),
    ];
    const { stops, issues } = await verifier().verify(input);
    expect(issues).toEqual([]);
    expect(times(stops)).toEqual(["12:30", "14:10", "15:00"]);
    expect(stops[1].travel).toEqual({ mode: "walk", source: "route", minutes: 40, km: 2.8 });
    expect(input[1]).toMatchObject({ time: "13:15", travel: leg(10) });
  });

  it("moves flexible visits earlier for a fixed booking and reports impossible commitments unchanged", async () => {
    const input = [
      stop("Tea", "10:00", { pin: pin(0), required: true }),
      stop("Train", "10:30", { pin: pin(1), fixed: true, travel: leg(20, "transit") }),
    ];
    const check = verifier();
    expect(times((await check.verify(input)).stops)).toEqual(["09:40", "10:30"]);
    input[0].fixed = true;
    expect(await check.verify(input)).toEqual({ stops: input, issues: [{ kind: "timing", index: 1 }], savedMinutes: 0 });
  });

  it("minimizes total movement across overlapping visits and does not wrap after midnight", async () => {
    const input = ["09:00", "09:10", "09:20"].map((t, i) =>
      stop(String(i), t, { pin: pin(i), travel: leg(10, "ferry") }));
    const check = verifier();
    const result = await check.verify(input);
    expect(times(result.stops)).toEqual(["08:30", "09:10", "09:50"]);
    expect(result.stops[0]).not.toHaveProperty("travel");
    const late = stop("Dinner", "23:45", { pin: pin(0) });
    expect(times((await check.verify([late])).stops)).toEqual(["23:30"]);
    expect((await check.verify([{ ...late, fixed: true }])).issues).toEqual([{ kind: "timing", index: 0 }]);
  });

  it("keeps a multi-day route as an explicit conflict instead of truncating it or claiming savings", async () => {
    directions.mockResolvedValueOnce({ mode: "drive", source: "route", minutes: 1560 })
      .mockResolvedValueOnce({ mode: "drive", source: "route", minutes: 20 });
    const input = [
      stop("A", "08:00", { pin: pin(0) }),
      stop("B", "12:00", { pin: pin(2), travel: leg(15, "drive") }),
      stop("C", "15:00", { pin: pin(1), travel: leg(15, "drive") }),
    ];
    const result = await verifier().verify(input);
    expect(result.issues).toEqual([{ kind: "timing", index: 1 }]);
    expect(result.stops[1].travel).toMatchObject({ minutes: 1560, source: "route" });
    expect(times(result.stops)).toEqual(times(input));
    expect(result.savedMinutes).toBe(0);
    expect(directions).toHaveBeenCalledTimes(2);
  });
});

describe("bounded backtracking check", () => {
  const day = [
    stop("A", "08:00", { pin: pin(0), fixed: true }),
    stop("B", "10:00", { pin: pin(2), travel: leg(10), notes: "Booked nearby" }),
    stop("C", "12:00", { pin: pin(1), travel: leg(10) }),
    stop("D", "14:00", { pin: pin(3), travel: leg(10), required: true }),
  ];
  function durations(values: (number | null)[]) {
    for (const minutes of values) directions.mockResolvedValueOnce(minutes && minutes > 0
      ? { minutes, mode: "walk", source: "route" } : null);
  }

  it("accepts exactly 20 minutes and 20% saved, retaining time slots, commitments and notes", async () => {
    durations([40, 20, 40, 30, 19, 31]);
    const result = await verifier().verify(day);
    expect(result.issues).toEqual([]);
    expect(result.savedMinutes).toBe(20);
    expect(times(result.stops)).toEqual(times(day));
    expect(result.stops.map(s => s.name)).toEqual(["A", "C", "B", "D"]);
    expect(result.stops[2].notes).toEqual("Booked nearby");
    expect(result.stops.map(s => s.travel?.minutes)).toEqual([undefined, 30, 19, 31]);
    expect(directions).toHaveBeenCalledTimes(6);
  });

  it.each([
    [30, 20, 30, 20, 21, 20], // 19 minutes
    [50, 20, 50, 35, 30, 35], // 20 minutes, below 20%
    [40, 20, 40, 10, null, 10], // one missing alternative leg
  ])("keeps the original order without both thresholds and complete evidence (%#)", async (...legs) => {
    durations(legs);
    const result = await verifier().verify(day);
    expect(result.savedMinutes).toBe(0);
    expect(result.stops.map(s => s.name)).toEqual(["A", "B", "C", "D"]);
    expect(result.issues).toEqual([]);
  });

  it.each([{ fixed: true }, { required: true }, { travel: leg(8, "transit") }])(
    "skips an alternative that would move a commitment or mix modes (%#)", async fields => {
      durations([30, 30, 30]);
      const result = await verifier().verify(day.map((s, i) => i === 1 ? { ...s, ...fields } : s));
      expect(result.savedMinutes).toBe(0);
      expect(directions.mock.calls.length).toBeLessThanOrEqual(3);
    },
  );
});
