import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { RoomMessage } from "@itinerary/schema";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { WebSocket } from "ws";
import { buildApp } from "../src/app.ts";
import { attachLive } from "../src/live.ts";
import { migrate } from "../src/migrate.ts";
import { PostgresTripStore } from "../src/store.ts";
import { resetDatabase, testPool } from "./database.ts";

const pool = testPool();
const store = new PostgresTripStore(pool);
const trip = { title: "Kyoto", days: [{ date: "2027-04-02", activities: [] }] };
const servers = [pool, testPool()].map(db => {
  const app = buildApp({ store: new PostgresTripStore(db) });
  attachLive(app, db, { heartbeatMs: 250 });
  return { db, app, url: "" };
});
const clients = new Set<WebSocket>();
beforeAll(async () => {
  await resetDatabase(pool);
  await migrate(pool);
  for (const server of servers) server.url = await server.app.listen({ host: "127.0.0.1", port: 0 });
});
afterEach(async () => {
  await Promise.all([...clients].map(async ws => {
    if (ws.readyState !== WebSocket.CLOSED) {
      ws.terminate();
      await once(ws, "close");
    }
  }));
  clients.clear();
});
afterAll(async () => {
  for (const { app, db } of servers) {
    await app.close();
    await db.end();
  }
});

type Received = { type: string; id?: string; version?: string; messages?: RoomMessage[]; message?: RoomMessage };
async function connect(id: string, replica = 0, origin = servers[replica].url) {
  const ws = new WebSocket(servers[replica].url.replace("http:", "ws:") + "/live/" + id, { origin });
  clients.add(ws);
  const inbox: Received[] = [];
  let first: string | undefined;
  ws.on("message", raw => {
    const packet = JSON.parse(raw.toString());
    first ??= packet.type;
    inbox.push(packet);
  });
  const next = async (type: string) => {
    while (!inbox.some(packet => packet.type === type)) await once(ws, "message", { signal: AbortSignal.timeout(2000) });
    return inbox.splice(inbox.findIndex(packet => packet.type === type), 1)[0];
  };
  const welcome = await next("welcome");
  expect(first).toBe("welcome");
  return { ws, welcome, inbox, next, send: (event: object) => ws.send(JSON.stringify(event)) };
}

const state = { type: "presence", name: "Sam", editing: "title", title: "Three days in Kyoto",
  revision: "2027-01-01T00:00:00.123Z", cursor: { anchor: "stop-0-2", x: 0.1, y: 0.6 } };

it("rejects malformed room IDs and mismatched origins", async () => {
  const { id } = await store.create(trip);
  await expect(connect(id, 0, "https://other.example")).rejects.toThrow(/403/);
  await expect(connect("missing")).rejects.toThrow(/404/);
});

it("closes only the deleted room on every replica and retires clients reconnecting later", async () => {
  const { id, updatedAt } = await store.create(trip);
  const other = await store.create(trip);
  const sam = await connect(id);
  const joe = await connect(id, 1);
  const elsewhere = await connect(other.id, 1);
  const remove = (revision: string) => servers[0].app.inject({
    method: "DELETE", url: `/api/trips/${id}`, headers: { "x-trip-version": revision },
  });
  expect((await remove("2000-01-01T00:00:00.000Z")).statusCode).toBe(409);
  sam.send({ type: "message", text: "Still here" });
  expect((await joe.next("message")).message?.text).toBe("Still here");

  const closing = [sam, joe].map(({ ws }) => once(ws, "close", { signal: AbortSignal.timeout(2000) }));
  expect((await remove(updatedAt)).statusCode).toBe(204);
  for (const [code] of await Promise.all(closing)) expect(code).toBe(4404);
  expect(await store.get(id)).toBeNull();
  expect((await pool.query("SELECT 1 FROM trip_messages WHERE trip_id = $1", [id])).rowCount).toBe(0);
  elsewhere.send({ type: "message", text: "Unaffected" });
  expect((await elsewhere.next("message")).message?.text).toBe("Unaffected");

  // HTTP handshake failures hide the status from browsers. Late tabs must
  // receive a terminal close code, without a stale welcome or room history.
  const origin = servers[1].url;
  const late = new WebSocket(origin.replace("http:", "ws:") + "/live/" + id, { origin });
  clients.add(late);
  const packets: unknown[] = [];
  late.on("message", data => packets.push(data));
  const [code] = await once(late, "close", { signal: AbortSignal.timeout(2000) });
  expect(code).toBe(4404);
  expect(packets).toEqual([]);
});

