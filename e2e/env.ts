/** Ports and database the browser tests run against. */
export const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3210);
export const API_PORT = Number(process.env.E2E_API_PORT ?? 4310);

export const WEB_URL = `http://127.0.0.1:${WEB_PORT}`;
export const API_URL = `http://127.0.0.1:${API_PORT}`;

/** The compose file's database for browser tests. Override to point elsewhere. */
export const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? "postgres://itinerary:itinerary@127.0.0.1:5432/itinerary_e2e";
