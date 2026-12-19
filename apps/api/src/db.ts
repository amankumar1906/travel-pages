import pg from "pg";
import type { Config } from "./config.ts";

export type Pool = pg.Pool;

export function createPool(
  config: Pick<Config, "DATABASE_URL" | "DATABASE_SSL" | "DATABASE_POOL_MAX">,
  onIdleError: (error: Error) => void = () => {},
): Pool {
  const pool = new pg.Pool({
    connectionString: config.DATABASE_URL,
    ssl: config.DATABASE_SSL === "require" ? { rejectUnauthorized: true } : undefined,
    max: config.DATABASE_POOL_MAX,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
  });
  // An idle connection can drop when the database restarts. Without a
  // listener that would crash the process; the pool replaces it on next use.
  pool.on("error", onIdleError);
  return pool;
}
