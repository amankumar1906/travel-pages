import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { isTripId, type Peer, type RoomMessage } from "@itinerary/schema";
import type { FastifyInstance } from "fastify";
import pg from "pg";
import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import type { Pool } from "./db.ts";
import { sameOrigin } from "./origin.ts";

const channel = "travel_pages_live";
const anchor = z.string().max(40).regex(/^(board|title|cover|day-\d+|stop-\d+-\d+)$/);
const fraction = z.number().min(0).max(1);
const input = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("presence"), name: z.string().trim().min(1).max(32),
    cursor: z.strictObject({ anchor, x: fraction, y: fraction }).nullable(),
    editing: z.union([anchor, z.literal("planning")]).nullable(), title: z.string().max(120).optional(),
    revision: z.iso.datetime({ precision: 3 }).optional(),
  }).refine(p => p.title === undefined || p.editing === "title"),
  z.strictObject({ type: z.literal("message"), text: z.string().trim().min(1).max(1000) }),
]);

type Committed = { type: "version"; version: string } | { type: "message"; message: RoomMessage };
type Event = Committed | { type: "presence"; peer: Peer } | { type: "leave"; id: string };
type Arrival = { pending: Committed[]; deleted: boolean };
type Broadcast = { trip: string; event: Event | { type: "join"; id: string } | { type: "deleted" }; target?: string; replica?: string }
  | { pulse: string };
type Member = { ws: WebSocket; peer: Peer; alive: boolean; introduced: boolean };
type Room = { members: Set<Member>; remote: Map<string, string> };
type MessageRow = { id: string; sender: string; name: string; body: string; created_at: Date };

function message(row: MessageRow): RoomMessage {
  return { id: row.id, sender: row.sender, name: row.name, text: row.body, createdAt: row.created_at.toISOString() };
}

function publish(db: Pick<Pool, "query">, broadcast: Broadcast) {
  return db.query("SELECT pg_notify($1, $2)", [channel, JSON.stringify(broadcast)]);
}

async function saveMessage(pool: Pool, trip: string, peer: Peer, text: string) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    // Serialize only writers to the same room. Team chat does not dirty the
    // document or invalidate an in-progress autosave or Travelbot preview.
    await db.query("SELECT id FROM trips WHERE id = $1 FOR UPDATE", [trip]);
    const inserted = await db.query<MessageRow>(
      "INSERT INTO trip_messages (trip_id, sender, name, body) VALUES ($1, $2, $3, $4) RETURNING *",
      [trip, peer.id, peer.name, text],
    );
    await db.query(`DELETE FROM trip_messages WHERE id IN (
      SELECT id FROM trip_messages WHERE trip_id = $1 ORDER BY created_at DESC, id DESC OFFSET 50
    )`, [trip]);
    await publish(db, { trip, event: { type: "message", message: message(inserted.rows[0]) } });
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}

function send(ws: WebSocket, event: Event | { type: "welcome"; id: string; version: string; messages: RoomMessage[] }
  | { type: "error"; message: string }) {
  if (ws.readyState !== WebSocket.OPEN) return;
  if (ws.bufferedAmount > 512_000) return ws.terminate();
  ws.send(JSON.stringify(event));
}

function closeDeleted(ws: WebSocket) {
  ws.close(4404, "Itinerary no longer available");
}

