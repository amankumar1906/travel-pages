import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MAX_BODY_BYTES, type StoredTrip, type Thread, type Trip } from "@itinerary/schema";
import { buildApp } from "../src/app.ts";
import type { Pool } from "../src/db.ts";
import { migrate } from "../src/migrate.ts";
import { PostgresTripStore } from "../src/store.ts";
import { resetDatabase, testPool } from "./database.ts";

const plan: Trip = {
  title: "Lisbon",
  days: [{ date: "2027-05-15", activities: [{ name: "Lunch", time: "13:00" }] }],
};
const pending: Thread = {
  reviewed: true,
  turns: [{ question: "Where should we eat?", answer: "Try the market." }],
  dismissed: ["out-of-order"],
  suggestions: [{
    kind: "tip", day: 0, stop: 0, to: 0, title: "Lunch", reason: "Go earlier.", name: "", address: "",
  }],
  pending: {
    question: "Start earlier?", answer: "Try noon.",
    change: {
      kind: "update", day: 0, stop: 0, time: "12:00", to: null, toDay: null,
      name: null, address: null, notes: null,
    },
  },
};
const conversation: Thread = { ...pending, pending: null, suggestions: [], dismissed: [] };
let pool: Pool;
let app: FastifyInstance;

beforeAll(async () => {
  pool = testPool();
  await resetDatabase(pool);
  await migrate(pool);
  app = buildApp({ store: new PostgresTripStore(pool) });
  await app.ready();
});

beforeEach(async () => { await pool.query("TRUNCATE trips"); });

afterAll(async () => {
  await app.close();
  await pool.end();
});

async function create(): Promise<StoredTrip> {
  return (await app.inject({ method: "POST", url: "/api/trips", payload: plan })).json();
}

async function load(id: string): Promise<StoredTrip> {
  return (await app.inject({ method: "GET", url: "/api/trips/" + id })).json();
}

function save(id: string, method: "POST" | "PUT", payload: object) {
  return app.inject({ method, url: "/api/trips/" + id + "/review", payload });
}

function edit(id: string, trip: Trip, expected?: string) {
  return app.inject({
    method: "PUT", url: "/api/trips/" + id, payload: trip,
    headers: expected === undefined ? {} : { "x-trip-version": expected },
  });
}

