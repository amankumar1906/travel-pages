import { expect, test, type Page } from "@playwright/test";
import { editorReady, EXAMPLE_JSON, importTrip } from "./helpers";

async function openChat(page: Page) {
  await page.getByRole("button", { name: "Travelbot", exact: true }).click();
  return page.getByRole("dialog", { name: "Travelbot", exact: true });
}

test("Travelbot can turn logging off and on across reloads without a dashboard session", async ({ page }) => {
  await importTrip(page, EXAMPLE_JSON);
  const chat = await openChat(page);
  const disable = chat.getByRole("button", { name: "Turn off logging in this browser" });
  const enable = chat.getByRole("button", { name: "Turn on logging" });
  await expect(chat).toContainText("Staff can review redacted AI requests and replies for 24 hours.");
  await disable.click();
  await expect(enable).toBeEnabled();
  await page.reload();
  await editorReady(page);
  await openChat(page);
  await expect(chat).toContainText("AI logging is off in this browser.");
  await enable.click();
  await expect(disable).toBeEnabled();
  await page.reload();
  await editorReady(page);
  await openChat(page);
  await expect(disable).toBeEnabled();
});

test("a failed opt-out never claims logging is off", async ({ page }) => {
  await page.route("**/api/plan/capture", route => route.request().method() === "POST"
    ? route.fulfill({ status: 503 }) : route.continue());
  await importTrip(page, EXAMPLE_JSON);
  const chat = await openChat(page);
  const disable = chat.getByRole("button", { name: "Turn off logging in this browser" });
  await disable.click();
  await expect(chat).toContainText("Couldn’t confirm AI logging.");
  await chat.getByRole("button", { name: "Check again" }).click();
  await expect(disable).toBeEnabled();
});

test("a choice before the first plan stays in effect through dashboard login and logout", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Create itinerary", exact: true }).click();
  await page.getByRole("button", { name: /^Plan with Travelbot/ }).click();
  await page.getByRole("button", { name: "Turn off logging in this browser" }).click();
  await expect(page.getByRole("button", { name: "Turn on logging" })).toBeEnabled();
  expect((await page.request.get("/api/ops")).status()).toBe(401);
  await page.goto("/ops");
  await page.getByLabel("Access key").fill(process.env.E2E_OPS_KEY!);
  await page.getByRole("button", { name: "Open dashboard" }).click();
  await page.getByRole("button", { name: "Request log" }).click();
  const capture = page.getByRole("switch", { name: "Capture my calls" });
  await expect(capture).toBeEnabled();
  await expect(capture).not.toBeChecked();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Access key")).toBeVisible();
  expect((await (await page.request.get("/api/plan/capture")).json()).enabled).toBe(false);
});
