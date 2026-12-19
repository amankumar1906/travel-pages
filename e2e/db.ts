import pg from "pg";
import { E2E_DATABASE_URL } from "./env";

/** Run one query against the test database, straight past the app. */
async function query<Row extends pg.QueryResultRow>(sql: string): Promise<Row[]> {
  const client = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await client.connect();
  try {
    return (await client.query<Row>(sql)).rows;
  } finally {
    await client.end();
  }
}

/** How many trips the database holds. Used to prove a rejected import saved nothing. */
export async function countTrips(): Promise<number> {
  const rows = await query<{ count: string }>("SELECT count(*) FROM trips");
  return Number(rows[0].count);
}

export async function clearTrips(): Promise<void> {
  await query("TRUNCATE trips");
}
