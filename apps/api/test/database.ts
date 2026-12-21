import { createPool, type Pool } from "../src/db.ts";

/** The compose file's test database. Override to point somewhere else. */
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgres://itinerary:itinerary@127.0.0.1:5432/itinerary_test";

export function testPool(): Pool {
  return createPool({
    DATABASE_URL: TEST_DATABASE_URL,
    DATABASE_SSL: "disable",
    DATABASE_POOL_MAX: 4,
  });
}

/** Drop everything the migrations create, for a run that starts from nothing. */
export async function resetDatabase(pool: Pool): Promise<void> {
  await pool.query("DROP TABLE IF EXISTS ops_details, ops_samples, trip_messages, trips, schema_migrations");
}

export async function countTrips(pool: Pool): Promise<number> {
  const result = await pool.query<{ count: string }>("SELECT count(*) FROM trips");
  return Number(result.rows[0].count);
}
