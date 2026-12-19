/**
 * Edits must survive the servers going away.
 *
 * This spec runs its own API and web processes so it can kill them without
 * disturbing the other specs. It needs the web app to be built already, which
 * the shared web server in playwright.config.ts takes care of.
 */
import { type ChildProcess, spawn } from "node:child_process";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { E2E_DATABASE_URL } from "./env";
import {
  andSaved,
  day,
  editorReady,
  EXAMPLE_JSON,
  saveFailure,
  saveStatus,
  stop,
  titleField,
  toggle,
} from "./helpers";

const ROOT = path.resolve(__dirname, "..");
const API_DIR = path.join(ROOT, "apps", "api");
const WEB_DIR = path.join(ROOT, "apps", "web");
const API_PORT = 4311;
const WEB_PORT = 3211;
const API = `http://127.0.0.1:${API_PORT}`;
const WEB = `http://127.0.0.1:${WEB_PORT}`;

function startApi(): ChildProcess {
  return spawn(process.execPath, ["src/server.ts"], {
    cwd: API_DIR,
    env: {
      ...process.env,
      DATABASE_URL: E2E_DATABASE_URL,
      HOST: "127.0.0.1",
      PORT: String(API_PORT),
      LOG_LEVEL: "silent",
    },
    stdio: "ignore",
  });
}

function startWeb(): ChildProcess {
  const next = require.resolve("next/dist/bin/next", { paths: [WEB_DIR] });
  return spawn(process.execPath, [next, "start", "--port", String(WEB_PORT)], {
    cwd: WEB_DIR,
    env: { ...process.env, API_URL: API },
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
let web: ChildProcess;

test.beforeAll(async () => {
  api = startApi();
  web = startWeb();
  await Promise.all([reachable(`${API}/readyz`), reachable(WEB)]);
});

test.afterAll(async () => {
  await Promise.all([crash(api), crash(web)]);
});

test("edits survive the API and the web server restarting", async ({ page, context }) => {
  test.setTimeout(120_000);

  await page.goto("/");
  const open = page.getByRole("region", { name: "Open itinerary" });
  await expect(open.getByRole("button", { name: "Open itinerary" })).toBeEnabled();
  await open.getByLabel("Itinerary JSON").fill(EXAMPLE_JSON);
  await open.getByRole("button", { name: "Open itinerary" }).click();
  await editorReady(page);
  const url = page.url();

  await toggle(stop(day(page, 1), "Lunch")).click();
  await andSaved(page, () => day(page, 1).getByLabel(/^Time/).fill("13:30"));

  // The API goes down mid-session. The next edit cannot be saved, and says so.
  await crash(api);
  await titleField(page).fill("Lisbon, after the outage");
  await expect(saveFailure(page)).toContainText("The itinerary service is not reachable right now.");
  await expect(saveStatus(page)).toHaveText("Not saved");

  // A fresh tab cannot load the trip either, and offers to try again.
  const second = await context.newPage();
  await second.goto(url);
  await expect(second.getByRole("heading", { name: "Could not load this itinerary" })).toBeVisible();

  // The API comes back. The first tab's edit goes through on its own retry.
  api = startApi();
  await reachable(`${API}/readyz`);
  await expect(saveStatus(page)).toHaveText("Saved", { timeout: 30_000 });
  await expect(saveFailure(page)).toHaveCount(0);

  await second.getByRole("button", { name: "Try again" }).click();
  await expect(titleField(second)).toHaveValue("Lisbon, after the outage");
  await second.close();

  // Now everything restarts. Only the database still holds the trip.
  await Promise.all([crash(api), crash(web)]);
  api = startApi();
  web = startWeb();
  await Promise.all([reachable(`${API}/readyz`), reachable(WEB)]);

  const fresh = await context.newPage();
  await fresh.goto(url);
  await expect(titleField(fresh)).toHaveValue("Lisbon, after the outage");
  const lunch = stop(day(fresh, 1), "Lunch");
  await expect(toggle(lunch)).toContainText("13:30");
  await expect(toggle(lunch)).toContainText("Market Hall");
  await expect(day(fresh, 2).getByText("Nothing planned yet.")).toBeVisible();
});
