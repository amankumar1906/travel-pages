import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../routes/places.ts";
import { resolvePlace } from "./place-search.ts";

const mock = vi.fn<typeof fetch>();
const point = { lat: 35.68, lon: 139.76 };
const signal = new AbortController().signal;
const station = { query: "Tokyo Station", context: "Shibuya, Tokyo, Japan", near: point };

function feature(name: string, type = "RailwayStation", lon = point.lon, confidence = "High") {
  return {
    geometry: { type: "Point", coordinates: [lon, point.lat] },
    properties: { type, confidence, address: { formattedAddress: name } },
  };
}
function poi(name: string, lon: number) {
  return {
    type: "POI", poi: { name, phone: "hidden", url: "not displayed" },
    address: { freeformAddress: "Main Street, Tokyo", country: "Japan" }, position: { lat: point.lat, lon },
  };
}
function post(data: unknown, headers?: Record<string, string>) {
  return POST(new Request("https://test.invalid/api/places", {
    method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(data),
  }));
}
function maps(features: unknown[], results: unknown[] = []) {
  mock.mockResolvedValueOnce(Response.json({ features })).mockResolvedValueOnce(Response.json({ results }));
}

beforeEach(() => {
  vi.stubGlobal("fetch", mock);
  vi.stubEnv("AZURE_MAPS_KEY", "test-maps-key");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  mock.mockReset();
});