describe("itinerary conversations", () => {
  it("keeps each thread attached to its own trip, including across a new connection", async () => {
    const first = await create();
    const second = await create();
    expect(first).not.toHaveProperty("thread");
    const saved = await save(first.id, "POST", { expected: first.updatedAt, thread: pending });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toEqual({ ...first, thread: pending, updatedAt: expect.any(String) });
    expect(Date.parse(saved.json().updatedAt)).toBeGreaterThan(Date.parse(first.updatedAt));
    expect(await load(second.id)).toEqual(second);

    const nextPool = testPool();
    try {
      expect(await new PostgresTripStore(nextPool).get(first.id)).toEqual(saved.json());
    } finally {
      await nextPool.end();
    }
  });

  it("records a discard without changing the itinerary and rejects a later stale approval", async () => {
    const first = await create();
    const proposal = await save(first.id, "POST", { expected: first.updatedAt, thread: pending });
    const expected = proposal.json().updatedAt;
    const dismissed = await save(first.id, "POST", { expected, thread: conversation });
    expect(dismissed.statusCode).toBe(200);
    expect(dismissed.json()).toMatchObject({ trip: first.trip, thread: conversation });

    const obsolete = await save(first.id, "PUT", { expected, thread: pending, trip: { ...plan, title: "Stale" } });
    expect(obsolete.statusCode).toBe(409);
    expect(obsolete.json().error).toBe("version_conflict");
    expect(await load(first.id)).toEqual(dismissed.json());
  });

  it("lets exactly one concurrent approval commit the matching plan and thread", async () => {
    const first = await create();
    // A timestamp ahead of the wall clock also exercises millisecond truncation and monotonic versions.
    await pool.query("UPDATE trips SET updated_at = '2099-01-02T00:00:00.012987Z' WHERE id = $1", [first.id]);
    const { updatedAt: expected } = await load(first.id);
    expect(expected).toBe("2099-01-02T00:00:00.012Z");

    const requests = ["11:00", "12:00", "13:30", "14:00"].map(time => ({
      expected,
      thread: { ...conversation, turns: [{ question: "Move lunch", answer: time, outcome: "applied" }] },
      trip: { ...plan, days: [{ ...plan.days[0], activities: [{ name: "Lunch", time }] }] },
    }));
    const responses = await Promise.all(requests.map(packet => save(first.id, "PUT", packet)));
    expect(responses.map(r => r.statusCode).sort()).toEqual([200, 409, 409, 409]);
    const winner = responses.findIndex(r => r.statusCode === 200);
    const { trip, thread } = requests[winner];
    expect(responses[winner].json()).toEqual({ id: first.id, trip, thread, updatedAt: "2099-01-02T00:00:00.013Z" });
    expect(await load(first.id)).toEqual(responses[winner].json());
  });

  it("protects versioned autosaves and invalidates proposals only when days change", async () => {
    const first = await create();
    const proposal = (await save(first.id, "POST", { expected: first.updatedAt, thread: pending })).json();
    const renamed = { ...plan, title: "A weekend", cover: "coast" };
    expect((await edit(first.id, renamed, "bad")).statusCode).toBe(422);
    expect((await edit(first.id, renamed, first.updatedAt)).statusCode).toBe(409);
    expect(await load(first.id)).toEqual(proposal);

    const updated = await edit(first.id, renamed, proposal.updatedAt);
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ trip: renamed, thread: pending });
    const changed = { ...renamed, days: [{ ...plan.days[0], activities: [] }] };
    const cleared = await edit(first.id, changed);
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json()).toMatchObject({ trip: changed, thread: conversation });
    expect((await save(first.id, "POST", { expected: updated.json().updatedAt, thread: pending })).statusCode).toBe(409);
    expect(await load(first.id)).toEqual(cleared.json());
  });

  it.each(["POST", "PUT"] as const)("rejects malformed %s reviews, unexpected properties and unknown trips", async method => {
    const first = await create();
    const packet = { expected: first.updatedAt, thread: pending, ...(method === "PUT" && { trip: plan }) };
    for (const body of [
      { ...packet, expected: undefined }, { ...packet, expected: "2027-05-15" },
      { ...packet, expected: "0000-01-01T00:00:00.000Z" },
      { ...packet, id: first.id }, { ...packet, thread: null },
      { ...packet, thread: { ...pending, localKey: "stop-1" } },
      { ...packet, thread: { ...pending, turns: [{ question: "a", answer: "b", injected: true }] } },
      { ...packet, thread: { ...pending, pending: { ...pending.pending, change: { ...pending.pending!.change, title: "x" } } } },
      { ...packet, trip: method === "POST" ? plan : undefined },
    ]) {
      expect((await save(first.id, method, body)).statusCode).toBe(422);
    }
    for (const id of ["not-a-trip", "11111111-1111-4111-8111-111111111111"]) {
      expect((await save(id, method, packet)).statusCode).toBe(404);
    }
    expect(await load(first.id)).toEqual(first);
  });

  it("validates the trip and the thread before committing either one", async () => {
    const first = await create();
    const expected = first.updatedAt;
    const invalid = await save(first.id, "PUT", { expected, trip: { ...plan, title: "" }, thread: pending });
    expect(invalid.statusCode).toBe(422);
    expect(invalid.json().issues[0].path).toBe("title");
    expect(await load(first.id)).toEqual(first);
    const malformed = await save(first.id, "PUT", { expected, trip: { ...plan, title: "New" }, thread: {} });
    expect(malformed.statusCode).toBe(422);
    expect(await load(first.id)).toEqual(first);
  });

  it("measures both components independently in UTF-8 bytes and allows a larger combined envelope", async () => {
    const first = await create();
    const expected = first.updatedAt;
    const thread = (count: number) => ({
      ...conversation, turns: Array.from({ length: count }, () => ({ question: "?", answer: "茶".repeat(2000) })),
    });
    const trip = (count: number) => ({
      ...plan, days: [{ date: plan.days[0].date, activities: Array.from({ length: count }, () => ({
        name: "Lunch", notes: "茶".repeat(4000),
      })) }],
    });
    expect((await save(first.id, "POST", { expected, thread: thread(27) })).statusCode).toBe(413);
    expect((await save(first.id, "PUT", { expected, trip: plan, thread: thread(27) })).statusCode).toBe(413);
    expect((await save(first.id, "PUT", { expected, trip: trip(84), thread: conversation })).statusCode).toBe(413);
    expect(await load(first.id)).toEqual(first);

    const packet = { expected, trip: trip(80), thread: thread(10) };
    expect(Buffer.byteLength(JSON.stringify(packet))).toBeGreaterThan(MAX_BODY_BYTES);
    const saved = await save(first.id, "PUT", packet);
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({ trip: packet.trip, thread: packet.thread });
  });
});
