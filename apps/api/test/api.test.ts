import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MAX_BODY_BYTES, type StoredTrip, type Trip } from "@itinerary/schema";
import { buildApp } from "../src/app.ts";
import type { Pool } from "../src/db.ts";
import { migrate } from "../src/migrate.ts";
import { PostgresTripStore } from "../src/store.ts";
import { countTrips, resetDatabase, testPool } from "./database.ts";

const LISBON: Trip = {
  title: "Lisbon",
  days: [
    {
      date: "2027-05-15",
      activities: [
        { name: "Lunch", time: "13:00", address: "Market Hall", notes: "Meet outside" },
      ],
    },
    { date: "2027-05-16", activities: [] },
  ],
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let pool: Pool;
let app: FastifyInstance;

const json = (payload: unknown) => ({
  headers: { "content-type": "application/json" },
  payload: typeof payload === "string" ? payload : JSON.stringify(payload),
});

async function create(trip: unknown = LISBON): Promise<StoredTrip> {
  const response = await app.inject({ method: "POST", url: "/api/trips", ...json(trip) });
  expect(response.statusCode).toBe(201);
  return response.json();
}

beforeAll(async () => {
  pool = testPool();
  await resetDatabase(pool);
  await migrate(pool);
  app = buildApp({ store: new PostgresTripStore(pool) });
  await app.ready();
});

beforeEach(async () => {
  await pool.query("TRUNCATE trips CASCADE");
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("POST /api/trips", () => {
  it("stores the trip under an id the database generated", async () => {
    const response = await app.inject({ method: "POST", url: "/api/trips", ...json(LISBON) });

    expect(response.statusCode).toBe(201);
    const stored: StoredTrip = response.json();
    expect(stored.id).toMatch(UUID);
    expect(stored.trip).toEqual(LISBON);
    expect(Number.isNaN(Date.parse(stored.updatedAt))).toBe(false);
    expect(response.headers.location).toBe(`/api/trips/${stored.id}`);
    expect(response.headers["cache-control"]).toBe("no-store");

    const rows = await pool.query("SELECT id, doc FROM trips");
    expect(rows.rows).toEqual([{ id: stored.id, doc: LISBON }]);
  });

  it("ignores an id sent by the client", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/trips",
      ...json({ ...LISBON, id: "11111111-1111-4111-8111-111111111111" }),
    });
    // The schema is strict, so the unknown field is named instead of dropped.
    expect(response.statusCode).toBe(422);
    expect(response.json().issues).toEqual([
      { path: "id", message: '"id" is not a field here. The fields are title, cover and days.' },
    ]);
    expect(await countTrips(pool)).toBe(0);
  });

  it("normalises what it stores", async () => {
    const stored = await create({
      title: "  Porto ",
      days: [{ date: "2027-06-01", activities: [{ name: " Coffee ", time: "9:05", notes: null }] }],
    });
    expect(stored.trip).toEqual({
      title: "Porto",
      days: [{ date: "2027-06-01", activities: [{ name: "Coffee", time: "09:05" }] }],
    });
  });

  it("rejects a body that is not JSON and saves nothing", async () => {
    const response = await app.inject({ method: "POST", url: "/api/trips", ...json('{"title":"Lisbon",') });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      error: "invalid_json",
      message: "The request body is not valid JSON.",
      issues: [{ path: "", message: "The request body is not valid JSON." }],
    });
    expect(await countTrips(pool)).toBe(0);
  });

  it("points to each faulty field and saves nothing", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/trips",
      ...json({
        title: "Lisbon",
        days: [
          { date: "2027-05-15", activities: [{ name: "Lunch", time: "1pm" }, { address: "Nowhere" }] },
          { date: "15 May", activities: [] },
        ],
      }),
    });

    expect(response.statusCode).toBe(422);
    expect(response.json()).toEqual({
      error: "invalid_trip",
      message: "The itinerary is not valid.",
      issues: [
        {
          path: "days[0].activities[0].time",
          message: '"1pm" is not a time. Use 24-hour HH:MM, like 13:00, or leave it out.',
        },
        { path: "days[0].activities[1].name", message: "Add a name for this activity." },
        {
          path: "days[1].date",
          message: '"15 May" is not a calendar date. Write it as YYYY-MM-DD, like 2027-05-15.',
        },
      ],
    });
    expect(await countTrips(pool)).toBe(0);
  });

  it("rejects a body over the size limit", async () => {
    const huge = { ...LISBON, title: "x".repeat(MAX_BODY_BYTES) };
    const response = await app.inject({ method: "POST", url: "/api/trips", ...json(huge) });

    expect(response.statusCode).toBe(413);
    expect(response.json().error).toBe("too_large");
    expect(await countTrips(pool)).toBe(0);
  });

  it("only accepts JSON", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/trips",
      headers: { "content-type": "text/plain" },
      payload: JSON.stringify(LISBON),
    });
    expect(response.statusCode).toBe(415);
    expect(response.json().error).toBe("unsupported_media_type");
    expect(await countTrips(pool)).toBe(0);
  });
});

