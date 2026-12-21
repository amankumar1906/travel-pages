import { afterEach, expect, it, vi } from "vitest";
import { buildTrip } from "@itinerary/schema";
import { deleteTrip, saveReview, saveTrip } from "./api";
import { emptyThread } from "./conversation";

afterEach(() => vi.unstubAllGlobals());

const id = "5d02c88c-44e6-449b-a415-e9dedd5c9cf6";

it("sends a versioned DELETE without a body and accepts only a 204", async () => {
  const version = "2027-01-01T00:00:00.000Z";
  const upstream = vi.fn<(target: string, init: RequestInit) => Promise<Response>>()
    .mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", upstream);
  await deleteTrip(id, version);
  const [target, sent] = upstream.mock.calls[0];
  expect(target).toContain("/api/trips/" + id);
  expect(sent.method).toBe("DELETE");
  expect(sent.body).toBeUndefined();
  expect(new Headers(sent.headers).get("x-trip-version")).toBe(version);
  expect(new Headers(sent.headers).has("content-type")).toBe(false);
  for (const status of [200, 409, 404]) {
    upstream.mockResolvedValueOnce(Response.json({}, { status }));
    await expect(deleteTrip(id, version)).rejects.toMatchObject({ status });
  }
  expect(upstream).toHaveBeenCalledTimes(4);
});

it("sends pin support for editor and Travelbot writes without claiming it for older tabs", async () => {
  const trip = buildTrip("Weekend", "2027-05-15", "2027-05-16");
  const version = "2027-01-01T00:00:00.000Z";
  const headers: Headers[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    headers.push(new Headers(init.headers));
    return Response.json({ id: "example", trip, updatedAt: version });
  });

  await saveTrip("example", trip, { version });
  await saveReview("example", version, emptyThread(), trip);
  await fetch("/api/trips/example", { method: "PUT", body: JSON.stringify(trip) });
  expect(headers.map(h => h.get("x-trip-pins"))).toEqual(["1", "1", null]);
  expect(headers[0].get("x-trip-version")).toBe(version);
});