function reject(socket: Duplex, reason: string) {
  socket.end("HTTP/1.1 " + reason + "\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
}

/** One dedicated LISTEN connection per API replica, independent of the request pool. */
export function attachLive(app: FastifyInstance, pool: Pool, { heartbeatMs = 25_000 } = {}) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 8192, perMessageDeflate: false });
  const replica = randomUUID();
  const leases = new Map<string, number>();
  const rooms = new Map<string, Room>();
  const joining = new Map<string, Set<Arrival>>();
  let listening: Promise<pg.Client> | undefined;
  let closing = false;
  let opening = 0;

  function announce(broadcast: Broadcast) {
    return publish(pool, broadcast).catch(() => {
      if (!closing) app.log.warn("could not publish live presence");
    });
  }

  function deliver(broadcast: Broadcast) {
    if ("pulse" in broadcast) {
      if (leases.has(broadcast.pulse)) leases.set(broadcast.pulse, performance.now());
      return;
    }
    const { trip, event, target, replica: owner } = broadcast;
    if (event.type === "deleted") {
      joining.get(trip)?.forEach(arrival => { arrival.deleted = true; });
      rooms.get(trip)?.members.forEach(({ ws }) => closeDeleted(ws));
      return;
    }
    // Queue updates that race the initial snapshot, never before welcome.
    if (event.type === "message" || event.type === "version") {
      joining.get(trip)?.forEach(({ pending }) => pending.push(event));
    }
    const room = rooms.get(trip);
    if (!room) return;
    if (event.type === "leave") room.remote.delete(event.id);
    room.members.forEach(({ ws, peer, introduced }) => {
      if (target && target !== peer.id) return;
      if (event.type === "join") {
        if (introduced && event.id !== peer.id) void announce({ trip, replica, event: { type: "presence", peer }, target: event.id });
      } else if (event.type !== "presence" || event.peer.id !== peer.id) {
        if (event.type === "presence" && owner && owner !== replica) {
          room.remote.set(event.peer.id, owner);
          leases.set(owner, performance.now());
        }
        send(ws, event);
      }
    });
  }

  async function listen() {
    const client = new pg.Client(pool.options);
    function disconnected() {
      if (closing) return;
      listening = undefined;
      // A notification may have been missed. Reconnect with a fresh snapshot.
      for (const ws of sockets.clients) ws.terminate();
    }
    client.on("error", () => app.log.warn("live database connection lost"));
    client.once("end", disconnected);
    client.on("notification", ({ payload }) => {
      if (!payload) return;
      try { deliver(JSON.parse(payload)); } catch { app.log.warn("invalid live notification"); }
    });
    try {
      await client.connect();
      await client.query("LISTEN " + channel);
      return client;
    } catch (error) {
      client.off("end", disconnected);
      listening = undefined;
      await client.end().catch(() => {});
      throw error;
    }
  }

  function join(ws: WebSocket, trip: string, version: string, messages: RoomMessage[], pending: Committed[]) {
    const id = randomUUID();
    const member: Member = { ws, alive: true, introduced: false, peer: { id, name: "Guest", cursor: null, editing: null } };
    const room: Room = rooms.get(trip) ?? { members: new Set(), remote: new Map() };
    room.members.add(member);
    rooms.set(trip, room);
    send(ws, { type: "welcome", id, version, messages });
    for (const event of pending) {
      if (event.type === "version" ? event.version > version : !messages.some(m => m.id === event.message.id)) {
        send(ws, event);
      }
    }
    void announce({ trip, event: { type: "join", id } });

    // Collapse cursor bursts to the latest position, including the trailing
    // update that clears an editing indicator. At most one write is in flight.
    let scheduled: NodeJS.Timeout | undefined;
    let presence = Promise.resolve();
    function schedulePresence() {
      if (scheduled) return;
      scheduled = setTimeout(async () => {
        const peer = member.peer;
        presence = announce({ trip, replica, event: { type: "presence", peer } }).then(() => {});
        await presence;
        scheduled = undefined;
        if (peer !== member.peer && ws.readyState === WebSocket.OPEN) schedulePresence();
      }, 67);
    }
    let queue = Promise.resolve();
    let interval = 0, count = 0;
    ws.on("pong", () => { member.alive = true; });
    ws.on("error", () => ws.terminate());
    ws.on("message", (data, binary) => {
      if (binary) return ws.close(1003);
      let raw: unknown;
      try { raw = JSON.parse(data.toString()); } catch { return ws.close(1007); }
      const parsed = input.safeParse(raw);
      if (!parsed.success) return send(ws, { type: "error", message: "Check the name, cursor or message." });
      const incoming = parsed.data;
      if (incoming.type === "presence") {
        const { name, cursor, editing, title, revision } = incoming;
        member.introduced = true;
        member.peer = { id, name, cursor, editing, title, revision };
        schedulePresence();
        return;
      }
      const now = Date.now();
      if (now - interval >= 5000) { interval = now; count = 0; }
      if (++count > 5) return send(ws, { type: "error", message: "Please wait a few seconds before sending more." });
      const author = member.peer;
      queue = queue.then(() => saveMessage(pool, trip, author, incoming.text)).catch(() => {
        send(ws, { type: "error", message: "Couldn’t save that message. Try sending it again." });
      });
    });
    ws.once("close", () => {
      clearTimeout(scheduled);
      room.members.delete(member);
      if (!room.members.size) rooms.delete(trip);
      if (member.introduced) void presence.then(() => announce({ trip, event: { type: "leave", id } }));
    });
  }

  async function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    socket.on("error", () => socket.destroy());
    const trip = req.url?.startsWith("/live/") ? req.url.slice(6).toLowerCase() : "";
    if (req.method !== "GET" || !isTripId(trip)) return reject(socket, "404 Not Found");
    if (!sameOrigin(req)) return reject(socket, "403 Forbidden");
    if (closing || opening + sockets.clients.size >= 256 ||
        (rooms.get(trip)?.members.size ?? 0) + (joining.get(trip)?.size ?? 0) >= 32) {
      return reject(socket, "503 Service Unavailable");
    }
    opening++;
    const arrival: Arrival = { pending: [], deleted: false };
    const arrivals = joining.get(trip) ?? new Set<Arrival>();
    arrivals.add(arrival);
    joining.set(trip, arrivals);
    try {
      const listener = listening ??= listen();
      await listener;
      const { rows } = await pool.query<{ updated_at: Date }>("SELECT updated_at FROM trips WHERE id = $1", [trip]);
      const version = rows[0]?.updated_at.toISOString();
      const history = version && !arrival.deleted ? await pool.query<MessageRow>(
        "SELECT * FROM trip_messages WHERE trip_id = $1 ORDER BY created_at DESC, id DESC LIMIT 50", [trip],
      ) : null;
      if (closing || listener !== listening) return reject(socket, "503 Service Unavailable");
      if (socket.destroyed) return;
      sockets.handleUpgrade(req, socket, head, ws => {
        // Browsers hide HTTP handshake errors. A close code lets a reconnecting
        // client retire its tab even if it was offline during the deletion.
        if (!version || !history || arrival.deleted) {
          ws.on("error", () => ws.terminate());
          return closeDeleted(ws);
        }
        join(ws, trip, version, history.rows.reverse().map(message), arrival.pending);
      });
    } catch {
      reject(socket, "503 Service Unavailable");
    } finally {
      opening--;
      arrivals.delete(arrival);
      if (!arrivals.size) joining.delete(trip);
    }
  }

  // A hard exit skips socket close handlers. Renew one lease for the whole
  // replica on the existing ping interval, with no database reads. Other
  // replicas retire its peers after two missed renewals, including planners.
  let renewing = false;
  const heartbeat = setInterval(() => {
    if (rooms.size && !renewing) {
      renewing = true;
      void announce({ pulse: replica }).finally(() => { renewing = false; });
    }
    const now = performance.now();
    for (const [owner, seen] of leases) {
      if (now - seen >= heartbeatMs * 2) leases.delete(owner);
    }
    for (const { members, remote } of rooms.values()) {
      for (const [id, owner] of remote) {
        if (leases.has(owner)) continue;
        remote.delete(id);
        for (const { ws } of members) send(ws, { type: "leave", id });
      }
      for (const member of members) {
        if (!member.alive) { member.ws.terminate(); continue; }
        member.alive = false;
        member.ws.ping();
      }
    }
  }, heartbeatMs);
  heartbeat.unref();
  app.server.on("upgrade", upgrade);
  app.addHook("preClose", async () => {
    closing = true;
    clearInterval(heartbeat);
    app.server.off("upgrade", upgrade);
    for (const ws of sockets.clients) ws.terminate();
    sockets.close();
    const client = await listening?.catch(() => undefined);
    await client?.end().catch(() => {});
  });
}
