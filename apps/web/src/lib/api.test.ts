import { afterEach, expect, it, vi } from "vitest";
import { buildTrip } from "@itinerary/schema";
import { DELETE, PUT } from "../app/api/trips/[[...path]]/route";
import { deleteTrip, saveReview, saveTrip } from "./api";
import { emptyThread } from "./conversation";

afterEach(() => vi.unstubAllGlobals());

const id = "5d02c88c-44e6-449b-a415-e9dedd5c9cf6";
const ctx = { params: Promise.resolve({ path: [id] }) };

it("forwards a versioned DELETE without a body and accepts only a 204", async () => {
  const version = "2027-01-01T00:00:00.000Z";
  const upstream = vi.fn<(target: string, init: RequestInit) => Promise<Response>>()
    .mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    if (url.startsWith("/api/trips/")) {
      const request = new Request("https://travel.example" + url, init);
      request.headers.set("origin", "https://travel.example");
      return DELETE(request, ctx);
    }
    return upstream(url, init);
  });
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

it("rejects cross-site and nonempty deletions before forwarding", async () => {
  const upstream = vi.fn();
  vi.stubGlobal("fetch", upstream);
  const send = (init: RequestInit) => DELETE(new Request("https://travel.example/api/trips/" + id, {
    method: "DELETE", ...init,
  }), ctx);
  expect((await send({ headers: { Origin: "https://elsewhere.example" } })).status).toBe(403);
  expect((await send({ headers: { "Sec-Fetch-Site": "cross-site" } })).status).toBe(403);
  expect((await send({ body: "{}" })).status).toBe(400);
  expect(upstream).not.toHaveBeenCalled();
});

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