describe("GET /api/trips/:id", () => {
  it("returns the trip with days and activities in the order given", async () => {
    const outOfOrder: Trip = {
      title: "Out of order",
      days: [
        {
          date: "2027-05-16",
          activities: [{ name: "Dinner", time: "20:00" }, { name: "Coffee", time: "08:00" }, { name: "Wander" }],
        },
        { date: "2027-05-15", activities: [] },
      ],
    };
    const stored = await create(outOfOrder);

    const response = await app.inject({ method: "GET", url: `/api/trips/${stored.id}` });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ id: stored.id, trip: outOfOrder, updatedAt: stored.updatedAt });
  });

  it("answers 404 for an unknown or malformed id", async () => {
    for (const id of ["11111111-1111-4111-8111-111111111111", "not-a-uuid", "1; DROP TABLE trips"]) {
      const response = await app.inject({ method: "GET", url: `/api/trips/${encodeURIComponent(id)}` });
      expect(response.statusCode, id).toBe(404);
      expect(response.json()).toEqual({ error: "not_found", message: "No itinerary has this id." });
    }
  });
});

describe("PUT /api/trips/:id", () => {
  it("protects pinned stops and stays from an old tab while allowing deliberate removal", async () => {
    const trip = structuredClone(LISBON);
    const pin = { lat: 38.71, lon: -9.14, source: "manual" } as const;
    trip.days[0].activities[0].pin = pin;
    trip.days[0].overnight = { kind: "stay", name: "Hotel", pin };
    const stored = await create(trip);
    const url = "/api/trips/" + stored.id;
    const headers = { "x-trip-version": stored.updatedAt };
    delete trip.days[0].activities[0].pin;
    const legacy = await app.inject({ method: "PUT", url, headers, payload: trip });
    expect(legacy.statusCode).toBe(428);
    expect(legacy.json().error).toBe("pin_support_required");
    expect((await app.inject({ method: "GET", url })).json()).toEqual(stored);

    const intentional = await app.inject({
      method: "PUT", url, headers: { ...headers, "x-trip-pins": "1" }, payload: trip,
    });
    expect(intentional.statusCode).toBe(200);
    expect(intentional.json().trip).toEqual(trip);
    delete trip.days[0].overnight.pin;
    const stale = await app.inject({ method: "PUT", url, headers, payload: trip });
    expect(stale.statusCode).toBe(409);
    const stripped = await app.inject({
      method: "PUT", url, headers: { "x-trip-version": intentional.json().updatedAt }, payload: trip,
    });
    expect(stripped.statusCode).toBe(428);
  });

  it("round-trips a chosen pin and rejects invalid coordinates without changing the saved trip", async () => {
    const trip = structuredClone(LISBON);
    const stop = trip.days[0].activities[0];
    stop.pin = { lat: 38.71, lon: -9.14, source: "search" };
    const created = await create(trip);
    expect(created.trip).toEqual(trip);
    const url = "/api/trips/" + created.id;
    const save = (version: string) => app.inject({
      method: "PUT", url, payload: trip, headers: { "x-trip-version": version },
    });
    stop.pin = { lat: 38.711234, lon: -9.142345, source: "manual" };
    const updated = await save(created.updatedAt);
    expect(updated.statusCode).toBe(200);
    const stored: StoredTrip = updated.json();
    expect(stored.trip).toEqual(trip);
    stop.pin.lat = 138;
    const invalid = await save(stored.updatedAt);
    expect(invalid.statusCode).toBe(422);
    expect(invalid.json().issues[0].path).toBe("days[0].activities[0].pin.lat");
    const reloaded = await app.inject({ method: "GET", url });
    expect(reloaded.json()).toEqual(stored);
  });

  it("replaces the document and leaves other trips alone", async () => {
    const lisbon = await create();
    const porto = await create({ title: "Porto", days: [{ date: "2027-06-01", activities: [] }] });

    const edited: Trip = structuredClone(LISBON);
    edited.days[0].activities[0].time = "13:30";
    edited.days[1].activities.push({ name: "Tram 28" });

    const response = await app.inject({
      method: "PUT", url: `/api/trips/${lisbon.id}`, payload: edited,
      headers: { "x-trip-version": lisbon.updatedAt },
    });
    expect(response.statusCode).toBe(200);
    const saved: StoredTrip = response.json();
    expect(saved.trip).toEqual(edited);
    expect(Date.parse(saved.updatedAt)).toBeGreaterThanOrEqual(Date.parse(lisbon.updatedAt));

    const reloaded = await app.inject({ method: "GET", url: `/api/trips/${lisbon.id}` });
    expect(reloaded.json().trip).toEqual(edited);

    const untouched = await app.inject({ method: "GET", url: `/api/trips/${porto.id}` });
    expect(untouched.json()).toEqual(porto);
    expect(await countTrips(pool)).toBe(2);
  });

  it("keeps the stored document when the new one is invalid", async () => {
    const stored = await create();
    const response = await app.inject({
      method: "PUT",
      url: `/api/trips/${stored.id}`,
      ...json({ title: "", days: LISBON.days }),
    });

    expect(response.statusCode).toBe(422);
    expect(response.json().issues).toEqual([{ path: "title", message: "Add a title for the trip." }]);
    const reloaded = await app.inject({ method: "GET", url: `/api/trips/${stored.id}` });
    expect(reloaded.json().trip).toEqual(LISBON);
  });

  it("answers 404 instead of creating a trip", async () => {
    const response = await app.inject({
      method: "PUT",
      url: "/api/trips/11111111-1111-4111-8111-111111111111",
      payload: LISBON,
      headers: { "x-trip-version": "2026-01-01T00:00:00.000Z" },
    });
    expect(response.statusCode).toBe(404);
    expect(await countTrips(pool)).toBe(0);
  });
});

