import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "../src/db.ts";
import { migrate } from "../src/migrate.ts";
import { resetDatabase, testPool } from "./database.ts";

let pool: Pool;

beforeAll(async () => {
  pool = testPool();
  await resetDatabase(pool);
});

afterAll(async () => {
  await pool.end();
});

describe("migrate", () => {
  it("applies each migration once and records it", async () => {
    expect(await migrate(pool)).toEqual(["001_create_trips.sql"]);
    expect(await migrate(pool)).toEqual([]);

    const recorded = await pool.query("SELECT name FROM schema_migrations ORDER BY name");
    expect(recorded.rows).toEqual([{ name: "001_create_trips.sql" }]);
  });

  it("creates the trips table with a generated id", async () => {
    const inserted = await pool.query(`INSERT INTO trips (doc) VALUES ('{"title":"x"}') RETURNING id`);
    expect(inserted.rows[0].id).toMatch(/^[0-9a-f-]{36}$/);
    await pool.query("TRUNCATE trips");
  });

  it("is safe to run from several processes at once", async () => {
    await resetDatabase(pool);
    const runs = await Promise.all([migrate(pool), migrate(pool), migrate(pool)]);
    // Exactly one run applies the migration. The others wait, then find it done.
    expect(runs.flat()).toEqual(["001_create_trips.sql"]);
  });
});
