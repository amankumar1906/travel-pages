import { afterEach, expect, it, vi } from "vitest";
import { buildTrip } from "@itinerary/schema";
import { PUT } from "../app/api/trips/[[...path]]/route";
import { saveReview, saveTrip } from "./api";
import { emptyThread } from "./conversation";

afterEach(() => vi.unstubAllGlobals());

it("forwards pin support for editor and Travelbot writes without claiming it for older tabs", async () => {
  const trip = buildTrip("Weekend", "2027-05-15", "2027-05-16");
  const version = "2027-01-01T00:00:00.000Z";
  const headers: Headers[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.startsWith("/api/trips/")) {
      const request = new Request("https://travel.example" + url, init);
      return PUT(request, { params: Promise.resolve({ path: url.slice("/api/trips/".length).split("/") }) });
    }
    headers.push(new Headers(init.headers));
    return Response.json({ id: "example", trip, updatedAt: version });
  });

  await saveTrip("example", trip, { version });
  await saveReview("example", version, emptyThread(), trip);
  await fetch("/api/trips/example", { method: "PUT", body: JSON.stringify(trip) });
  expect(headers.map(h => h.get("x-trip-pins"))).toEqual(["1", "1", null]);
  expect(headers[0].get("x-trip-version")).toBe(version);
});
