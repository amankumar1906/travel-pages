import { clearTrips } from "./db";

/** Start every run from an empty trips table. The servers are already up. */
export default async function globalSetup() {
  await clearTrips();
}
