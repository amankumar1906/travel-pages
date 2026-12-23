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
  const capture = page.getByRole("switch", { name: "Capture my calls" });
  await expect(capture).toBeChecked();
  await expect(capture).toHaveAccessibleDescription(/On in this browser.*turn it off.*sample trips.*24 hours/i);
  await capture.click();
  await expect(capture).not.toBeChecked();
  await page.reload();
  await page.getByRole("button", { name: "Request log" }).click();
  await expect(capture).toBeEnabled();
  await expect(capture).not.toBeChecked();
  await capture.click();
  await expect(capture).toBeChecked();
  await page.reload();
  await page.getByRole("button", { name: "Request log" }).click();
  await expect(capture).toBeChecked();
  await page.getByLabel("Request type").selectOption("brief");
  await page.getByRole("button", { name: /Trip outline/ }).first().click();
  await expect(page.getByText(/HTTP \d+/)).toBeVisible();
  await page.getByLabel("Request window").selectOption("1");
  await expect(page.getByRole("button", { name: "Refresh" })).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(capture).toBeChecked();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Access key")).toBeVisible();
  expect((await page.request.get("/api/ops")).status()).toBe(401);
});

test("model inspection loads only the selected trace, matches call numbers and keeps private text out of closed rows", async ({ page }) => {
  const now = new Date().toISOString();
  const trace = randomUUID(), evaluation = randomUUID(), expired = randomUUID();
  const model = (call: number) => ({ kind: "model", call, startMs: call * 500, durationMs: 250, ok: true });
  const row = {
    id: trace, at: now, task: "chat", capture: "operator", outcome: "ok", status: 200, durationMs: 1500,
    modelCalls: 2, mapsCalls: 0, tools: 0, days: 0, stops: 0, pins: 0, legs: 0, routed: 0, repairs: 0,
    adjusted: 0, conflicts: 0, savedMinutes: 0, proposal: false, issue: "none", evaluations: [],
    spans: [{ kind: "memory", startMs: 450, durationMs: 350, ok: true }, model(1), model(2)],
  };
  const call = (index: number, request: string, response: string) => ({
    index, model: "Travelbot", durationMs: 250, inputTokens: 204, outputTokens: 81, cachedTokens: 32,
    status: "completed", request, response,
  });
  const sample = { scenario: "memory_recall", result: "passed", pass: true, durationMs: 1500 };
  const fixtureRun = (version: string, traceId: string) => ({
    id: randomUUID(), version, at: now, cases: [{ ...sample, traceId }],
  });
  await page.route("**/api/ops?hours=*", route => route.fulfill({ json: {
    asOf: now, hours: 24, truncated: false,
    events: [row, { ...row, id: randomUUID(), capture: undefined, task: "draft" }],
    runs: [fixtureRun("abc1234", evaluation), fixtureRun("def5678", expired)],
  } }));
  const changes: boolean[] = [];
  await page.route("**/api/ops/capture", route => {
    if (route.request().method() === "POST") changes.push(route.request().postDataJSON().enabled);
    return route.fulfill({ json: { available: true, enabled: changes.at(-1) ?? true } });
  });
  const requests: string[] = [];
  await page.route("**/api/ops/details/*", route => {
    const id = route.request().url().split("/").at(-1)!;
    requests.push(id);
    if (id === expired) return route.fulfill({ status: 404 });
    return route.fulfill({ json: { id, source: id === trace ? "operator" : "evaluation",
      calls: id === trace ? [call(2,
        JSON.stringify({ input: [{ role: "user", content: { days: [] } }, { role: "user", content: "Which restaurant fits our plans for dinner after the walk at Santa Monica Pier?" }] }),
        JSON.stringify({ output: [{ type: "function_call", name: "locate_place", arguments: { name: "Noodle shop" } }] })), call(1, "Remember food preferences", "No meat")]
        : [call(1, "Check the dietary preference", "Pescatarian"), call(2, "Second input", "A second reply")] } });
  });
  await page.goto("/ops");
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
  await button("Request log").click();
  const capture = page.getByRole("switch", { name: "Capture my calls" });
  await expect(capture).toBeChecked();
  await button(/Day planning/).click();
  await expect(button(/Azure AI call/)).toHaveCount(0);
  await expect(page.getByText(/Capture applies only to new requests/)).toBeVisible();
  await expect(page.getByText(/Turn on Capture my calls/)).toHaveCount(0);
  await capture.click();
  await expect(capture).not.toBeChecked();
  await capture.click();
  await expect(capture).toBeChecked();
  expect(changes).toEqual([false, true]);
  await button(/Travelbot/).click();
  const second = button(/Azure AI call 2/);
  await expect(second).toBeVisible();
  expect(requests).toHaveLength(0);
  await second.click();
  await expect(page.getByText("Which restaurant fits our plans for dinner after the walk at Santa Monica Pier?", { exact: true })).toBeVisible();
  await expect(page.getByText("locate_place", { exact: true })).toBeVisible();
  expect(await page.getByText("Traveler", { exact: true }).evaluate(label => {
    const text = document.createRange();
    text.selectNodeContents(label);
    return text.getClientRects().length;
  })).toBe(1);
  await expect(page.getByLabel("Model request")).toContainText("Which restaurant fits our plans for dinner after the walk at Santa Monica Pier?");
  await expect(page.getByLabel("Model response")).toContainText("Noodle shop");
  await expect(page.getByText("No meat")).toHaveCount(0);
  expect(requests).toEqual([trace]);
  await button(/Azure AI call 1/).click();
  await expect(page.getByText("No meat")).toBeVisible();
  await expect(page.getByText("Which restaurant fits our plans for dinner after the walk at Santa Monica Pier?")).toHaveCount(0);
  await button(/Travelbot/).click();
  await expect(page.getByText("No meat")).toHaveCount(0);

  await button("Evaluations").click();
  const inspect = button(/Model calls/);
  await expect(inspect).toBeVisible();
  expect(requests).not.toContain(evaluation);
  await inspect.click();
  await expect(page.getByText("Pescatarian", { exact: true })).toBeVisible();
  await button("Call 2").click();
  await expect(page.getByText("A second reply")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByLabel("Evaluation run").selectOption({ index: 1 });
  await expect(page.getByText("A second reply")).toHaveCount(0);
  await inspect.click();
  await expect(page.getByText(/expired/i)).toBeVisible();
  expect(requests.at(-1)).toBe(expired);
});

test("a completed search with missing citations is distinct from a failed web tool", async ({ page }) => {
  const now = new Date().toISOString();
  const event = (webOutcome: string) => ({
    id: randomUUID(), at: now, task: "chat", outcome: "ok", status: 200, durationMs: 2500,
    modelCalls: 1, mapsCalls: 0, tools: 1, days: 0, stops: 0, pins: 0, legs: 0, routed: 0, repairs: 0,
    adjusted: 0, conflicts: 0, savedMinutes: 0, proposal: false, issue: "none", webSources: 0, webOutcome,
    evaluations: webOutcome === "continued" ? [] : [{ check: "sources", pass: false }],
    spans: [{ kind: "model", startMs: 0, durationMs: 2400, ok: true },
      { kind: "web", startMs: 300, durationMs: 1800, ok: webOutcome !== "failed" }],
  });
  await page.route("**/api/ops?hours=*", route => route.fulfill({ json: {
    asOf: now, hours: 24, truncated: false, runs: [], events: ["uncited", "placeholder", "failed", "continued"].map(event),
  } }));
  await page.goto("/ops");
  await page.getByRole("button", { name: "Request log" }).click();
  const entries = page.getByRole("button", { name: /Travelbot/ });
  await entries.nth(0).click();
  await expect(page.getByText(/Some or all of the reply lacked citations/)).toBeVisible();
  await expect(page.getByText("Web search · Failed")).toHaveCount(0);
  await entries.nth(1).click();
  await expect(page.getByText(/The model returned only UNVERIFIED/)).toBeVisible();
  await entries.nth(2).click();
  await expect(page.getByText("Web search · Failed")).toBeVisible();
  await entries.nth(3).click();
  await expect(page.getByText(/continued with another step before answering/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