describe("editor place search", () => {
  it("prefers exact matches, drops duplicates and sends only location hints", async () => {
    maps([feature("Tokyo Station, Japan")], [
      poi("Tokyo Station Cafe", 139.77), poi("Tokyo Station", 139.7601),
      poi("Tokyo Station", 153.6), poi("Unrelated", 139.76),
    ]);
    const response = await post(station);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ results: [
      { ...point, name: "Tokyo Station", address: "Tokyo Station, Japan" },
      { ...point, lon: 139.77, name: "Tokyo Station Cafe", address: "Main Street, Tokyo, Japan" },
    ] });
    expect(mock).toHaveBeenCalledTimes(2);
    const [geo, fuzzy] = mock.mock.calls.map(([url]) => new URL(String(url)));
    expect(geo.searchParams.get("query")).toBe("Tokyo Station, Tokyo, Japan");
    expect(geo.searchParams.get("coordinates")).toBe("139.76,35.68");
    expect(fuzzy.searchParams.get("typeahead")).toBe("true");
    for (const [url, init] of mock.mock.calls) {
      expect(String(url)).not.toContain("test-maps-key");
      expect(new Headers(init?.headers).get("subscription-key")).toBe("test-maps-key");
      expect(init).toMatchObject({ cache: "no-store", redirect: "error" });
    }
  });

  it("returns a city as a map center only, rejecting low confidence and distant businesses", async () => {
    maps([feature("Tokyo, Japan", "PopulatedPlace"), feature("Tokyo Airport", "Airport", 139, "Low")],
      [poi("Tokyo", 5), poi("Tokyo", 230)]);
    expect(await (await post({ query: "Tokyo" })).json()).toEqual({ results: [], center: point });
  });

  it("allows a destination change and neither sends the previous street nor trusts the wrong zip", async () => {
    maps([
      feature("400 Broad St, Seattle, WA 98104", "Address", -122.3),
      feature("410 Broad St, Seattle, WA 98109", "Address", -122.3),
    ]);
    const response = await post({ query: "400 Broad St, Seattle, WA 98109", context: "25 Private Street, London", near: point });
    expect(await response.json()).toEqual({ results: [] });
    expect(mock.mock.calls.every(([url]) => !String(url).includes("Private"))).toBe(true);
    for (const [url] of mock.mock.calls) {
      const params = new URL(String(url)).searchParams;
      expect(params.has("coordinates") || params.has("lat") || params.has("lon")).toBe(false);
    }
  });

  it("uses the city without the previous venue or street number to bias local search", async () => {
    maps([feature("Tokyo Station, Japan")]);
    const response = await post({ query: "Tokyo Station", context: "55 Private Street, Tokyo" });
    expect((await response.json()).results).toHaveLength(1);
    for (const [url] of mock.mock.calls) {
      expect(new URL(String(url)).searchParams.get("query")).toBe("Tokyo Station, Tokyo");
    }
  });

  it("never returns a street without a building number as an exact address", async () => {
    maps([feature("Broad St, Seattle, WA", "Address", -122.3)]);
    expect(await (await post({ query: "Broad St, Seattle" })).json()).toEqual({ results: [] });
  });

  it("supports partial business names when geocoding fails and bounds results", async () => {
    mock.mockRejectedValueOnce(new Error("private failure")).mockResolvedValueOnce(Response.json({
      results: Array.from({ length: 9 }, (_, i) => poi("Market " + i, 139.76 + i / 100)),
    }));
    const { results } = await (await post({ query: "Mark", near: point })).json();
    expect(results).toHaveLength(5);
    expect(results[0]).toEqual({ name: "Market 0", address: "Main Street, Tokyo, Japan", ...point });
  });

  it("does not expose provider failures or unavailable credentials", async () => {
    vi.stubEnv("AZURE_MAPS_KEY", "");
    expect((await post(station)).status).toBe(503);
    expect(mock).not.toHaveBeenCalled();
    vi.stubEnv("AZURE_MAPS_KEY", "test-maps-key");
    mock.mockRejectedValue(new Error("private failure"));
    const failed = await post(station);
    expect(failed.status).toBe(503);
    expect(await failed.text()).not.toContain("private failure");
  });

  it("rejects malformed, oversized and cross-site queries before calling Maps", async () => {
    expect((await post(station, { Origin: "https://other.invalid" })).status).toBe(403);
    expect((await post(station, { "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
    expect((await post(station, { "Content-Type": "text/plain" })).status).toBe(415);
    for (const input of [{ query: "a" }, { query: " ".repeat(4096) + "Tokyo" },
      { ...station, near: { lat: 91, lon: 100 } }, { ...station, notes: "private" }]) {
      expect((await post(input)).status).toBe(400);
    }
    expect(mock).not.toHaveBeenCalled();
  });

  it("bounds anonymous typing bursts and releases the budget next minute", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(60_000);
    vi.stubEnv("AZURE_MAPS_KEY", "");
    for (let i = 0; i < 60; i++) expect((await post(station)).status).toBe(503);
    expect((await post(station)).status).toBe(429);
    now.mockReturnValue(120_000);
    expect((await post(station)).status).toBe(503);
  });
});

describe("draft location matching", () => {
  const la = (line: string, locality = "Los Angeles", zip = "90012") => ({
    geometry: { type: "Point", coordinates: [-118.25, 34.05] },
    properties: { type: "Address", confidence: "High", matchCodes: ["Good"], address: {
      formattedAddress: line + ", Downtown Los Angeles, CA " + zip,
      locality, postalCode: zip, adminDistricts: [{ shortName: "CA" }],
    } },
  });
  const market = { name: "Grand Central Market", address: "317 S Broadway, Historic Core, Downtown Los Angeles" };
  const laPoint = { lon: -118.25, lat: 34.05 };
  const query = (index: number) => new URL(String(mock.mock.calls[index][0])).searchParams.get("query");

  const hotel = {
    name: "Abode Bombay",
    address: "Lansdowne House, M. B. Marg, Apollo Bunder, Colaba, Mumbai, Maharashtra 400001, India",
  };
  const colaba = {
    poi: { name: hotel.name }, position: { lat: 18.923948, lon: 72.832505 },
    address: { municipality: "Mumbai", country: "India", postalCode: "400001",
      freeformAddress: "Battery Street, Apollo Bandar, Colaba, Mumbai 400001, Maharashtra" },
  };
  const otherHotel = {
    poi: colaba.poi, position: { lat: 19.101116, lon: 72.845479 },
    address: { municipality: "Mumbai", country: "India", postalCode: "400057",
      freeformAddress: "Hanuman Mandir Road, Navpada, Ville Parle East, Mumbai 400057, Maharashtra" },
  };
  const mumbai = (type: string, formattedAddress: string, locality = "Mumbai") => ({
    geometry: { type: "Point", coordinates: [72.81, 18.89] },
    properties: { type, confidence: "High", address: { locality, formattedAddress } },
  });
  it("uses a postcode hit as a city hint, then matches the hotel's name, municipality and postal code", async () => {
    maps([mumbai("Postcode1", "400001, India")], [otherHotel, colaba]);
    expect(await resolvePlace(hotel, signal)).toEqual(colaba.position);
    expect(query(0)).toBe(hotel.name + ", " + hotel.address);
    expect(query(1)).toBe("Abode Bombay, Mumbai");
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it("uses an explicit district to distinguish branches instead of pinning an unrelated street address", async () => {
    maps([mumbai("Address", "Navy Officers Quarters, 1 Upper Colaba Road, Mumbai 400005")], [otherHotel, colaba]);
    expect(await resolvePlace({ name: hotel.name, address: "Colaba, Mumbai" }, signal)).toEqual(colaba.position);
    expect(query(1)).toBe("Abode Bombay, Mumbai");
  });

  it("recognizes the same city with the postal code appended and keeps the requested country", async () => {
    const area = mumbai("Postcode1", "400001, India");
    const address = { ...area.properties.address, countryRegion: { name: "India" } };
    const place = { name: hotel.name, address: "Colaba, Mumbai 400001, India" };
    maps([{ ...area, properties: { ...area.properties, address } }], [colaba]);
    expect(await resolvePlace(place, signal)).toEqual(colaba.position);
    expect(query(1)).toBe("Abode Bombay, Mumbai");
    maps([{ ...area, properties: { ...area.properties, address } }], [
      { ...colaba, address: { ...colaba.address, country: "Australia" } },
    ]);
    expect(await resolvePlace(place, signal)).toBeNull();
  });

  it("leaves competing branches unpinned when only the city is known", async () => {
    maps([mumbai("PopulatedPlace", "Mumbai, India")], [otherHotel, colaba]);
    expect(await resolvePlace({ name: hotel.name, address: "Mumbai" }, signal)).toBeNull();
  });

  it.each([
    [otherHotel],
    [{ ...colaba, poi: { name: "Abode Bombay Cafe" } }],
    [{ ...colaba, address: { ...colaba.address, municipality: "Delhi" } }],
    [colaba, { ...colaba, position: otherHotel.position }],
  ])("declines wrong or ambiguous businesses even after a postal code match (%#)", async (...businesses) => {
    maps([mumbai("Postcode1", "400001, India")], businesses);
    expect(await resolvePlace(hotel, signal)).toBeNull();
    expect(mock.mock.calls.length).toBeLessThanOrEqual(3);
  });

  it("does not borrow a city from a mismatched geocoder hit", async () => {
    maps([mumbai("Postcode1", "400001, India", "Delhi")], []);
    expect(await resolvePlace(hotel, signal)).toBeNull();
    expect(query(1)).not.toContain("Delhi");
  });

  it("removes district labels from numbered US lookups, keeping the building and city", async () => {
    mock.mockResolvedValueOnce(Response.json({ features: [la("317 S Broadway")] }));
    expect(await resolvePlace(market, signal)).toEqual(laPoint);
    expect(query(0)).toBe("317 S Broadway, Los Angeles");
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it("can disambiguate a downtown address without trusting medium confidence alternatives", async () => {
    const ambiguous = la("111 S Grand Ave");
    ambiguous.properties.confidence = "Medium";
    mock.mockResolvedValueOnce(Response.json({ features: [ambiguous] }))
      .mockResolvedValueOnce(Response.json({ features: [la("111 South Grand Avenue")] }));
    expect(await resolvePlace({ name: "Walt Disney Concert Hall",
      address: "111 S Grand Ave, Bunker Hill, Downtown Los Angeles" }, signal)).toEqual(laPoint);
    expect(query(1)).toBe("111 S Grand Ave, Downtown Los Angeles");
  });

  it("confirms both streets and the city for an exact intersection", async () => {
    mock.mockResolvedValueOnce(Response.json({ features: [la("Vine Street & Hollywood Boulevard")] }));
    expect(await resolvePlace({ name: "Hollywood Walk of Fame at Hollywood and Vine",
      address: "Hollywood Blvd & Vine St, Hollywood, Los Angeles" }, signal)).toEqual(laPoint);
    expect(query(0)).toBe("Hollywood Blvd & Vine St, Los Angeles");
  });

  it("accepts a matching postal city within a larger municipality for an exact address only", async () => {
    const address = "Dell Ave & S Venice Blvd, Venice, CA";
    const result = la("Dell Ave & S Venice Blvd", "Los Angeles", "90291");
    result.properties.address.formattedAddress = address + " 90291";
    mock.mockImplementation(async () => Response.json({ features: [result] }));
    const name = "Canal walk";
    expect(await resolvePlace({ name, address }, signal)).toEqual(laPoint);
    expect(await resolvePlace({ name, address: address.replace("S Venice", "N Venice") }, signal)).toBeNull();
    expect(await resolvePlace({ name, address: address.replace(", CA", ", FL") }, signal)).toBeNull();
    expect(await resolvePlace({ name, address: "Venice, CA" }, signal)).toBeNull();
  });

  it.each(["Hollywood Blvd", "Hollywood Blvd & Argyle Ave", "6017 Hollywood Blvd"])(
    "rejects an unrelated street result for a crossing (%s)", async line => {
      maps([la(line)]);
      expect(await resolvePlace({ name: "Hollywood Walk of Fame",
        address: "Hollywood Blvd & Vine St, Hollywood, Los Angeles" }, signal)).toBeNull();
    },
  );

  it.each(["CA", "CA, USA", "California, United States", "CA 90012-1234, U.S.A."])(
    "preserves a US city on an exact landmark retry with suffix %s", async suffix => {
      maps([]);
      const broad = la("The Broad");
      broad.properties.type = "Museum";
      mock.mockResolvedValueOnce(Response.json({ features: [broad] }));
      expect(await resolvePlace({ name: "The Broad", address: "Bunker Hill, Los Angeles, " + suffix }, signal))
        .toEqual(laPoint);
      expect(query(2)).toBe("The Broad, Los Angeles");
      expect(mock).toHaveBeenCalledTimes(3);
    },
  );

  it.each(["Broadway", "327 S Broadway", "317 N Broadway"])(
    "refuses imprecise or different numbered street matches (%s)", async line => {
      mock.mockImplementation(async () => Response.json({ features: [la(line)] }));
      expect(await resolvePlace(market, signal)).toBeNull();
      expect(mock.mock.calls.length).toBeLessThanOrEqual(3);
    },
  );

  const ueno = { name: "Ueno Park", address: "Uenokoen, Taito, Tokyo" };
  const park = (name = "Ueno Park", locality = "Tokyo", lon = point.lon) => ({
    ...feature(name, "TouristStructure", lon),
    properties: { type: "TouristStructure", confidence: "High", address: { formattedAddress: name + ", Japan", locality } },
  });
  it("can recover one exact landmark in the requested city after a district misses", async () => {
    maps([feature("Taito, Japan", "Neighborhood")]);
    mock.mockResolvedValueOnce(Response.json({ features: [park()] }));
    expect(await resolvePlace(ueno, signal)).toEqual(point);
    const queries = mock.mock.calls.map(([url]) => new URL(String(url)).searchParams.get("query"));
    expect(queries).toEqual(["Ueno Park, Uenokoen, Taito, Tokyo", "Ueno Park, Uenokoen, Taito, Tokyo", "Ueno Park, Tokyo"]);
  });
  it.each([
    ["another city", [park("Ueno Park", "Osaka")]],
    ["a similarly named venue", [park("Ueno Park Hotel")]],
    ["competing matches", [park(), park("Ueno Park", "Tokyo", 139.3)]],
    ["a low-confidence hit", [{ ...park(), properties: { ...park().properties, confidence: "Low" } }]],
    ["a city center", [{ ...park(), properties: { ...park().properties, type: "PopulatedPlace" } }]],
  ])("refuses %s on a city-only retry", async (_, features) => {
    maps([]);
    mock.mockResolvedValueOnce(Response.json({ features }));
    expect(await resolvePlace(ueno, signal)).toBeNull();
    expect(mock).toHaveBeenCalledTimes(3);
  });
  it("uses only precise names and cannot turn a neighborhood into a pin", async () => {
    maps([feature("Tokyo, Japan", "PopulatedPlace")], [poi("Takeshiba Station", 139.75)]);
    mock.mockResolvedValueOnce(Response.json({ features: [feature("Takeshita, Japan", "RailwayStation")] }));
    expect(await resolvePlace({ name: "Takeshita Street", address: "Jingumae 1-chome, Shibuya, Tokyo" }, signal)).toBeNull();
    expect(mock).toHaveBeenCalledTimes(3);
    expect(new URL(String(mock.mock.calls[2][0])).searchParams.get("query")).toBe("Takeshita Street, Tokyo");
  });
  it("accepts a single confident result but rejects competing locations", async () => {
    const a = feature("Tokyo Station, Japan");
    mock.mockResolvedValueOnce(Response.json({ features: [a] }));
    expect(await resolvePlace({ name: "Tokyo Station", address: "Tokyo, Japan" }, signal)).toEqual(point);
    maps([a, feature("Tokyo Station", "RailwayStation", 138.25)]);
    expect(await resolvePlace({ name: "Tokyo Station", address: "Tokyo, Japan" }, signal)).toBeNull();
  });
  it("recognizes the offline Kyoto example and respects cancellation", async () => {
    const stop = { name: "Nishiki Market", address: "Kyoto, Japan" };
    expect(await resolvePlace(stop, signal)).toMatchObject({ lon: expect.any(Number), lat: expect.any(Number) });
    expect(await resolvePlace(stop, AbortSignal.abort())).toBeNull();
    expect(mock).not.toHaveBeenCalled();
  });
});
