import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../routes/play-trip.ts";
import { playTrip } from "./play-trip-service.ts";
import { kyotoPoint, kyotoWalk } from "./kyoto-routes.ts";
import type { PlayRequest, PlayTrip, Point } from "@itinerary/shared/play-trip";

vi.mock("./kyoto-routes.ts", () => ({
  kyotoPoint: vi.fn(() => null),
  kyotoWalk: vi.fn(async () => null),
}));

const fetchMock = vi.fn<typeof fetch>();
const a: Point = [2.33, 48.86], b: Point = [2.34, 48.863], turn: Point = [2.335, 48.862];
const day = { stops: [{ name: "Tower" }, { name: "Museum" }] };
const signal = new AbortController().signal;

function feature(coordinates: Point, properties: Record<string, unknown> = {}) {
  return {
    geometry: { type: "Point", coordinates },
    properties: { type: "Museum", confidence: "High", ...properties },
  };
}
const pin = (p: Point, properties?: Record<string, unknown>) => Response.json({ features: [feature(p, properties)] });
const path = (lines: unknown) => Response.json({
  features: [
    { properties: { type: "Waypoint" }, geometry: { type: "Point", coordinates: a } },
    { properties: { type: "RoutePath" }, geometry: { type: "MultiLineString", coordinates: lines } },
  ],
});
const query = (i: number) => new URL(String(fetchMock.mock.calls[i][0])).searchParams.get("query");
const locations = () => fetchMock.mockResolvedValueOnce(pin(a)).mockResolvedValueOnce(pin(b));

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("AZURE_MAPS_KEY", "key-for-testing");
});
afterEach(() => {
  fetchMock.mockReset();
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Play trip routing", () => {
  it("accepts city names as both ends of an illustrative overnight flight", async () => {
    const city = (name: string) => ({ type: "PopulatedPlace", address: { formattedAddress: name } });
    fetchMock.mockResolvedValueOnce(pin(a, city("Paris, France")))
      .mockResolvedValueOnce(pin(b, city("Rome, Italy")));
    const result = await playTrip({ days: [
      { stops: [{ name: "Paris", address: "France" }], overnight: { kind: "transit", mode: "flight" } },
      { stops: [{ name: "Rome", address: "Italy" }] },
    ] }, signal);
    expect(result.days[0].stops[0].point).toEqual(a);
    expect(result.days[1].stops[0]).toEqual({ point: b, mode: "flight", path: null });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("does not take the road between cities on an overnight train", async () => {
    locations();
    const result = await playTrip({ days: [
      { stops: [{ name: "West" }], overnight: { kind: "transit", mode: "train" } },
      { stops: [{ name: "East" }] },
    ] }, signal);
    expect(result.days[1].stops[0]).toEqual({ point: b, path: null, mode: "train" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not treat a city as an exact hotel location", async () => {
    fetchMock.mockImplementation(async () => pin(a, { type: "Municipality" }));
    const result = await playTrip({ days: [
      { stops: [], overnight: { kind: "stay", name: "Paris" } },
      { stops: [{ name: "Museum" }] },
    ] }, signal);
    expect(result.days[0].stay?.point).toBeNull();
    expect(result.days[1].stops[0].path).toBeNull();
  });

  it("uses the saved hotel pin for both the evening arrival and morning departure", async () => {
    vi.mocked(kyotoPoint).mockReturnValueOnce(a).mockReturnValueOnce(b);
    vi.mocked(kyotoWalk).mockResolvedValueOnce([a, turn]).mockResolvedValueOnce([turn, b]);
    const result = await playTrip({ days: [
      { stops: [{ name: "Dinner" }], overnight: {
        kind: "stay", name: "Inn", arrival: "walk", departure: "walk",
        pin: { lon: turn[0], lat: turn[1], source: "manual" },
      } },
      { stops: [{ name: "Museum" }] },
    ] }, signal);
    expect(result.days[0].stay).toEqual({ point: turn, path: [a, turn], mode: "walk" });
    expect(result.days[1].stops[0]).toEqual({ point: b, path: [turn, b], mode: "walk" });
    expect(kyotoPoint).toHaveBeenCalledTimes(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps both sides of a stay and keeps the first activity independent of the stay", async () => {
    vi.mocked(kyotoPoint).mockReturnValueOnce(a).mockReturnValueOnce(turn).mockReturnValueOnce(b);
    vi.mocked(kyotoWalk).mockResolvedValueOnce([a, turn]).mockResolvedValueOnce([turn, b]);
    const result = await playTrip({ days: [
      { stops: [{ name: "Dinner" }], overnight: { kind: "stay", name: "Inn", arrival: "walk", departure: "walk" } },
      { stops: [{ name: "Museum" }] },
    ] }, signal);
    expect(result.days[0].stay).toEqual({ point: turn, path: [a, turn], mode: "walk" });
    expect(result.days[0].stops).toHaveLength(1);
    expect(result.days[1].stops[0]).toEqual({ point: b, path: [turn, b], mode: "walk" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("requests a real route in longitude-first order and reuses repeated points and legs", async () => {
    locations().mockResolvedValueOnce(path([[a, turn], [turn, b]]));
    const result = await playTrip({ days: [day, { stops: [] }, day] }, signal);
    expect(result.days[0]).toEqual({ stops: [
      { point: a, path: null }, { point: b, path: [a, turn, b], mode: "walk" },
    ] });
    expect(result.days[1]).toEqual({ stops: [] });
    expect(result.days[2]).toEqual(result.days[0]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const [url, init] = fetchMock.mock.calls[2];
    expect(String(url)).not.toContain("key-for-testing");
    expect(init?.cache).toBe("no-store");
    expect(new Headers(init?.headers).get("subscription-key")).toBe("key-for-testing");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      travelMode: "walking", routeOutputOptions: ["routePath"],
      features: [{ geometry: { coordinates: a } }, { geometry: { coordinates: b } }],
    });
  });

  it("uses a consistent locality for missing addresses, and the mode of the destination", async () => {
    const address = { locality: "Paris", countryRegion: { name: "France" } };
    fetchMock.mockResolvedValueOnce(pin(a, { address })).mockResolvedValueOnce(pin(b))
      .mockResolvedValueOnce(path([[a, turn, b]]));
    const stops = [{ name: "Tower", address: "10 Main St, Paris" }, { name: "Museum", mode: "drive" as const }];
    const result = await playTrip({ days: [{ stops }] }, signal);
    expect(query(0)).toBe("10 Main St, Paris");
    expect(query(1)).toBe("Museum, Paris, France");
    expect(JSON.parse(String(fetchMock.mock.calls[2][1]?.body))).toMatchObject({ travelMode: "driving" });
    expect(result.days[0].stops[1].path).toEqual([a, turn, b]);
  });

  it("keeps city hints within a day and does not infer a road from one day to the next", async () => {
    fetchMock.mockResolvedValueOnce(pin(a, { address: { locality: "Paris" } })).mockResolvedValueOnce(pin(b));
    const result = await playTrip({ days: [
      { stops: [{ name: "Tower", address: "Paris" }] }, { stops: [{ name: "Museum" }] },
    ] }, signal);
    expect(result.days[1].stops[0]).toEqual({ point: b, path: null });
    expect(query(1)).toBe("Museum");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("can resolve a missing name from one city's landmarks even when no addresses are present", async () => {
    const address = { locality: "Paris", countryRegion: { name: "France" } };
    fetchMock.mockResolvedValueOnce(pin(a, { address })).mockResolvedValueOnce(Response.json({ features: [] }))
      .mockResolvedValueOnce(pin(b)).mockResolvedValueOnce(path([[a, turn, b]]));
    const result = await playTrip({ days: [day] }, signal);
    expect(query(2)).toBe("Museum, Paris, France");
    expect(result.days[0].stops[1].path).toEqual([a, turn, b]);
  });

  it("leaves a bare stop unlocated when other stops disagree about the city", async () => {
    fetchMock.mockResolvedValueOnce(pin(a, { address: { locality: "Paris" } }))
      .mockResolvedValueOnce(Response.json({ features: [] }))
      .mockResolvedValueOnce(pin(b, { address: { locality: "Rouen" } }));
    const stops = [...day.stops, { name: "Station" }];
    const result = await playTrip({ days: [{ stops }] }, signal);
    expect(result.days[0].stops[1].point).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("resolves a city and airport for an illustrated flight without road directions", async () => {
    fetchMock.mockResolvedValueOnce(pin(a, { type: "PopulatedPlace", address: { formattedAddress: "Paris, France" } }))
      .mockResolvedValueOnce(pin(b, { type: "Airport", confidence: "Medium" }));
    const result = await playTrip({ days: [{ stops: [{ name: "Paris" }, { name: "LAX", mode: "flight" }] }] }, signal);
    expect(result.days[0].stops).toEqual([
      { point: a, path: null }, { point: b, path: null, mode: "flight" },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("matches Azure POIs by both name and municipality, ignoring fuzzy matches", async () => {
    const poi = (municipality: string, name: string, [lon, lat]: Point) =>
      ({ poi: { name }, address: { municipality }, position: { lon, lat } });
    fetchMock.mockResolvedValueOnce(Response.json({ features: [] }))
      .mockResolvedValueOnce(Response.json({ features: [] }))
      .mockResolvedValueOnce(Response.json({ results: [
        poi("Elsewhere", "Café Central", b), poi("Paris", "Café Central East", b), poi("Paris", "Café Central", a),
      ] }));
    const stops = [{ name: "Cafe Central", address: "Paris" }];
    const result = await playTrip({ days: [{ stops }] }, signal);
    expect(result.days[0].stops[0].point).toEqual(a);
  });

  it("doesn't guess a pin or bridge over an unlocated stop", async () => {
    fetchMock.mockResolvedValueOnce(pin(a))
      .mockResolvedValueOnce(Response.json({ features: [feature(a), feature(b)] }))
      .mockResolvedValueOnce(pin(b));
    const stops = [...day.stops, { name: "Station" }];
    const result = await playTrip({ days: [{ stops }] }, signal);
    expect(result.days[0].stops.map(stop => stop.point)).toEqual([a, null, b]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each([
    { reason: "a gap", lines: [[a, turn], [[2.337, 48.864], b]] },
    { reason: "a remote road snap", lines: [[[3, 48], b]] },
    { reason: "invalid coordinates", lines: [[a, [2.335, 92], b]] },
    { reason: "no route", lines: [] },
  ])("keeps the stops but hides the path with $reason", async ({ lines }) => {
    locations().mockResolvedValueOnce(path(lines));
    const result = await playTrip({ days: [day] }, signal);
    expect(result.days[0].stops).toEqual([{ point: a, path: null }, { point: b, path: null }]);
  });

  it("prefers supplied Kyoto pins and walking paths over poor geocoding coverage", async () => {
    vi.mocked(kyotoPoint).mockReturnValueOnce(a).mockReturnValueOnce(b);
    vi.mocked(kyotoWalk).mockResolvedValueOnce([a, turn, b]);
    const result = await playTrip({ days: [day] }, signal);
    expect(result.days[0].stops[1].path).toEqual([a, turn, b]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses distinct saved pins for identical stop labels, even without addresses or Maps access", async () => {
    vi.stubEnv("AZURE_MAPS_KEY", "");
    vi.mocked(kyotoWalk).mockResolvedValueOnce([a, turn, b]);
    const result = await playTrip({ days: [{ stops: [
      { name: "Bench", pin: { lon: a[0], lat: a[1], source: "manual" } },
      { name: "Bench", pin: { lon: b[0], lat: b[1], source: "search" } },
    ] }] }, signal);
    expect(result.days[0].stops).toEqual([
      { point: a, path: null }, { point: b, path: [a, turn, b], mode: "walk" },
    ]);
    expect(kyotoPoint).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not lose a pinned stop when a legacy lookup exhausts the playback budget", async () => {
    const controller = new AbortController();
    fetchMock.mockImplementation(async () => {
      controller.abort();
      throw new Error("Closed");
    });
    const result = await playTrip({ days: [{ stops: [
      { name: "Cafe", address: "Old address" },
      { name: "Museum", pin: { lon: b[0], lat: b[1], source: "auto" } },
    ] }] }, controller.signal);
    expect(result.days[0].stops[1]).toEqual({ point: b, path: null });
  });

  it("limits concurrency and stops scheduling work when the player closes", async () => {
    const controller = new AbortController();
    const input = { days: [{ stops: Array.from({ length: 20 }, (_, i) => ({ name: "Stop " + i })) }] };
    fetchMock.mockImplementation(async () => {
      await Promise.resolve();
      controller.abort();
      throw new Error("Closed");
    });
    const result = await playTrip(input, controller.signal);
    expect(fetchMock).toHaveBeenCalledTimes(6);
    expect(result.days[0].stops.every(s => s.point === null)).toBe(true);
  });
});

describe("Play trip endpoint", () => {
  function post(body: unknown, headers: Record<string, string> = {}) {
    return POST(new Request("https://example.org/api/play-trip", {
      method: "POST", body: JSON.stringify(body),
      headers: { host: "example.org", origin: "https://example.org", "content-type": "application/json", ...headers },
    }));
  }

  it("does not collect notes, contacts, extra trip fields or oversized bodies", async () => {
    expect((await post({ days: [{ stops: [{ name: "Hotel", notes: "Private" }] }] })).status).toBe(400);
    expect((await post({ days: [day] }, { "content-length": "100001" })).status).toBe(400);
    expect((await post({ days: [{ stops: [{ name: "🎒".repeat(30000) }] }] })).status).toBe(400);
    const tooMany: PlayRequest = { days: [{ stops: Array(100).fill({ name: "A" }) }, { stops: [{ name: "B" }] }] };
    const response = await post(tooMany);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("100 stops");
    expect((await post({ days: Array(32).fill(day) })).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("accepts only valid pins and allows their exact overhead outside the 100 kB map limit", async () => {
    const pin = { lat: 48, lon: 2.3, source: "manual" };
    for (const bad of [{ ...pin, lat: -91 }, { ...pin, lon: 181 }, { ...pin, notes: "private" }]) {
      expect((await post({ days: [{ stops: [{ name: "Place", pin: bad }] }] })).status).toBe(400);
    }
    const stops = Array.from({ length: 100 }, () => ({ name: "旅".repeat(196), address: "旅".repeat(126), pin }));
    const body = { days: [{ stops }] };
    expect(Buffer.byteLength(JSON.stringify(body))).toBeGreaterThan(100_000);
    const response = await post(body, { "x-forwarded-for": "203.0.113.4" });
    expect(response.status).toBe(200);
    expect((await response.json()).days[0].stops[0].point).toEqual([2.3, 48]);
    stops.forEach(s => { s.address += "旅".repeat(8); });
    expect((await post(body)).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns all 85 activities and nine hotel stays on a ten-day trip", async () => {
    vi.stubEnv("AZURE_MAPS_KEY", "");
    const days = Array.from({ length: 10 }, (_, d) => ({
      stops: Array.from({ length: d % 2 ? 9 : 8 }, (_, i) => ({ name: "Visit " + d + "-" + i })),
      ...(d < 9 && { overnight: { kind: "stay", name: "Inn " + d } }),
    }));
    const result = await post({ days }, { "x-forwarded-for": "203.0.113.2" });
    expect(result.status).toBe(200);
    const trip: PlayTrip = await result.json();
    expect(trip.days.map(d => d.stops.length)).toEqual([8, 9, 8, 9, 8, 9, 8, 9, 8, 9]);
    expect(trip.days.filter(d => d.stay)).toHaveLength(9);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("declines third-party and non-JSON requests before contacting Azure", async () => {
    expect((await post({ days: [day] }, { origin: "https://other.example" })).status).toBe(403);
    expect((await post({ days: [day] }, { "content-type": "text/plain" })).status).toBe(415);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("limits per-client usage, disables response caching and handles missing credentials", async () => {
    vi.setSystemTime(new Date("2027-04-05T04:01:25Z"));
    vi.stubEnv("AZURE_MAPS_KEY", "");
    const body = { days: [{ stops: Array.from({ length: 60 }, () => ({ name: "Hotel" })) }] };
    const headers = { "x-forwarded-for": "203.0.113.1" };
    for (let i = 0; i < 3; i++) {
      const response = await post(body, headers);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect((await post(body, headers)).status).toBe(429);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
