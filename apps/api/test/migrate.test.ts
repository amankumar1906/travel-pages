import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "../src/db.ts";
import { migrate } from "../src/migrate.ts";
import { resetDatabase, testPool } from "./database.ts";

const files = ["001_create_trips.sql", "002_review_thread.sql", "003_live.sql", "004_ops.sql", "005_ops_details.sql"];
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
    expect(await migrate(pool)).toEqual(files);
    expect(await migrate(pool)).toEqual([]);

    const recorded = await pool.query("SELECT name FROM schema_migrations ORDER BY name");
    expect(recorded.rows).toEqual(files.map(name => ({ name })));
  });

  it("creates the trips table with a generated id", async () => {
    const inserted = await pool.query(`INSERT INTO trips (doc) VALUES ('{"title":"x"}') RETURNING id`);
    expect(inserted.rows[0].id).toMatch(/^[0-9a-f-]{36}$/);
    await pool.query("TRUNCATE trips CASCADE");
  });

  it("adds a nullable review without rewriting an existing trip or version", async () => {
    await migrate(pool);
    // Simulate a database that is still at migration 001.
    await pool.query("ALTER TABLE trips DROP COLUMN thread");
    await pool.query("DELETE FROM schema_migrations WHERE name = $1", [files[1]]);
    const { rows } = await pool.query(`INSERT INTO trips (doc) VALUES ('{"title":"Kyoto"}') RETURNING *`);
    expect(await migrate(pool)).toEqual([files[1]]);
    const upgraded = await pool.query("SELECT * FROM trips WHERE id = $1", [rows[0].id]);
    expect(upgraded.rows[0]).toEqual({ ...rows[0], thread: null });
  });

  it("is safe to run from several processes at once", async () => {
    await resetDatabase(pool);
    const runs = await Promise.all([migrate(pool), migrate(pool), migrate(pool)]);
    // Exactly one run applies the migration. The others wait, then find it done.
    expect(runs.flat()).toEqual(files);
  });
});
