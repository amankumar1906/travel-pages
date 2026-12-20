import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { opsEventSchema, opsRunSchema, opsSnapshotSchema, type OpsEvent, type OpsRun } from "@itinerary/schema";
import type { Pool } from "./db.ts";
import { StorageError } from "./store.ts";

const windowQuery = z.strictObject({ hours: z.enum(["1", "24", "168"]).default("24") });

// Both insertion and retention use the database clock across all replicas.
// A retry never refreshes the timestamp or overwrites an existing sample.
async function record(pool: Pool, kind: "event" | "run", { id, ...payload }: OpsEvent | OpsRun) {
  try {
    await pool.query(
      `WITH expired AS (DELETE FROM ops_samples WHERE recorded_at < now() - interval '14 days')
       INSERT INTO ops_samples (kind, id, payload) VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (kind, id) DO NOTHING`,
      [kind, id, JSON.stringify(payload)],
    );
  } catch (error) {
    throw new StorageError(error);
  }
}

type Row = {
  as_of: Date;
  kind: "event" | "run" | null;
  id: string;
  recorded_at: Date;
  payload: object;
};

// One statement gives both lists the same snapshot and returns the database
// timestamp even for an empty table. The extra event tells us if we clipped.
async function snapshot(pool: Pool, hours: number) {
  const { rows } = await pool.query<Row>(
    `WITH recent AS (
       (SELECT * FROM ops_samples WHERE kind = 'event'
          AND recorded_at BETWEEN now() - $1::int * interval '1 hour' AND now()
        ORDER BY recorded_at DESC, id DESC LIMIT 501)
       UNION ALL
       (SELECT * FROM ops_samples WHERE kind = 'run'
          AND recorded_at BETWEEN now() - interval '14 days' AND now()
        ORDER BY recorded_at DESC, id DESC LIMIT 12)
     )
     SELECT anchor.as_of, recent.* FROM (SELECT now() AS as_of) anchor
     LEFT JOIN recent ON true ORDER BY recorded_at DESC, id DESC`,
    [hours],
  ).catch(error => { throw new StorageError(error); });
  const events: unknown[] = [];
  const runs: unknown[] = [];
  for (const row of rows) {
    if (!row.kind) continue;
    const list = row.kind === "run" ? runs : events;
    list.push({ ...row.payload, id: row.id, at: row.recorded_at.toISOString() });
  }
  return opsSnapshotSchema.parse({
    asOf: rows[0].as_of.toISOString(), hours, events: events.slice(0, 500), runs, truncated: events.length > 500,
  });
}

/** Only the Next server authenticates here. No tokens appear in URLs or responses. */
export function attachOps(app: FastifyInstance, pool: Pool, token: string | undefined) {
  const expected = token?.trim() ? Buffer.from("Bearer " + token) : null;
  async function authorize(request: FastifyRequest, reply: FastifyReply) {
    const provided = Buffer.from(request.headers.authorization ?? "");
    if (!expected || provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      return reply.code(401).send({ error: "unauthorized" });
    }
  }
  const options = { onRequest: authorize, bodyLimit: 16_384 };
  app.post("/internal/ops/events", options, async (request, reply) => {
    const parsed = opsEventSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(422).send({ error: "invalid_event" });
    await record(pool, "event", parsed.data);
    return reply.code(204).send();
  });
  app.post("/internal/ops/runs", options, async (request, reply) => {
    const parsed = opsRunSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(422).send({ error: "invalid_run" });
    await record(pool, "run", parsed.data);
    return reply.code(204).send();
  });
  app.get("/internal/ops", { onRequest: authorize }, async (request, reply) => {
    const query = windowQuery.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: "invalid_window" });
    return snapshot(pool, Number(query.data.hours));
  });
}
