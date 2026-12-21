import { describe, expect, it } from "vitest";
import { kyoto } from "@itinerary/shared/kyoto";
import { kyotoPoint, kyotoWalk } from "./kyoto-routes.ts";
import type { Point } from "@itinerary/shared/play-trip";

function metres(a: Point, b: Point) {
  return 111200 * Math.hypot((a[0] - b[0]) * Math.cos(35 * Math.PI / 180), a[1] - b[1]);
}

describe("Kyoto place matching", () => {
  it("recognizes alternate spellings, activity phrases and named addresses", () => {
    expect(kyotoPoint("Tōfuku-ji Hōjō Garden", "Honmachi, Higashiyama-ku, Kyoto"))
      .toEqual(kyotoPoint("Tofukuji Hojo Garden", "Kyoto, Japan"));
    expect(kyotoPoint("Lunch at Nishiki Market", "Nakagyo Ward")).toEqual(kyotoPoint("錦市場", "京都市"));
    expect(kyotoPoint("Picnic near Sanjō Bridge", "Kyoto")).toEqual(kyotoPoint("Sanjo Ohashi", "Kyoto"));
    expect(kyotoPoint("Matcha break", "Gion Corner, Kyoto")).toEqual([135.775671, 35.001374]);
  });

  it("does not match a conflicting city, a vague address or a partial restaurant name", () => {
    expect(kyotoPoint("Nishiki Market", "Tokyo, Japan")).toBeNull();
    expect(kyotoPoint("Park")).toBeNull();
    expect(kyotoPoint("Nishiki Market")).toBeNull();
    expect(kyotoPoint("Some random street", "Kyoto")).toBeNull();
    expect(kyotoPoint("Yasaka Pagoda (Hōkan-ji)", "Kyoto")).toEqual(kyotoPoint("Yasaka Pagoda", "Kyoto"));
    expect(kyotoPoint("Yasaka Pagoda (Yasaka Shrine)", "Kyoto")).toBeNull();
    expect(kyotoPoint("Yasaka Pagoda (Hōkan-ji)", "Tokyo")).toBeNull();
    expect(kyotoPoint("Tōfukuji Nomotoya", "Honmachi, Higashiyama-ku, Kyoto")).toBeNull();
  });
});

describe("Kyoto pedestrian network", () => {
  it("connects every walking leg in the example using nearby network vertices", async () => {
    for (const day of kyoto.days) {
      const points = day.activities.map(stop => kyotoPoint(stop.name, stop.address));
      expect(points).not.toContain(null);
      for (const [i, stop] of day.activities.entries()) {
        if (stop.travel?.mode !== "walk") continue;
        const start = points[i - 1]!, end = points[i]!;
        const path = await kyotoWalk(start, end);
        expect(path!.length).toBeGreaterThan(3);
        expect(metres(path![0], start)).toBeLessThan(65);
        expect(metres(path!.at(-1)!, end)).toBeLessThan(65);
      }
    }
  });

  it("routes an arbitrary pair in either direction along a winding path", async () => {
    const a = kyotoPoint("Kyoto Station", "Kyoto")!;
    const b = kyotoPoint("Kinkaku-ji", "Kyoto")!;
    const [forward, back] = await Promise.all([kyotoWalk(a, b), kyotoWalk(b, a)]);
    const length = (path: Point[]) => path.reduce((m, p, i) => m + (i ? metres(p, path[i - 1]) : 0), 0);
    expect(length(forward!)).toBeGreaterThan(metres(a, b) * 1.05);
    expect(length(back!)).toBeCloseTo(length(forward!), 1);
    expect(forward![0]).toEqual(back!.at(-1));
  });

  it("never invents a connection outside the graph or within a single snapped point", async () => {
    const station = kyotoPoint("Kyoto Station", "Kyoto")!;
    expect(await kyotoWalk(station, [139.7, 35.6])).toBeNull();
    expect(await kyotoWalk(station, station)).toBeNull();
  });
});
