import type { StoredTrip, Trip } from "@itinerary/schema";
import type { Pool } from "./db.ts";

/** Where trips are kept. The API only knows this interface. */
export interface TripStore {
  create(trip: Trip): Promise<StoredTrip>;
  get(id: string): Promise<StoredTrip | null>;
  /** Replace a trip's document. Null when no trip has this id. */
  update(id: string, trip: Trip): Promise<StoredTrip | null>;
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

type Row = { id: string; doc: Trip; updated_at: Date };

const toStored = (row: Row): StoredTrip => ({
  id: row.id,
  trip: row.doc,
  updatedAt: row.updated_at.toISOString(),
});

/** One JSONB document per trip in PostgreSQL. The database assigns the id. */
export class PostgresTripStore implements TripStore {
  readonly #pool: Pool;

  constructor(pool: Pool) {
    this.#pool = pool;
  }

  async create(trip: Trip): Promise<StoredTrip> {
    const rows = await this.#query(
      "INSERT INTO trips (doc) VALUES ($1::jsonb) RETURNING id, doc, updated_at",
      [JSON.stringify(trip)],
    );
    return toStored(rows[0]);
  }

  async get(id: string): Promise<StoredTrip | null> {
    const rows = await this.#query("SELECT id, doc, updated_at FROM trips WHERE id = $1", [id]);
    return rows[0] ? toStored(rows[0]) : null;
  }

  async update(id: string, trip: Trip): Promise<StoredTrip | null> {
    const rows = await this.#query(
      `UPDATE trips SET doc = $2::jsonb, updated_at = now()
       WHERE id = $1 RETURNING id, doc, updated_at`,
      [id, JSON.stringify(trip)],
    );
    return rows[0] ? toStored(rows[0]) : null;
  }

  async ping(): Promise<void> {
    await this.#query("SELECT 1 AS id, '{}'::jsonb AS doc, now() AS updated_at", []);
  }

  async #query(sql: string, values: unknown[]): Promise<Row[]> {
    try {
      return (await this.#pool.query<Row>(sql, values)).rows;
    } catch (error) {
      throw new StorageError(error);
    }
  }
}
