import { describe, expect, it } from "vitest";
import { FORMAT_EXAMPLE, TRIP_FORMAT } from "./format.ts";
import { parseTripJson } from "./trip.ts";

describe("the copied format", () => {
  it("contains an example the schema accepts", () => {
    expect(TRIP_FORMAT).toContain(FORMAT_EXAMPLE);
    const result = parseTripJson(FORMAT_EXAMPLE);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.trip.cover).toBe("coast");
      expect(result.trip.days.every((day) => day.cover === undefined)).toBe(true);
      expect(result.trip.days).toHaveLength(2);
      expect(result.trip.days[0].overnight).toEqual({
        kind: "stay", name: "Casa do Sol", address: "Baixa, Lisbon", arrival: "walk", departure: "train",
      });
      expect(result.trip.days[1]).not.toHaveProperty("overnight");
      expect(result.trip.days[0].activities[0]).not.toHaveProperty("travel");
      expect(result.trip.days[0].activities[1]).toMatchObject({
        name: "Walk through Alfama",
        travel: { mode: "walk", minutes: 20, km: 1.2, source: "estimate" },
      });
    }
  });

  it("names every field and the formats that matter", () => {
    for (const word of [
      '"title"', '"days"', '"date"', '"cover"', '"activities"', '"name"', '"time"', '"address"', '"notes"',
      '"travel"', '"mode"', '"minutes"', '"km"', '"source"', "YYYY-MM-DD", "HH:MM",
      '"overnight"', '"kind"', '"stay"', '"transit"', '"arrival"', '"departure"',
    ]) {
      expect(TRIP_FORMAT, word).toContain(word);
    }
  });
});
