import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Map as LibreMap } from "maplibre-gl";
import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { attachAttribution, tripMapStyle } from "./trip-map-style";

const mock = vi.fn<typeof fetch>();
const origin = "https://travel.example";
beforeEach(() => {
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