it("relays presence, joins, editing and departures across replicas and isolates rooms", async () => {
  const a = await store.create(trip);
  const b = await store.create(trip);
  const sam = await connect(a.id);
  expect(sam.welcome.version).toBe(a.updatedAt);
  const elsewhere = await connect(b.id, 1);
  sam.send(state);
  const joe = await connect(a.id, 1);
  expect((await joe.next("presence"))).toMatchObject({ peer: { id: sam.welcome.id, name: "Sam", title: state.title, cursor: state.cursor, revision: state.revision } });
  for (let n = 1; n <= 12; n++) joe.send({ ...state, name: "Joe", title: "Title " + n });
  expect(await sam.next("presence")).toMatchObject({ peer: { id: joe.welcome.id, name: "Joe", title: "Title 12" } });
  const saved = await store.save(a.id, { trip: { ...trip, title: "Changed" }, expected: a.updatedAt });
  if (!saved || saved === "conflict") throw new Error("Expected the trip edit to commit.");
  expect(await sam.next("version")).toEqual({ type: "version", version: saved.updatedAt });
  expect(await joe.next("version")).toEqual({ type: "version", version: saved.updatedAt });
  joe.ws.close();
  expect(await sam.next("leave")).toEqual({ type: "leave", id: joe.welcome.id });
  expect(elsewhere.inbox).toEqual([]);
});

it("expires a crashed replica's peers without removing idle peers on healthy replicas", async () => {
  const { id } = await store.create(trip);
  const observer = await connect(id);
  const healthy = await connect(id, 1);
  healthy.send({ type: "presence", name: "Lee", editing: null, cursor: null });
  expect(await observer.next("presence")).toMatchObject({ peer: { id: healthy.welcome.id } });

  // A replica killed without a shutdown hook publishes neither a leave nor
  // another heartbeat. Simulate its final presence at the notification boundary.
  const abandoned = randomUUID();
  const peer = { id: abandoned, name: "Pat", cursor: null, editing: "planning" };
  await pool.query("SELECT pg_notify('travel_pages_live', $1)", [
    JSON.stringify({ replica: randomUUID(), trip: id, event: { type: "presence", peer } }),
  ]);
  expect(await observer.next("presence")).toMatchObject({ peer });
  expect(await observer.next("leave")).toEqual({ type: "leave", id: abandoned });
  expect(await healthy.next("leave")).toEqual({ type: "leave", id: abandoned });
  expect(observer.inbox.filter(packet => packet.type === "leave")).toEqual([]);
  healthy.ws.close();
  expect(await observer.next("leave")).toEqual({ type: "leave", id: healthy.welcome.id });
});

it("delivers an acknowledged chat message and the last 50 on reconnect without editing the itinerary", async () => {
  const a = await store.create(trip);
  const b = await store.create(trip);
  await pool.query(`INSERT INTO trip_messages(trip_id, sender, name, body, created_at)
    SELECT $1, gen_random_uuid(), 'Lee', n, now() - (51-n)*interval '1 second' FROM generate_series(1,50) n`, [a.id]);
  const sam = await connect(a.id);
  const joe = await connect(a.id, 1);
  const elsewhere = await connect(b.id, 1);
  sam.send(state);
  sam.send({ type: "message", text: "  See you there!  " });
  const receipt = await sam.next("message");
  expect(receipt.message).toMatchObject({ sender: sam.welcome.id, text: "See you there!", name: "Sam" });
  expect(await joe.next("message")).toEqual(receipt);
  expect(elsewhere.inbox).toEqual([]);
  const reconnect = await connect(a.id);
  expect(reconnect.welcome.messages).toHaveLength(50);
  expect(reconnect.welcome.messages?.at(0)?.text).toBe("2");
  expect(reconnect.welcome.messages?.at(-1)).toEqual(receipt.message);
  expect((await pool.query("SELECT count(*) FROM trip_messages WHERE trip_id=$1", [a.id])).rows[0].count).toBe("50");
  expect(await store.get(a.id)).toEqual(a);
});

it("rejects invalid anchors, title leaks, identity overrides and oversized messages before broadcasting", async () => {
  const { id } = await store.create(trip);
  const sender = await connect(id);
  for (const event of [
    { ...state, id: randomUUID() }, { ...state, revision: "oops" }, { ...state, cursor: { ...state.cursor, x: 9 } },
    { ...state, editing: "stop-2-1" }, { ...state, cursor: { ...state.cursor, anchor: "invalid" } },
    { type: "message", name: "Someone else", text: "Hi" }, { type: "message", text: " " },
    { type: "message", text: "a".repeat(1001) },
  ]) {
    sender.send(event);
    expect(await sender.next("error")).toMatchObject({ type: "error" });
  }
  expect((await connect(id, 1)).welcome.messages).toEqual([]);
});
