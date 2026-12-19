import pg from "pg";
import { E2E_DATABASE_URL } from "./env";

/** Run one query against the test database, straight past the app. */
async function query<Row extends pg.QueryResultRow>(
  sql: string,
  values: unknown[] = [],
): Promise<Row[]> {
  const client = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await client.connect();
  try {
    return (await client.query<Row>(sql, values)).rows;
  } finally {
    await client.end();
  }
}

/**
 * How many stored trips carry this title. Specs run in parallel against one
 * database, so each counts only the trips it could have made itself.
 */
export async function countTripsTitled(title: string): Promise<number> {
  const rows = await query<{ count: string }>(
    "SELECT count(*) FROM trips WHERE doc->>'title' = $1",
    [title],
  );
  return Number(rows[0].count);
}

export async function clearTrips(): Promise<void> {
  await query("TRUNCATE trips CASCADE");
}
