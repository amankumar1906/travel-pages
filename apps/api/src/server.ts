/** Entry point: configuration, database, migrations, HTTP server, shutdown. */
import { buildApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { createPool } from "./db.ts";
import { attachLive } from "./live.ts";
import { migrate } from "./migrate.ts";
import { attachOps } from "./ops/ops.ts";
import { planningRoutes } from "./routes/index.ts";
import { site } from "./site.ts";
import { PostgresTripStore } from "./store.ts";

const config = loadConfig();
const pool = createPool(config, (error) => app.log.warn({ err: error }, "idle database connection lost"));
const app = buildApp({
  store: new PostgresTripStore(pool),
  logger: { level: config.LOG_LEVEL },
});

attachLive(app, pool);
attachOps(app, pool, process.env.OPS_TOKEN);
app.register(planningRoutes);
app.register(site);

async function shutdown(signal: string): Promise<void> {
  app.log.info({ signal }, "shutting down");
  // Stop taking requests, let the ones in flight finish, then drop the pool.
  await app.close();
  await pool.end();
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    shutdown(signal).then(
      () => process.exit(0),
      (error) => {
        app.log.error({ err: error }, "shutdown failed");
        process.exit(1);
      },
    );
  });
}

try {
  if (config.MIGRATE_ON_START) {
    const ran = await migrate(pool);
    if (ran.length) app.log.info({ migrations: ran }, "applied migrations");
  }
  await app.listen({ host: config.HOST, port: config.PORT });
} catch (error) {
  app.log.fatal({ err: error }, "could not start");
  await pool.end().catch(() => {});
  process.exit(1);
}
