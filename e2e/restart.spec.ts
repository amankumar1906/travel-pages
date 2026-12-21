// Run one isolated Fastify process so crashing it cannot affect other tests.
import { type ChildProcess, spawn } from "node:child_process";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { E2E_DATABASE_URL } from "./env";
import {
  andSaved,
  day,
  editStop,
  EXAMPLE_JSON,
  importTrip,
  saveFailure,
  saveStatus,
  stop,
  titleField,
  toggle,
} from "./helpers";

const ROOT = path.resolve(__dirname, "..");
const API_DIR = path.join(ROOT, "apps", "api");
const WEB_PORT = 3211;
const WEB = `http://127.0.0.1:${WEB_PORT}`;

function startServer(): ChildProcess {
  return spawn(process.execPath, ["src/server.ts"], {
    cwd: API_DIR,
    env: {
      ...process.env,
      DATABASE_URL: E2E_DATABASE_URL,
      HOST: "127.0.0.1",
      PORT: String(WEB_PORT),
      LOG_LEVEL: "silent",
    },
    stdio: "ignore",
  });
}

async function reachable(url: string): Promise<void> {
  await expect(async () => {
    const response = await fetch(url);
    expect(response.ok).toBe(true);
  }).toPass({ timeout: 30_000 });
}

/** Kill without a chance to clean up, the way a crash or power cut would. */
async function crash(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const gone = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGKILL");
  await gone;
}

test.use({ baseURL: WEB });
test.describe.configure({ mode: "serial" });

let api: ChildProcess;

test.beforeAll(async () => {
  api = startServer();
  await reachable(`${WEB}/readyz`);
});

test.afterAll(async () => {
  await crash(api);
});

test("edits survive a Fastify restart", async ({ page, context }) => {
  test.setTimeout(120_000);

  await importTrip(page, EXAMPLE_JSON);
  const url = page.url();

  const draft = await editStop(stop(day(page, 1), "Lunch"));
  await draft.getByLabel(/^Time/).fill("13:30");
  await andSaved(page, () => draft.getByRole("button", { name: "Save changes" }).click());

  // The API goes down mid-session. The next edit cannot be saved, and says so.
  await crash(api);
  await titleField(page).fill("Lisbon, after the outage");
  await expect(saveFailure(page)).toContainText("Could not reach the server.");
  await expect(saveStatus(page)).toHaveText("Not saved");

  // New requests fail until the same server can serve both HTML and data.
  await expect(fetch(url)).rejects.toThrow();

  // The API comes back. The first tab's edit goes through on its own retry.
  api = startServer();
  await reachable(`${WEB}/readyz`);
  await expect(saveStatus(page)).toHaveText("Saved", { timeout: 30_000 });
  await expect(saveFailure(page)).toHaveCount(0);

  // Now everything restarts. Only the database still holds the trip.
  await crash(api);
  api = startServer();
  await reachable(`${WEB}/readyz`);

  const fresh = await context.newPage();
  await fresh.goto(url);
  await expect(titleField(fresh)).toHaveValue("Lisbon, after the outage");
  const lunch = stop(day(fresh, 1), "Lunch");
  await expect(toggle(lunch)).toContainText("13:30");
  await expect(toggle(lunch)).toContainText("Market Hall");
  await expect(day(fresh, 2).getByText("Nothing planned yet.")).toBeVisible();
});
