import { defineConfig, devices } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { E2E_DATABASE_URL, WEB_PORT, WEB_URL } from "./e2e/env";

const reuseExistingServer = !process.env.CI;
// Short-lived test credentials shared by the local server and workers.
const opsToken = process.env.E2E_OPS_TOKEN ??= randomUUID();
const opsKey = process.env.E2E_OPS_KEY ??= randomUUID();

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: "list",
  use: {
    baseURL: WEB_URL,
    trace: "off",
  },
  projects: [
    // Every UI spec runs twice: once at a desktop size and once as a phone.
    { name: "desktop", use: { ...devices["Desktop Chrome"] }, testIgnore: /restart\.spec/ },
    { name: "phone", use: { ...devices["Pixel 7"] }, testIgnore: /restart\.spec/ },
    // Starts and stops its own server, so it runs once on a separate port.
    { name: "restart", use: { ...devices["Desktop Chrome"] }, testMatch: /restart\.spec/ },
  ],
  webServer: {
    command: "npm run build && npm start",
    url: `${WEB_URL}/readyz`,
    env: {
      DATABASE_URL: E2E_DATABASE_URL,
      OPS_TOKEN: opsToken,
      OPS_VIEW_KEY: opsKey,
      AZURE_OPENAI_API_KEY: "",
      AZURE_MAPS_KEY: "",
      HOST: "127.0.0.1",
      PORT: String(WEB_PORT),
      LOG_LEVEL: "warn",
    },
    reuseExistingServer,
    timeout: 120_000,
    stdout: "ignore",
    stderr: "pipe",
  },
});
