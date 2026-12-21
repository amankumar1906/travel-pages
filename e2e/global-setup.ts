import { clearTrips } from "./db";

/** Start every run from an empty trips table. The server is already up. */
export default async function globalSetup() {
  await clearTrips();
}
