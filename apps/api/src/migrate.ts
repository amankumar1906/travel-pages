/**
 * Applies the SQL files in `migrations/` in name order, once each.
 *
 * Run directly (`npm run migrate`) or call `migrate()` at startup. An advisory
 * lock makes concurrent runs wait for each other instead of colliding.
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.ts";
import { createPool, type Pool } from "./db.ts";

const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations", import.meta.url));

// Any constant works. It only has to be the same for every process that migrates.
const LOCK_ID = 4_815_162_342;

/** Returns the names of the migrations this call applied. */
export async function migrate(pool: Pool, directory = MIGRATIONS_DIR): Promise<string[]> {
  const files = (await readdir(directory)).filter((name) => name.endsWith(".sql")).sort();
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [LOCK_ID]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name       text        PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    const done = await client.query<{ name: string }>("SELECT name FROM schema_migrations");
    const applied = new Set(done.rows.map((row) => row.name));

    const ran: string[] = [];
    for (const name of files) {
      if (applied.has(name)) continue;
      const sql = await readFile(path.join(directory, name), "utf8");
      // Each migration commits together with its own record, or not at all.
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [name]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw new Error(`Migration ${name} failed`, { cause: error });
      }
      ran.push(name);
    }
    return ran;
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [LOCK_ID]).catch(() => {});
    client.release();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pool = createPool(loadConfig());
  try {
    const ran = await migrate(pool);
    console.log(ran.length ? `Applied: ${ran.join(", ")}` : "Nothing to apply.");
  } finally {
    await pool.end();
  }
}
