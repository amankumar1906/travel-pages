import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";

test("operations is unlinked and protected, with read-only sessions, traces and separate eval results", async ({ page }) => {
  for (const path of ["/", "/example"]) {
    await page.goto(path);
    await expect(page.locator('a[href*="/ops"]')).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^(ops|operations)$/i })).toHaveCount(0);
  }
  await page.goto("/ops");
  await expect(page.getByLabel("Access key")).toBeVisible();
  expect((await page.request.get("/api/ops")).status()).toBe(401);
  await page.getByLabel("Access key").fill("wrong");
  await page.getByRole("button", { name: "Open dashboard" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("didn’t work");
  const ask = { task: "brief", today: "2026-12-20", turns: [], message: "Do not retain this private text" };
  // Test services have no model keys. Even a rejected provider call should get a trace.
  const trace = await page.request.post("/api/plan", { data: ask });
  expect(trace.headers()["x-trace-id"]).toBeTruthy();
  const run = { id: randomUUID(), version: "0123456", cases: [
    { scenario: "flight", result: "mismatch", pass: false, durationMs: 3150 },
    { scenario: "la_dates", result: "passed", pass: true, durationMs: 1500 },
    { scenario: "memory_recall", result: "passed", pass: true, durationMs: 4800 },
    { scenario: "memory_correction", result: "passed", pass: true, durationMs: 1100 },
    { scenario: "memory_avoid", result: "passed", pass: true, durationMs: 3200 },
    { scenario: "memory_board", result: "passed", pass: true, durationMs: 950 },
  ] };
  const submission = await page.request.post("/api/ops/runs", { data: run,
    headers: { Authorization: "Bearer " + process.env.E2E_OPS_TOKEN } });
  expect(submission.status()).toBe(204);
  await page.getByLabel("Access key").fill(process.env.E2E_OPS_KEY!);
  await page.getByRole("button", { name: "Open dashboard" }).click();
  await expect(page.getByRole("heading", { name: "Request activity" })).toBeVisible();
  const snapshot = await page.request.get("/api/ops");
  expect(snapshot.status()).toBe(200);
  const log = await snapshot.text();
  expect(log).not.toContain(ask.message);
  expect(log).toContain(trace.headers()["x-trace-id"]);
  expect(log).toContain(run.id);
  expect((await page.request.post("/api/ops/runs", { data: run })).status()).toBe(401);
  await page.getByRole("button", { name: "Evaluations", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Trip memory", exact: true })).toBeVisible();
  for (const name of ["Recall a dietary preference", "Use a corrected preference", "Respect a rejected stop",
    "Prioritize the current board", "Read an overnight flight"]) {
    await expect(page.getByRole("heading", { name })).toBeVisible();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.getByText("Mismatch", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Request log" }).click();
  await page.getByLabel("Request type").selectOption("brief");
  await page.getByRole("button", { name: /Trip outline/ }).first().click();
  await expect(page.getByText(/HTTP \d+/)).toBeVisible();
  await page.getByLabel("Request window").selectOption("1");
  await expect(page.getByRole("button", { name: "Refresh" })).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Access key")).toBeVisible();
  expect((await page.request.get("/api/ops")).status()).toBe(401);
});
