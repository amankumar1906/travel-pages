import { opsDetailsSchema, opsEventSchema, opsSnapshotSchema, type OpsEvent, type OpsRun } from "@itinerary/schema";
import type { Pool } from "../db.ts";
import { StorageError } from "../store.ts";

// Any telemetry write purges expired details. Reads apply this cutoff too,
// even if a quiet deployment has received no writes since expiry.
const purgeDetails = "DELETE FROM ops_details WHERE recorded_at <= now() - interval '24 hours'";

// Both insertion and retention use the database clock across all replicas.
// A retry never refreshes the timestamp or overwrites an existing sample.
async function record(pool: Pool, kind: "event" | "run", { id, ...payload }: OpsEvent | OpsRun) {
  try {
    await pool.query(
      `WITH expired AS (DELETE FROM ops_samples WHERE recorded_at < now() - interval '14 days'),
       expired_details AS (${purgeDetails})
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
export async function snapshot(pool: Pool, hours: number) {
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

// Validate even internal writes. A future change to tracing must not put
// prompts or a private address in the ordinary request log.
export async function recordEvent(pool: Pool, input: unknown) {
  const parsed = opsEventSchema.safeParse(input);
  if (!parsed.success || Buffer.byteLength(JSON.stringify(parsed.data)) > 16_384) {
    throw new Error("Invalid operations event");
  }
  return record(pool, "event", parsed.data);
}

export async function recordRun(pool: Pool, run: OpsRun) {
  return record(pool, "run", run);
}

export async function recordDetails(pool: Pool, input: unknown) {
  const parsed = opsDetailsSchema.safeParse(input);
  if (!parsed.success || Buffer.byteLength(JSON.stringify(parsed.data)) > 1_500_000) {
    throw new Error("Invalid operations details");
  }
  const { id, ...payload } = parsed.data;
  await pool.query(
    `WITH expired AS (${purgeDetails} RETURNING id)
     INSERT INTO ops_details (id, payload)
     SELECT $1::uuid, $2::json WHERE NOT EXISTS (SELECT 1 FROM expired WHERE id = $1)
     ON CONFLICT (id) DO NOTHING`,
    [id, JSON.stringify(payload)],
  ).catch(error => { throw new StorageError(error); });
}

export async function readDetails(pool: Pool, id: string) {
  const { rows } = await pool.query<{ payload: object }>(
    `SELECT payload FROM ops_details WHERE id = $1 AND recorded_at > now() - interval '24 hours'`,
    [id],
  ).catch(error => { throw new StorageError(error); });
  if (!rows.length) return null;
  return opsDetailsSchema.parse({ ...rows[0].payload, id });
}
