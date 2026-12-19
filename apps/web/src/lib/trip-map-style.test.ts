import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Map as LibreMap } from "maplibre-gl";
import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { GET } from "../app/api/trip-map/[...path]/route";
import { attachAttribution, tripMapStyle } from "./trip-map-style";

const mock = vi.fn<typeof fetch>();
const origin = "https://travel.example";
const tile = "tile/16/57484/25965";

function get(path: string, site = "same-origin") {
  const request = new Request(origin + "/api/trip-map/" + path, { headers: { "sec-fetch-site": site } });
  return GET(request, { params: Promise.resolve({ path: path.split("?")[0].split("/") }) });
}

beforeEach(() => {
  vi.stubEnv("AZURE_MAPS_KEY", "test-key");
  vi.stubGlobal("fetch", mock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  mock.mockReset();
});

describe("Play trip basemap", () => {
  it("accepts the lighting palette as a single valid style that starts in daylight", () => {
    const style = tripMapStyle(origin);
    expect(validateStyleMin(style).map(error => error.message)).toEqual([]);
    expect(style.state?.night.default).toBe(0);
  });
  it("uses a same-origin vector source and local text glyphs", () => {
    const style = tripMapStyle(origin);
    expect(style.sources.atlas).toMatchObject({
      type: "vector", tiles: [origin + "/api/trip-map/tile/{z}/{x}/{y}"], maxzoom: 16,
    });
    expect(style.sources.satellite).toMatchObject({
      type: "raster", tiles: [origin + "/api/trip-map/imagery/{z}/{x}/{y}"], maxzoom: 5,
    });
    expect(style.layers.find(l => l.id === "earth")).toMatchObject({ maxzoom: 7 });
    expect(style.glyphs).toBeUndefined();
    expect(style.projection?.type).toBe("globe");
  });

  it("limits satellite imagery to the distant view and requests its dedicated credits", async () => {
    mock.mockResolvedValueOnce(new Response(new Uint8Array([255, 216, 255])))
      .mockResolvedValueOnce(Response.json({ copyrights: ["&copy;2026 EarthStar Geographics"] }));
    expect((await get("imagery/6/0/0")).status).toBe(400);
    expect((await get("imagery-attribution/6/-180,-90,180,90")).status).toBe(400);
    expect((await get("imagery/5/28/12")).headers.get("content-type")).toBe("image/jpeg");
    const credits = await get("imagery-attribution/5/-180,-90,180,90");
    expect(await credits.json()).toEqual(["©2026 EarthStar Geographics"]);
    expect(mock).toHaveBeenCalledTimes(2);
    for (const [url] of mock.mock.calls) {
      expect(new URL(String(url)).searchParams.get("tilesetId")).toBe("microsoft.imagery");
    }
  });

  it("retries a transient error only once and does not retry rate limits", async () => {
    mock.mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(new Response("tile"));
    expect(await (await get(tile)).text()).toBe("tile");
    expect(mock).toHaveBeenCalledTimes(2);
    mock.mockRejectedValue(new TypeError("Network failure"));
    expect((await get(tile)).status).toBe(502);
    expect(mock).toHaveBeenCalledTimes(4);
    mock.mockResolvedValueOnce(new Response(null, { status: 429 }));
    expect((await get(tile)).status).toBe(429);
    expect(mock).toHaveBeenCalledTimes(5);
  });

  it("drops obsolete requests canceled during a camera move", async () => {
    const controller = new AbortController();
    const request = new Request(origin + "/api/trip-map/" + tile, { signal: controller.signal });
    mock.mockImplementation(async () => {
      controller.abort();
      throw new Error("Client left");
    });
    const result = await GET(request, { params: Promise.resolve({ path: tile.split("/") }) });
    expect(result.status).toBe(499);
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it("returns the tile without exposing credentials or upstream response headers", async () => {
    mock.mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), {
      headers: { "Cache-Control": "public, max-age=180", "Set-Cookie": "private=1" },
    }));
    const response = await get(tile);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, max-age=180");
    expect(response.headers.has("set-cookie")).toBe(false);
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([1, 2, 3]);
    const [url, init] = mock.mock.calls[0];
    expect(String(url)).toContain("https://atlas.microsoft.com/map/tile?");
    expect(String(url)).not.toContain("test-key");
    expect(new Headers(init?.headers).get("subscription-key")).toBe("test-key");
    expect(init?.redirect).toBe("error");
  });

  it("rejects unbounded coordinates, extra arguments and hotlinking before contacting Azure", async () => {
    for (const path of ["tile/17/1/0", "tile/1/-1/0", "tile/9/512/0", "tile/1/1/0/1", tile + "?x=2",
      "maps/key", "attribution/1/-181,0,10,5", "attribution/1/80,80,-80,90"]) {
      expect((await get(path)).status).toBe(400);
    }
    expect((await get(tile, "cross-site")).status).toBe(403);
    vi.stubEnv("AZURE_MAPS_KEY", "");
    expect((await get(tile)).status).toBe(503);
    expect(mock).not.toHaveBeenCalled();
  });

  it("keeps upstream errors private and avoids caching failures", async () => {
    mock.mockResolvedValue(new Response("private", { status: 401 }));
    const response = await get(tile);
    expect(response.status).toBe(502);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe("");
  });

  it("extracts only copyright text from the Azure response", async () => {
    mock.mockResolvedValue(Response.json({ copyrights: ['<a data-key="test">&copy;2026 Zenrin</a>'] }));
    const res = await get("attribution/16/135.75,34.91,135.9,35.1");
    expect(await res.json()).toEqual(["©2026 Zenrin"]);
  });

  it("coalesces camera frames, handles the dateline, and never polls an idle or closed map", async () => {
    vi.useFakeTimers();
    mock.mockImplementation(async () => Response.json(["©2026 Zenrin"]));
    const listeners = new Map<string, () => void>();
    let west = 135;
    const map = {
      on: (event: string, listener: () => void) => listeners.set(event, listener),
      off: (event: string) => listeners.delete(event),
      getZoom: () => 9,
      getBounds: () => ({
        getWest: () => west, getEast: () => west + 2, getSouth: () => 33, getNorth: () => 35,
      }),
    } as unknown as LibreMap;
    const element = { textContent: "" } as HTMLElement;
    const detach = attachAttribution(map, element);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(mock).toHaveBeenCalledTimes(1);
    expect(element.textContent).toBe("Azure Maps · ©2026 Zenrin");
    west = 179;
    for (let i = 0; i < 60; i++) listeners.get("moveend")!();
    await vi.advanceTimersByTimeAsync(1000);
    expect(mock).toHaveBeenCalledTimes(3);
    expect(element.textContent).toBe("Azure Maps · ©2026 Zenrin");
    listeners.get("resize")!();
    await vi.advanceTimersByTimeAsync(1000);
    expect(mock).toHaveBeenCalledTimes(3);
    west = 30;
    listeners.get("moveend")!();
    detach();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(listeners.size).toBe(0);
    expect(mock).toHaveBeenCalledTimes(3);
  });
});
