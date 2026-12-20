import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { opsSnapshotSchema, type OpsEvent, type OpsRun } from "@itinerary/schema";
import { buildApp } from "../src/app.ts";
import { migrate } from "../src/migrate.ts";
import { attachOps } from "../src/ops.ts";
import { PostgresTripStore } from "../src/store.ts";
import { resetDatabase, testPool } from "./database.ts";

const token = randomUUID();
const headers = { authorization: "Bearer " + token };
const pool = testPool();
const store = new PostgresTripStore(pool);
const app = buildApp({ store });
const disabled = buildApp({ store });
attachOps(app, pool, token);
attachOps(disabled, pool, undefined);

beforeAll(async () => {
  await resetDatabase(pool);
  await migrate(pool);
  await Promise.all([app.ready(), disabled.ready()]);
});
beforeEach(async () => { await pool.query("TRUNCATE ops_samples"); });
afterAll(async () => {
  await Promise.all([app.close(), disabled.close()]);
  await pool.query("TRUNCATE ops_samples");
  await pool.end();
});

const event: OpsEvent = {
  id: randomUUID(), task: "draft", outcome: "ok", status: 200, durationMs: 3751,
  modelCalls: 1, mapsCalls: 7, tools: 0, days: 1, stops: 4, pins: 4, legs: 3, routed: 2,
  repairs: 0, adjusted: 1, conflicts: 0, savedMinutes: 0, proposal: false, issue: "none",
  evaluations: [{ check: "coverage", pass: true }, { check: "grounding", pass: false }],
  spans: [{ kind: "model", startMs: 22, durationMs: 3000, ok: true }],
};
const run: OpsRun = {
  id: randomUUID(), version: "9207b4d", cases: [
    { scenario: "la_dates", pass: true, result: "passed", durationMs: 2120 },
    { scenario: "park_swap", pass: false, result: "mismatch", durationMs: 4310 },
  ],
};
const post = (type: "events" | "runs", payload: object) =>
  app.inject({ method: "POST", url: "/internal/ops/" + type, payload, headers });
async function get(hours?: number) {
  const url = hours === undefined ? "/internal/ops" : "/internal/ops?hours=" + hours;
  const response = await app.inject({ url, headers });
  expect(response.statusCode).toBe(200);
  expect(response.headers["cache-control"]).toBe("no-store");
  return opsSnapshotSchema.parse(response.json());
}

it("requires the internal token for reads and writes, even when the server has no token", async () => {
  for (const options of [
    { method: "GET", url: "/internal/ops" },
    { method: "POST", url: "/internal/ops/events", payload: event },
    { method: "POST", url: "/internal/ops/runs", payload: run },
  ] as const) {
    expect((await disabled.inject({ ...options, headers })).statusCode).toBe(401);
    expect((await app.inject(options)).statusCode).toBe(401);
    const response = await app.inject({ ...options, headers: { authorization: "Bearer " + randomUUID() } });
    expect(response.statusCode).toBe(401);
    expect(response.body).not.toContain(token);
  }
  expect(await get()).toMatchObject({ hours: 24, events: [], runs: [], truncated: false });
});

it("rejects unapproved fields, invalid counters and oversized traces without returning private text", async () => {
  const secret = "A private hotel address";
  for (const change of [
    { memory: secret }, { historyTokens: -1 }, { historyEntries: 0.5 }, { foldedTurns: -2 }, { memoryUsed: secret },
    { prompt: secret }, { userId: randomUUID() }, { issue: secret }, { id: "trip-link" },
    { modelCalls: -1 }, { pins: 0.5 }, { at: new Date().toISOString() },
    { spans: [{ ...event.spans[0], error: secret }] }, { spans: Array(65).fill(event.spans[0]) },
    { evaluations: [{ ...event.evaluations[0], answer: secret }] },
  ]) {
    const result = await post("events", { ...event, ...change });
    expect(result.statusCode).toBe(422);
    expect(result.body).not.toContain(secret);
  }
  const item = run.cases[0];
  for (const change of [
    { version: "main" }, { cases: [] }, { cases: [item, item] },
    { cases: [{ ...item, result: "unavailable" }] }, { cases: [{ ...item, prompt: secret }] },
  ]) {
    expect((await post("runs", { ...run, ...change })).statusCode).toBe(422);
  }
  expect((await pool.query("SELECT * FROM ops_samples")).rowCount).toBe(0);
});

