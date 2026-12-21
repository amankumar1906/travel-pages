import { afterEach, expect, it, vi } from "vitest";
import { findMissingPins } from "./places";

afterEach(() => vi.unstubAllGlobals());

const pin = { lon: -118.24966, lat: 34.055509, source: "auto" };
const venue = { name: "Walt Disney Concert Hall", address: "111 S Grand Ave, Los Angeles" };
const signal = new AbortController().signal;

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
