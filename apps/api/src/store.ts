import type { StoredTrip, Thread, Trip } from "@itinerary/schema";
import type { QueryResultRow } from "pg";
import type { Pool } from "./db.ts";

type Save =
  | { trip: Trip; expected: string; thread?: never }
  | { trip?: Trip; expected: string; thread: Thread };
export type SaveResult = StoredTrip | "conflict" | null;

/** Where trips are kept. The API only knows this interface. */
export interface TripStore {
  create(trip: Trip, thread?: Thread): Promise<StoredTrip>;
  get(id: string): Promise<StoredTrip | null>;
  /** Null when no trip has this id. A stale version never changes the row. */
  save(id: string, edit: Save): Promise<SaveResult>;
  remove(id: string, expected: string): Promise<"deleted" | "conflict" | null>;
  /** Resolves when the store can answer queries. */
  ping(): Promise<void>;
}

/** The database could not be reached or refused the query. */
export class StorageError extends Error {
  constructor(cause: unknown) {
    super("The database is not reachable right now.", { cause });
    this.name = "StorageError";
  }
}

type Row = { id: string; doc: Trip; thread: Thread | null; updated_at: Date };

const toStored = (row: Row): StoredTrip => ({
  id: row.id,
  trip: row.doc,
  ...(row.thread !== null && { thread: row.thread }),
  updatedAt: row.updated_at.toISOString(),
});

/** One row per trip in PostgreSQL. The database assigns the id. */
export class PostgresTripStore implements TripStore {
  readonly #pool: Pool;

  constructor(pool: Pool) {
    this.#pool = pool;
  }

  async create(trip: Trip, thread?: Thread): Promise<StoredTrip> {
    const rows = await this.#query<Row>(
      "INSERT INTO trips (doc, thread) VALUES ($1::jsonb, $2::jsonb) RETURNING id, doc, thread, updated_at",
      [JSON.stringify(trip), thread ? JSON.stringify(thread) : null],
    );
    return toStored(rows[0]);
  }

  async get(id: string): Promise<StoredTrip | null> {
    const rows = await this.#query<Row>("SELECT id, doc, thread, updated_at FROM trips WHERE id = $1", [id]);
    return rows[0] ? toStored(rows[0]) : null;
  }

  async save(id: string, { expected, trip, thread }: Save): Promise<SaveResult> {
    // Compare at JavaScript Date precision and advance at least one full tick.
    // PostgreSQL rechecks the predicate if a competing writer wins the row lock.
    // Keep the pending proposal only if the indexed days it relies on still
    // match. A stay covers the nights before checkout, plus the checkout date.
    // Compare inside the same versioned UPDATE to avoid a read/write race.
    const rows = await this.#query<Row>(
      `UPDATE trips
          SET doc = COALESCE($2::jsonb, doc),
              thread = CASE
                WHEN $3::jsonb IS NOT NULL THEN $3::jsonb
                WHEN thread IS NOT NULL AND (doc->'days') IS DISTINCT FROM ($2::jsonb->'days')
                  THEN (thread - 'planning') || jsonb_build_object(
                    'suggestions', '[]'::jsonb, 'dismissed', '[]'::jsonb,
                    'pending', CASE WHEN thread #> '{pending,change}' IS NOT NULL
                      AND jsonb_array_length(doc->'days') = jsonb_array_length($2::jsonb->'days')
                      AND NOT EXISTS (
                        SELECT 1
                        FROM jsonb_to_record(thread #> '{pending,change}') AS p(kind text, day bigint, "toDay" bigint),
                             generate_series(0, jsonb_array_length(doc->'days') - 1) AS days(i)
                        WHERE CASE
                          WHEN p.kind = 'stay' AND i = p."toDay"
                            THEN (doc->'days'->i->'date') IS DISTINCT FROM ($2::jsonb->'days'->i->'date')
                          WHEN i = p.day OR (p.kind = 'move' AND i = p."toDay")
                            OR (p.kind = 'stay' AND i BETWEEN p.day AND p."toDay" - 1)
                            THEN (doc->'days'->i) IS DISTINCT FROM ($2::jsonb->'days'->i)
                          ELSE false
                        END
                      ) THEN thread->'pending' END)
                ELSE thread
              END,
              updated_at = GREATEST(clock_timestamp(), updated_at + interval '1 millisecond')
        WHERE id = $1
          AND date_trunc('milliseconds', updated_at) = $4::timestamptz
        RETURNING id, doc, thread, updated_at`,
      [id, trip ? JSON.stringify(trip) : null, thread ? JSON.stringify(thread) : null, expected],
    );
    if (rows[0]) return toStored(rows[0]);
    // This read only distinguishes 409 from 404. It never authorizes a write.
    if ((await this.#query("SELECT 1 FROM trips WHERE id = $1", [id])).length) return "conflict";
    return null;
  }

  async remove(id: string, expected: string): Promise<"deleted" | "conflict" | null> {
    // The row, its chat history (ON DELETE CASCADE) and the live notification
    // commit together. A stale revision deletes nothing and sends no event.
    const rows = await this.#query(
      `DELETE FROM trips
        WHERE id = $1 AND date_trunc('milliseconds', updated_at) = $2::timestamptz
        RETURNING pg_notify('travel_pages_live', json_build_object(
          'trip', id, 'event', json_build_object('type', 'deleted')
        )::text)`,
      [id, expected],
    );
    if (rows.length) return "deleted";
    if ((await this.#query("SELECT 1 FROM trips WHERE id = $1", [id])).length) return "conflict";
    return null;
  }

  async ping(): Promise<void> {
    await this.#query("SELECT 1", []);
  }

  async #query<T extends QueryResultRow>(sql: string, values: unknown[]): Promise<T[]> {
    try {
      return (await this.#pool.query<T>(sql, values)).rows;
    } catch (error) {
      throw new StorageError(error);
    }
  }
}