it("reads memory measurements and legacy requests together without storing memory text", async () => {
  const chat: OpsEvent = {
    ...event, task: "chat", id: randomUUID(), historyTokens: 350, historyEntries: 20, foldedTurns: 6, memoryUsed: true,
    spans: [{ kind: "memory", startMs: 0, durationMs: 450, ok: true }],
    evaluations: [{ check: "memory", pass: true }],
  };
  expect((await post("events", chat)).statusCode).toBe(204);
  expect((await post("events", event)).statusCode).toBe(204);
  const snapshot = await get();
  expect(snapshot.events).toEqual(expect.arrayContaining([expect.objectContaining(chat), expect.objectContaining(event)]));
  expect(snapshot.events.find(row => row.id === event.id)).not.toHaveProperty("historyTokens");
});

it("concurrent retries count once and cannot overwrite a run or a production event", async () => {
  const sameID = { ...run, id: event.id };
  const replies = await Promise.all([post("events", event), post("events", event), post("runs", sameID)]);
  expect(replies.map(reply => reply.statusCode)).toEqual([204, 204, 204]);
  const first = await get();
  expect(first.events).toHaveLength(1);
  expect(first.events[0]).toMatchObject(event);
  expect(first.runs).toHaveLength(1);
  expect(first.runs[0]).toMatchObject(sameID);
  await post("events", { ...event, durationMs: 0 });
  await post("runs", { ...sameID, cases: [run.cases[1]] });
  const again = await get();
  expect(again.events).toEqual(first.events);
  expect(again.runs).toEqual(first.runs);
});

it("scopes request logs to the selected window and preserves independent eval history", async () => {
  await post("events", event);
  await post("runs", run);
  await pool.query("UPDATE ops_samples SET recorded_at = now() - interval '2 days'");
  const newer = { ...event, id: randomUUID() };
  await post("events", newer);
  await pool.query("UPDATE ops_samples SET recorded_at = now() - interval '2 hours' WHERE id = $1", [newer.id]);
  expect((await get(1)).events).toEqual([]);
  expect((await get(1)).runs[0]).toMatchObject(run);
  expect((await get(24)).events.map(item => item.id)).toEqual([newer.id]);
  expect((await get(168)).events.map(item => item.id)).toEqual([newer.id, event.id]);
  for (const query of ["hours=48", "hours=24&hours=1", "hours=-1", "hours=1&trip=123"]) {
    const reply = await app.inject({ url: "/internal/ops?" + query, headers });
    expect(reply.statusCode).toBe(400);
  }
});

it("hides expired runs before the next write and removes expired rows on ingestion", async () => {
  await post("events", event);
  await post("runs", run);
  await pool.query("UPDATE ops_samples SET recorded_at = now() - interval '15 days'");
  expect(await get(168)).toMatchObject({ events: [], runs: [] });
  await post("runs", { ...run, id: randomUUID() });
  expect((await pool.query("SELECT * FROM ops_samples")).rowCount).toBe(1);
});

it("reports when the request window overflows and keeps only the latest 12 runs in each snapshot", async () => {
  await post("events", event);
  await post("runs", run);
  await pool.query(`INSERT INTO ops_samples(kind, id, recorded_at, payload)
    SELECT kind, gen_random_uuid(), now() - n * interval '1 second', payload
    FROM ops_samples CROSS JOIN generate_series(1, 499) n WHERE kind = 'event'
    UNION ALL
    SELECT kind, gen_random_uuid(), now() - n * interval '1 second', payload
    FROM ops_samples CROSS JOIN generate_series(1, 12) n WHERE kind = 'run'`);
  const full = await get();
  expect(full.events).toHaveLength(500);
  expect(full.truncated).toBe(false);
  expect(full.runs).toHaveLength(12);
  expect(full.runs[0]).toMatchObject(run);
  const lastID = full.events.at(-1)!.id;
  const recent = { ...event, id: randomUUID() };
  await post("events", recent);
  const clipped = await get();
  expect(clipped.truncated).toBe(true);
  expect(clipped.events[0]).toMatchObject(recent);
  expect(clipped.events).toHaveLength(500);
  expect(clipped.events.map(item => item.id)).not.toContain(lastID);
});
