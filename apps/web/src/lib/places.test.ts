import { afterEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/places/route";
import { resolvePlace } from "./place-search";
import { findMissingPins } from "./places";

vi.mock("./place-search", () => ({ resolvePlace: vi.fn() }));
const resolve = vi.mocked(resolvePlace);
const pin = { lon: -118.24966, lat: 34.055509, source: "auto" };
const venue = { name: "Walt Disney Concert Hall", address: "111 S Grand Ave, Los Angeles" };
const signal = new AbortController().signal;
const batch = (places: unknown[]) => POST(new Request("https://test.invalid/api/places", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ places }),
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resolve.mockReset();
});

it("reuses exact matches and returns pins in order without guessing ambiguous locations", async () => {
  resolve.mockResolvedValueOnce(pin).mockResolvedValueOnce(null);
  const result = await batch([venue, { name: "Beach" }, venue]);
  expect(result.status).toBe(200);
  expect(result.headers.get("cache-control")).toBe("no-store");
  expect(await result.json()).toEqual({ pins: [pin, null, pin] });
  expect(resolve).toHaveBeenCalledTimes(2);
});

it("rejects extra data and bounds anonymous map work by number of stops", async () => {
  vi.spyOn(Date, "now").mockReturnValue(180_000);
  expect((await batch([])).status).toBe(400);
  expect((await batch(Array(13).fill(venue))).status).toBe(400);
  expect((await batch([{ ...venue, notes: "Private booking" }])).status).toBe(400);
  expect(resolve).not.toHaveBeenCalled();
  resolve.mockResolvedValue(null);
  for (const n of [12, 12, 6]) expect((await batch(Array(n).fill(venue))).status).toBe(200);
  expect((await batch([venue])).status).toBe(429);
  expect(resolve).toHaveBeenCalledTimes(3);
});

it("only sends public location fields and rejects truncated or invalid lookup responses", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ pins: [pin] }))
    .mockResolvedValueOnce(Response.json({ pins: [] }))
    .mockResolvedValueOnce(Response.json({ pins: [{ ...pin, lat: 95 }] }));
  vi.stubGlobal("fetch", fetch);
  const place = { ...venue, notes: "Reservation code", time: "09:00", pin };
  expect(await findMissingPins([place], signal)).toEqual([pin]);
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ places: [venue] });
  await expect(findMissingPins([venue], signal)).rejects.toThrow(/check those places/);
  await expect(findMissingPins([venue], signal)).rejects.toThrow(/check those places/);
});