describe("DELETE /api/trips/:id", () => {
  it("requires a saved revision with no body and rejects cross-origin requests", async () => {
    const stored = await create();
    const url = `/api/trips/${stored.id}`;
    const headers = { "x-trip-version": stored.updatedAt };
    for (const value of [undefined, "invalid", "0000-01-01T00:00:00.000Z", stored.updatedAt.slice(0, 10)]) {
      const result = await app.inject({ method: "DELETE", url, headers: value ? { "x-trip-version": value } : {} });
      expect(result.statusCode).toBe(400);
    }
    const body = await app.inject({ method: "DELETE", url, headers, payload: { expected: stored.updatedAt } });
    expect(body.statusCode).toBe(400);
    const crossOrigin = await app.inject({ method: "DELETE", url, headers: { ...headers, origin: "https://other.example" } });
    expect(crossOrigin.statusCode).toBe(403);
    const crossSite = await app.inject({ method: "DELETE", url, headers: { ...headers, "sec-fetch-site": "cross-site" } });
    expect(crossSite.statusCode).toBe(403);
    expect((await app.inject({ method: "GET", url })).json()).toEqual(stored);
  });

  it("rejects stale deletion and deletes only the confirmed revision, including on retries", async () => {
    const stored = await create();
    const other = await create();
    const url = `/api/trips/${stored.id}`;
    const headers = { "x-trip-version": stored.updatedAt };
    const edit = await app.inject({ method: "PUT", url, headers, payload: { ...LISBON, title: "Updated" } });
    expect(edit.statusCode).toBe(200);
    const stale = await app.inject({ method: "DELETE", url, headers });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error).toBe("version_conflict");
    expect((await app.inject({ method: "GET", url })).json()).toEqual(edit.json());

    const current = { "x-trip-version": edit.json().updatedAt, host: "travel.example", origin: "https://travel.example" };
    const removed = await app.inject({ method: "DELETE", url, headers: current });
    expect(removed.statusCode).toBe(204);
    expect(removed.body).toBe("");
    expect(removed.headers["cache-control"]).toBe("no-store");
    expect((await app.inject({ method: "DELETE", url, headers: current })).statusCode).toBe(404);
    expect((await app.inject({ method: "DELETE", url: "/api/trips/bad-id", headers })).statusCode).toBe(404);
    expect((await app.inject({ method: "PUT", url, headers: current, payload: LISBON })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/api/trips/${other.id}` })).json()).toEqual(other);
    expect(await countTrips(pool)).toBe(1);
  });

  it("lets exactly one racing edit or deletion commit", async () => {
    const stored = await create();
    const url = `/api/trips/${stored.id}`;
    const headers = { "x-trip-version": stored.updatedAt, "x-trip-pins": "1" };
    const [edited, removed] = await Promise.all([
      app.inject({ method: "PUT", url, headers, payload: { ...LISBON, title: "Updated" } }),
      app.inject({ method: "DELETE", url, headers }),
    ]);
    const result = await app.inject({ method: "GET", url });
    if (removed.statusCode === 204) {
      expect(edited.statusCode).toBe(404);
      expect(result.statusCode).toBe(404);
    } else {
      expect(removed.statusCode).toBe(409);
      expect(edited.statusCode).toBe(200);
      expect(result.json()).toEqual(edited.json());
    }
  });
});

describe("durability and health", () => {
  it("serves a trip again after the service restarts", async () => {
    const stored = await create();

    // A second pool and app stand in for a restarted process.
    const nextPool = testPool();
    const nextApp = buildApp({ store: new PostgresTripStore(nextPool) });
    try {
      const response = await nextApp.inject({ method: "GET", url: `/api/trips/${stored.id}` });
      expect(response.statusCode).toBe(200);
      expect(response.json().trip).toEqual(LISBON);
    } finally {
      await nextApp.close();
      await nextPool.end();
    }
  });

  it("reports liveness and readiness", async () => {
    expect((await app.inject({ method: "GET", url: "/healthz" })).json()).toEqual({ status: "ok" });
    const ready = await app.inject({ method: "GET", url: "/readyz" });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toEqual({ status: "ready" });
  });

  it("answers 503 while the database is unreachable, and stays alive", async () => {
    const deadPool = testPool();
    await deadPool.end();
    const down = buildApp({ store: new PostgresTripStore(deadPool) });
    try {
      expect((await down.inject({ method: "GET", url: "/healthz" })).statusCode).toBe(200);
      expect((await down.inject({ method: "GET", url: "/readyz" })).statusCode).toBe(503);

      const response = await down.inject({ method: "POST", url: "/api/trips", ...json(LISBON) });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({
        error: "storage_unavailable",
        message: "The database is not reachable right now.",
      });
    } finally {
      await down.close();
    }
  });

  it("answers 404 as JSON for routes that do not exist", async () => {
    const response = await app.inject({ method: "GET", url: "/api/trips" });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: "not_found", message: "No such route." });
  });

  it("echoes the request id it was given", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/healthz",
      headers: { "x-request-id": "trace-123" },
    });
    expect(response.headers["x-request-id"]).toBe("trace-123");
  });
});
