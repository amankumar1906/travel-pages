import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compareDetour, mapWaypoint, routeTravel, tripWeather, usLocation } from "./azure-maps.ts";

const from = { name: "Station", address: "Porto", notes: "Private booking number" };
const to = { name: "Museum", address: "12 Main Street, Porto" };
const signal = new AbortController().signal;
const mock = vi.fn<typeof fetch>();

function point(lon: number, properties: Record<string, unknown> = {}) {
  return {
    geometry: { type: "Point", coordinates: [lon, 41] },
    properties: {
      confidence: "High", type: "Museum",
      address: { locality: "Porto", countryRegion: { name: "Portugal" } },
      ...properties,
    },
  };
}

const geocode = (lon: number) => Response.json({ features: [point(lon)] });
const daily = (date: string) => ({
  date,
  day: { shortPhrase: "Showers" },
  temperature: { minimum: { unit: "C", value: 6.7 }, maximum: { unit: "C", value: 14.2 } },
});

beforeEach(() => {
  vi.stubEnv("AZURE_MAPS_KEY", "test-key");
  vi.stubGlobal("fetch", mock);
  vi.setSystemTime(new Date("2027-05-15T08:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  mock.mockReset();
});

describe("precise US waypoint lookups", () => {
  const hall = { name: "Walt Disney Concert Hall", address: "111 S Grand Ave, Los Angeles, CA 90012, USA" };
  const expected = usLocation(hall.address.split(", "));
  const poi = {
    poi: { name: hall.name },
    address: { municipality: "Los Angeles", countrySubdivision: "California", country: "United States",
      postalCode: "90012-3012", streetNumber: "111", streetName: "South Grand Avenue" },
    position: { lat: 34.055, lon: -118.25 },
  };
  function lookup(results: unknown[]) {
    mock.mockResolvedValueOnce(Response.json({ features: [] }))
      .mockResolvedValueOnce(Response.json({ features: [] }))
      .mockResolvedValueOnce(Response.json({ results }));
    return mapWaypoint(hall, false, signal, undefined, expected);
  }

  it("keeps the city when the state, ZIP and country follow, verifying an exact POI fallback", async () => {
    expect(await lookup([poi])).toMatchObject({ point: [-118.25, 34.055], cityOnly: false });
    expect(mock.mock.calls).toHaveLength(3);
    expect(new URL(String(mock.mock.calls[2][0])).searchParams.get("query"))
      .toBe("Walt Disney Concert Hall, Los Angeles, CA 90012");
  });

  it.each([
    { postalCode: "90731" }, { countrySubdivision: "TX" }, { country: "Mexico" },
    { streetNumber: "113" }, { streetName: "N Grand Ave" }, { municipality: "Glendale" },
  ])("never relaxes geographic constraints on a POI retry (%#)", async fields => {
    expect(await lookup([{ ...poi, address: { ...poi.address, ...fields } }])).toBeNull();
  });

  it("keeps competing results unresolved even if their listed addresses agree", async () => {
    expect(await lookup([poi, { ...poi, position: { lat: 34.09, lon: -118.1 } }])).toBeNull();
  });

  it("does not treat foreign places or a bare city as a US state suffix", () => {
    expect(usLocation(["Old Tbilisi", "Tbilisi", "Georgia"])).toBeUndefined();
    expect(usLocation(["Manhattan", "New York"])).toBeUndefined();
  });
});

describe("Azure Maps travel", () => {
  it("looks up only the unpinned stop and uses the other stop’s saved coordinates", async () => {
    mock.mockResolvedValueOnce(geocode(-8.615)).mockResolvedValueOnce(Response.json({ features: [
      { properties: { type: "RoutePath", durationInSeconds: 300, distanceInMeters: 500 } },
    ] }));
    const bench = { name: "Bench", pin: { lat: 41, lon: -8.61, source: "manual" as const } };
    expect(await routeTravel(bench, to, "walk", signal)).toMatchObject({ minutes: 5, km: 0.5 });
    expect(mock).toHaveBeenCalledTimes(2);
    expect(new URL(String(mock.mock.calls[0][0])).searchParams.get("query")).toBe(to.address);
    expect(JSON.parse(String(mock.mock.calls[1][1]?.body)).features).toMatchObject([
      { geometry: { coordinates: [-8.61, 41] } }, { geometry: { coordinates: [-8.615, 41] } },
    ]);
  });

  it.each([["walk", "walking"], ["drive", "driving"]] as const)(
    "requests a %s summary in longitude-first order and keeps the key private",
    async (mode, travelMode) => {
      mock.mockResolvedValueOnce(geocode(-8.61)).mockResolvedValueOnce(geocode(-8.65))
        .mockResolvedValueOnce(Response.json({ features: [
          { properties: { type: "Waypoint" } },
          { properties: { type: "RoutePath", durationInSeconds: 721, distanceInMeters: 3450 } },
        ] }));
      expect(await routeTravel(from, to, mode, signal)).toEqual({
        source: "route", mode, minutes: 13, km: 3.45,
      });
      expect(mock).toHaveBeenCalledTimes(3);
      const calls = mock.mock.calls;
      for (const [url, init] of calls) {
        expect(String(url)).not.toContain("test-key");
        expect(init?.cache).toBe("no-store");
        expect(new Headers(init?.headers).get("subscription-key")).toBe("test-key");
      }
      expect(new URL(String(calls[0][0])).searchParams.get("query")).toBe("Station, Porto");
      expect(new URL(String(calls[1][0])).searchParams.get("query")).toBe("12 Main Street, Porto");
      expect(calls[2][1]?.method).toBe("POST");
      expect(JSON.parse(String(calls[2][1]?.body))).toMatchObject({
        travelMode, routeOutputOptions: ["routeSummary"],
        features: [
          { geometry: { coordinates: [-8.61, 41] }, properties: { pointIndex: 0, pointType: "waypoint" } },
          { geometry: { coordinates: [-8.65, 41] }, properties: { pointIndex: 1, pointType: "waypoint" } },
        ],
      });
    },
  );

  it("uses a landmark when the address is a city and accepts nearby aliases", async () => {
    const address = { formattedAddress: "Station, Porto" };
    mock.mockResolvedValueOnce(Response.json({ features: [point(-8, { type: "PopulatedPlace" })] }))
      .mockResolvedValueOnce(geocode(-8.65))
      .mockResolvedValueOnce(Response.json({ features: [point(-8.61, { address }), point(-8.611, { address })] }))
      .mockResolvedValueOnce(Response.json({ features: [
        { properties: { type: "RoutePath", durationInSeconds: 600, distanceInMeters: 3600 } },
      ] }));
    expect(await routeTravel({ ...from, address: "Porto, Portugal" }, to, "walk", signal))
      .toMatchObject({ source: "route", mode: "walk", minutes: 10 });
    expect(new URL(String(mock.mock.calls[2][0])).searchParams.get("query")).toBe("Station, Porto, Portugal");
  });

  it("keeps a numbered street in the requested ZIP even when the provider marks another borough as high confidence", async () => {
    const station = { name: "Station", address: "89 East 42nd Street, New York, NY 10017" };
    const wrong = () => Response.json({ features: [point(-73.938, {
      matchCodes: ["Good"], address: { locality: "Brooklyn", postalCode: "11203" },
    })] });
    mock.mockResolvedValueOnce(geocode(-73.986)).mockResolvedValueOnce(wrong()).mockResolvedValueOnce(wrong());
    expect(await routeTravel({ name: "Breakfast" }, station, "walk", signal)).toBeNull();
    expect(new URL(String(mock.mock.calls[1][0])).searchParams.get("query")).toBe("89 E 42nd St, New York, NY 10017");
    expect(mock.mock.calls.every(([url]) => new URL(String(url)).pathname === "/geocode")).toBe(true);
  });

  it("accepts ZIP+4 addresses when the five-digit postal code matches", async () => {
    const station = { name: "Station", address: "89 E 42nd St, New York, NY 10017-1234, USA" };
    mock.mockResolvedValueOnce(geocode(-73.986))
      .mockResolvedValueOnce(Response.json({ features: [point(-73.977, { address: { postalCode: "10017" } })] }))
      .mockResolvedValueOnce(Response.json({ features: [
        { properties: { type: "RoutePath", durationInSeconds: 821, distanceInMeters: 1141 } },
      ] }));
    expect(await routeTravel({ name: "Breakfast" }, station, "walk", signal))
      .toMatchObject({ minutes: 14, km: 1.141 });
  });

  it.each([
    [point(-8, { confidence: "Medium" })],
    [point(-8, { matchCodes: ["Ambiguous"] })],
    [point(-8, { type: "PopulatedPlace" })],
    [point(-8), point(-7)],
    [point(181)],
  ])("avoids routing from imprecise, ambiguous or invalid locations (%#)", async (...features) => {
    mock.mockResolvedValueOnce(Response.json({ features })).mockResolvedValueOnce(geocode(-9));
    expect(await routeTravel(from, to, "walk", signal)).toBeNull();
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it("does not guess a duration when the route is unavailable", async () => {
    mock.mockResolvedValueOnce(geocode(-8)).mockResolvedValueOnce(geocode(-9))
      .mockResolvedValueOnce(new Response(null, { status: 429 }));
    expect(await routeTravel(from, to, "drive", signal)).toBeNull();
  });
});

describe("Azure Maps detours", () => {
  const via = { name: "Garden", address: "Porto" };
  const summary = (seconds: number, meters: number) => Response.json({ features: [
    { properties: { type: "RoutePath", durationInSeconds: seconds, distanceInMeters: meters } },
  ] });

  it("rejects an implausibly short route even with good Kyoto pins", async () => {
    const shrine = { name: "Yasaka", pin: { lon: 135.778387, lat: 35.003485, source: "auto" as const } };
    const temple = { name: "Kodai-ji", pin: { lon: 135.781354, lat: 35.000323, source: "auto" as const } };
    mock.mockResolvedValueOnce(summary(60, 46));
    expect(await routeTravel(shrine, temple, "walk", signal)).toBeNull();
  });

  it("rejects a detour summary too short to reach its intermediate pin", async () => {
    const gate = (lon: number) => ({ name: "Gate", pin: { lon, lat: 41, source: "search" as const } });
    mock.mockResolvedValueOnce(summary(300, 500)).mockResolvedValueOnce(summary(600, 950));
    expect(await compareDetour(gate(-8), gate(-8.05), gate(-8.005), "walk", signal)).toBeNull();
  });

  it("does not reschedule a Kyoto walk on a large detour contradicted by the local pedestrian network", async () => {
    const shrine = { name: "Yasaka", pin: { lon: 135.778387, lat: 35.003485, source: "auto" as const } };
    const pagoda = { name: "Pagoda", pin: { lon: 135.779249, lat: 34.998556, source: "auto" as const } };
    mock.mockResolvedValueOnce(summary(2040, 2795)).mockResolvedValueOnce(summary(780, 910))
      .mockResolvedValueOnce(summary(720, 2795));
    expect(await routeTravel(shrine, pagoda, "walk", signal)).toBeNull();
    expect(await routeTravel(shrine, pagoda, "walk", signal)).toMatchObject({ minutes: 13 });
    expect(await routeTravel(shrine, pagoda, "drive", signal)).toMatchObject({ minutes: 12 });
  });

  it("distinguishes duplicate names with different pins and rejects a detour through its endpoint", async () => {
    const gate = (lon: number) => ({ name: "Gate", pin: { lon, lat: 41, source: "search" as const } });
    mock.mockResolvedValueOnce(summary(300, 500)).mockResolvedValueOnce(summary(900, 1200));
    expect(await compareDetour(gate(-8), gate(-8.009), gate(-8), "walk", signal)).toBeNull();
    expect(mock).not.toHaveBeenCalled();
    expect(await compareDetour(gate(-8), gate(-8.009), gate(-8.005), "walk", signal))
      .toMatchObject({ via: { minutes: 15, km: 1.2 } });
    expect(mock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(mock.mock.calls[1][1]?.body)).features).toMatchObject([
      { geometry: { coordinates: [-8, 41] } }, { geometry: { coordinates: [-8.009, 41] } },
      { geometry: { coordinates: [-8.005, 41] } },
    ]);
  });

  it.each([["walk", "walking"], ["drive", "driving"]] as const)(
    "compares direct and via routes by %s under one deadline", async (mode, travelMode) => {
      mock.mockResolvedValueOnce(geocode(-8.61)).mockResolvedValueOnce(geocode(-8.625))
        .mockResolvedValueOnce(geocode(-8.62)).mockResolvedValueOnce(summary(600, 950))
        .mockResolvedValueOnce(summary(1081, 1820));
      expect(await compareDetour(from, via, to, mode, signal)).toEqual({
        direct: { minutes: 10, km: 0.95 }, via: { minutes: 19, km: 1.82 },
      });
      const calls = mock.mock.calls;
      expect(calls).toHaveLength(5);
      expect(new Set(calls.map(([, init]) => init?.signal)).size).toBe(1);
      expect(calls.every(([, init]) => init?.cache === "no-store")).toBe(true);
      const feature = (lon: number, pointIndex: number, pointType = "waypoint") => ({
        geometry: { coordinates: [lon, 41] }, properties: { pointIndex, pointType },
      });
      const options = { travelMode, routeOutputOptions: ["routeSummary"] };
      expect(JSON.parse(String(calls[3][1]?.body))).toMatchObject({
        ...options, features: [feature(-8.61, 0), feature(-8.62, 1)],
      });
      expect(JSON.parse(String(calls[4][1]?.body))).toMatchObject({
        ...options, features: [feature(-8.61, 0), feature(-8.625, 1, "viaWaypoint"), feature(-8.62, 2)],
      });
    },
  );

  it("rejects absent or repeated locations before any lookup", async () => {
    expect(await compareDetour(from, { name: " " }, to, "walk", signal)).toBeNull();
    expect(await compareDetour(from, { name: "Station", address: "PORTO" }, to, "walk", signal)).toBeNull();
    expect(await compareDetour(from, via, from, "walk", signal)).toBeNull();
    expect(mock).not.toHaveBeenCalled();
  });

  it.each([null, -8.61, -8.65])("rejects unresolved or coincident stops (%s)", async lon => {
    mock.mockResolvedValueOnce(geocode(-8.61))
      .mockResolvedValueOnce(lon ? geocode(lon) : Response.json({ features: [] }))
      .mockResolvedValueOnce(geocode(-8.65));
    expect(await compareDetour(from, via, to, "walk", signal)).toBeNull();
    expect(mock).toHaveBeenCalledTimes(3);
  });

  it.each(["direct", "via", "cancel"])("discards partial results after %s failure", async fault => {
    const abort = new AbortController();
    mock.mockResolvedValueOnce(geocode(-8.61)).mockResolvedValueOnce(geocode(-8.67))
      .mockResolvedValueOnce(geocode(-8.65))
      .mockResolvedValueOnce(fault === "direct" ? new Response(null, { status: 429 }) : summary(300, 450))
      .mockImplementationOnce(async () => {
        if (fault === "cancel") abort.abort();
        return summary(450, fault === "via" ? 0 : 650);
      });
    expect(await compareDetour(from, via, to, "drive", abort.signal)).toBeNull();
  });
});

describe("Azure Maps weather", () => {
  it.each([
    ["Mount Mary Road, Bandra West, Mumbai", "Mumbai"],
    ["Apollo Bandar, Colaba, Mumbai, Maharashtra 400001, India", "Mumbai, Maharashtra, India"],
  ])("uses a verified city forecast for an ambiguous address in %s", async (address, query) => {
    const city = { locality: "Mumbai", countryRegion: { name: "India" } };
    mock.mockResolvedValueOnce(Response.json({ features: [
      point(72.81, { type: "Airport", address: city }), point(72.88, { type: "Neighborhood", address: city }),
    ] })).mockResolvedValueOnce(Response.json({ features: [point(72.84, { type: "PopulatedPlace", address: city })] }))
      .mockResolvedValueOnce(Response.json({ forecasts: [daily("2027-05-16")] }));
    const days = [{ date: "2027-05-16", stops: [{ name: "Museum", address }] }];
    const report = await tripWeather(days, signal);
    expect(report.weather).toEqual([{ day: 0, location: "Mumbai, India", forecast: "Showers · 7–14°C" }]);
    expect(new URL(String(mock.mock.calls[1][0])).searchParams.get("query")).toBe(query);
    expect(new URL(String(mock.mock.calls[2][0])).searchParams.get("query")).toBe("41,72.84");
  });

  it("does not use a different city or a landmark as the fallback forecast", async () => {
    for (const [type, locality] of [["PopulatedPlace", "Pune"], ["Airport", "Mumbai"]]) {
      mock.mockResolvedValueOnce(Response.json({ features: [] })).mockResolvedValueOnce(Response.json({
        features: [point(72.83, { type, address: { locality } })],
      }));
      const stops = [{ name: "Museum", address: "Bandra West, Mumbai" }];
      const result = await tripWeather([{ date: "2027-05-16", stops }], signal);
      expect(result.weather).toEqual([]);
      expect(result.weatherNotice).toMatch(/pin|address/);
      expect(mock).toHaveBeenCalledTimes(2);
      mock.mockReset();
    }
  });

  it("can check the forecast at a saved pin without geocoding a free-form stop name", async () => {
    mock.mockResolvedValueOnce(Response.json({ forecasts: [daily("2027-05-16T07:00:00+01:00")] }));
    const stops = [{ name: "Beach", pin: { lon: -8, lat: 41, source: "manual" as const } }];
    const results = await tripWeather([{ date: "2027-05-16", stops }], signal);
    expect(results.weather).toEqual([{ day: 0, location: "Beach", forecast: "Showers · 7–14°C" }]);
    expect(mock).toHaveBeenCalledTimes(1);
    expect(new URL(String(mock.mock.calls[0][0])).searchParams.get("query")).toBe("41,-8");
  });

  it("matches the forecast's local date, reuses a lookup and preserves original day indexes", async () => {
    mock.mockResolvedValueOnce(geocode(-8)).mockResolvedValueOnce(Response.json({
      forecasts: [daily("2027-05-16T07:00:00+09:00")],
    }));
    const results = await tripWeather([
      { date: "2027-04-12", stops: [from] },
      { date: "2027-05-15", stops: [from] },
      { date: "2027-05-16", stops: [from] },
      { date: "2027-05-17", stops: [] },
      { date: "2027-08-01", stops: [to] },
    ], signal);
    expect(results.weather).toEqual([{ day: 2, location: "Porto, Portugal", forecast: "Showers · 7–14°C" }]);
    expect(mock).toHaveBeenCalledTimes(2);
    const params = new URL(String(mock.mock.calls[1][0])).searchParams;
    expect(params.get("query")).toBe("41,-8");
    expect(params.get("duration")).toBe("5");
  });

  it("looks up every eligible day and preserves partial results after a service failure", async () => {
    const days = Array.from({ length: 6 }, (_, i) => ({
      date: "2027-05-" + (15 + i),
      stops: [{ name: "Stop " + i }],
    }));
    mock.mockImplementation(async url => {
      const { pathname, searchParams } = new URL(String(url));
      if (pathname === "/geocode") return geocode(Number(searchParams.get("query")!.slice(-1)));
      const index = Number(searchParams.get("query")!.split(",")[1]);
      if (index === 1) throw new Error("offline");
      return Response.json({ forecasts: [daily(days[index].date)] });
    });
    const results = await tripWeather(days, signal);
    expect(results.weather.map(r => r.day)).toEqual([0, 2, 3, 4, 5]);
    expect(results.weatherNotice).toMatch(/unavailable.*16 May/);
    expect(mock).toHaveBeenCalledTimes(12);
  });

  it("checks 27–30 December in Mumbai after local midnight using one ten-day request", async () => {
    vi.setSystemTime(new Date("2026-12-21T20:00Z")); // Already Dec 22 in Mumbai, but Azure starts on Dec 21.
    const pin = { lat: 18.923948, lon: 72.832505, source: "search" as const };
    const days = Array.from({ length: 4 }, (_, i) => ({
      date: "2026-12-" + (27 + i),
      stops: [{ name: "Breakfast", address: "Colaba" }, { name: "Hotel " + i, pin }],
    }));
    mock.mockResolvedValueOnce(Response.json({
      forecasts: Array.from({ length: 10 }, (_, i) => ({
        ...daily("2026-12-" + (21 + i) + "T07:00:00+05:30"), day: { iconPhrase: "Weather on " + (21 + i) },
      })),
    }));
    expect(await tripWeather(days, signal)).toEqual({
      weather: days.map((_, day) => ({ day, location: "Hotel " + day, forecast: "Weather on " + (27 + day) + " · 7–14°C" })),
    });
    expect(mock).toHaveBeenCalledOnce();
    const params = new URL(String(mock.mock.calls[0][0])).searchParams;
    expect(params.get("duration")).toBe("10");
    expect(params.get("query")).toBe("18.923948,72.832505");
  });

  it.each([
    ["2027-05-15", "1"], ["2027-05-19", "5"], ["2027-05-24", "10"], ["2027-05-29", "15"],
    ["2027-06-08", "25"], ["2027-06-28", "45"],
  ])("requests the right window for %s even if the trip lasts only one day", async (date, duration) => {
    vi.setSystemTime(new Date("2027-05-15T16:00Z"));
    mock.mockResolvedValueOnce(geocode(-8)).mockResolvedValueOnce(Response.json({ forecasts: [daily(date)] }));
    expect((await tripWeather([{ date, stops: [from] }], signal)).weather).toHaveLength(1);
    expect(new URL(String(mock.mock.calls[1][0])).searchParams.get("duration")).toBe(duration);
  });

  it("widens the request once if a lagging feed starts one day earlier", async () => {
    vi.setSystemTime(new Date("2027-05-15T14:00Z"));
    const first = Array.from({ length: 5 }, (_, i) => daily("2027-05-" + (14 + i)));
    mock.mockResolvedValueOnce(geocode(-8))
      .mockResolvedValueOnce(Response.json({ forecasts: first }))
      .mockResolvedValueOnce(Response.json({ forecasts: [...first, daily("2027-05-19")] }));
    const result = await tripWeather([{ date: "2027-05-19", stops: [from] }], signal);
    expect(result.weather).toHaveLength(1);
    expect(mock.mock.calls.slice(1).map(([url]) => new URL(String(url)).searchParams.get("duration"))).toEqual(["5", "10"]);
  });

  it("uses the actual local forecast horizon at the date line", async () => {
    vi.setSystemTime(new Date("2027-05-15T17:00Z")); // May 16 already possible, but not in Porto.
    mock.mockResolvedValueOnce(geocode(-8)).mockResolvedValueOnce(Response.json({
      forecasts: Array.from({ length: 45 }, (_, i) => daily(new Date(Date.UTC(2027, 4, 15 + i)).toISOString())),
    }));
    const result = await tripWeather([{ date: "2027-06-29", stops: [from] }], signal);
    expect(result.weather).toEqual([]);
    expect(result.weatherNotice).toMatch(/45 days.*29 Jun.*16 May/);
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it("limits parallel requests, preserves day order and stops starting calls after cancellation", async () => {
    const days = Array.from({ length: 8 }, (_, i) => ({
      date: "2027-05-" + (15 + i), stops: [{ name: "Beach", pin: { lon: i, lat: 41, source: "manual" as const } }],
    }));
    let active = 0;
    let peak = 0;
    mock.mockImplementation(async url => {
      peak = Math.max(peak, ++active);
      const index = Number(new URL(String(url)).searchParams.get("query")!.split(",")[1]);
      await new Promise(resolve => setTimeout(resolve, index === 0 ? 15 : 1));
      active--;
      return Response.json({ forecasts: [daily(days[index].date)] });
    });
    const result = await tripWeather(days, signal);
    expect(result.weather.map(f => f.day)).toEqual(days.map((_, i) => i));
    expect(peak).toBe(2);
    const controller = new AbortController();
    const pending = tripWeather(days, controller.signal);
    controller.abort();
    expect((await pending).weather).toEqual([]);
    expect(mock).toHaveBeenCalledTimes(days.length + 2);
  });

  it("explains when forecasts will be available and skips out-of-range dates", async () => {
    const early = await tripWeather([{ date: "2027-07-01", stops: [from] }], signal);
    expect(early.weather).toEqual([]);
    expect(early.weatherNotice).toMatch(/45 days.*18 May/);
    expect(early.weatherNotice).not.toMatch(/address|location/i);
    const past = await tripWeather([{ date: "2027-04-01", stops: [from] }], signal);
    expect(past.weatherNotice).toMatch(/past/);
    expect(mock).not.toHaveBeenCalled();
  });

  it("distinguishes an unresolved location from a failed geocode request", async () => {
    mock.mockResolvedValueOnce(Response.json({ features: [] })).mockResolvedValueOnce(new Response(null, { status: 503 }));
    const days = [{ date: "2027-05-15", stops: [from] }];
    expect((await tripWeather(days, signal)).weatherNotice).toMatch(/pin|address/);
    expect((await tripWeather(days, signal)).weatherNotice).toMatch(/unavailable/);
  });

  it("keeps valid days when another forecast is malformed or still outside local coverage", async () => {
    mock.mockResolvedValueOnce(geocode(-8)).mockResolvedValueOnce(Response.json({
      forecasts: [{ date: "2027-06-27" }, daily("2027-06-28T00:00:00+14:00")],
    }));
    vi.setSystemTime(new Date("2027-05-15T17:00Z"));
    const result = await tripWeather(["2027-06-27", "2027-06-28", "2027-06-29"].map(date => ({ date, stops: [from] })), signal);
    expect(result.weather.map(item => item.day)).toEqual([1]);
    expect(result.weatherNotice).toMatch(/27 Jun/);
    expect(result.weatherNotice).toMatch(/29 Jun/);
    expect(mock).toHaveBeenCalledTimes(2);
  });
});

it("makes no requests without credentials or after caller cancellation", async () => {
  const days = [{ date: "2027-05-15", stops: [from] }];
  expect(await routeTravel(from, to, "walk", AbortSignal.abort())).toBeNull();
  expect(await compareDetour(from, { name: "Garden" }, to, "walk", AbortSignal.abort())).toBeNull();
  expect((await tripWeather(days, AbortSignal.abort())).weather).toEqual([]);
  vi.stubEnv("AZURE_MAPS_KEY", undefined);
  expect(await routeTravel(from, to, "drive", signal)).toBeNull();
  expect(await compareDetour(from, { name: "Garden" }, to, "drive", signal)).toBeNull();
  expect((await tripWeather(days, signal)).weatherNotice).toMatch(/unavailable/);
  expect(mock).not.toHaveBeenCalled();
});
