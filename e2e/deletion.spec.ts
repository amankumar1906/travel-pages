import { expect, test, type Page } from "@playwright/test";
import { EXAMPLE_JSON, day, importTrip, saveStatus, titleField, tripId } from "./helpers";

const options = (page: Page) => page.getByRole("button", { name: "Trip options" });
const remove = (page: Page) => page.getByRole("button", { name: "Delete itinerary" });
const confirm = (page: Page) => page.getByRole("dialog", { name: "Delete itinerary?" });

async function openConfirmation(page: Page) {
  await options(page).click();
  await remove(page).click();
  await expect(confirm(page)).toBeVisible();
}

test("the public example keeps its cover control and cannot be deleted", async ({ page }) => {
  await page.goto("/example");
  await expect(day(page, 1)).toBeVisible();
  await expect(page.getByRole("button", { name: "Change cover" })).toBeVisible();
  await expect(options(page)).toHaveCount(0);
  await expect(remove(page)).toHaveCount(0);
});

test("Escape and Cancel keep the shared itinerary and return focus to Trip options", async ({ page }) => {
  await importTrip(page, EXAMPLE_JSON);
  const deletes: string[] = [];
  page.on("request", req => { if (req.method() === "DELETE") deletes.push(req.url()); });
  await openConfirmation(page);
  await expect(confirm(page)).toContainText("Lisbon and its chats for everyone");
  await expect(confirm(page).getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(options(page)).toBeFocused();
  await openConfirmation(page);
  await confirm(page).getByRole("button", { name: "Cancel" }).click();
  await expect(options(page)).toBeFocused();
  await page.reload();
  await expect(titleField(page)).toHaveValue("Lisbon");
  expect(deletes).toEqual([]);
});

test("a confirmed deletion sends the displayed revision once and closes another editor", async ({ page, browser }) => {
  await importTrip(page, EXAMPLE_JSON);
  const path = "/api/trips/" + tripId(page);
  const { updatedAt } = await (await page.request.get(path)).json();
  const peer = await browser.newPage({ viewport: page.viewportSize() });
  try {
    await peer.goto(page.url());
    await expect(peer.getByRole("button", { name: "Trip chat", exact: true })).toHaveAttribute("data-peer-count", "2");
    await openConfirmation(page);
    const deleted = page.waitForResponse(response => response.request().method() === "DELETE");
    await remove(page).click();
    const response = await deleted;
    expect(response.status()).toBe(204);
    expect(response.request().headers()["x-trip-version"]).toBe(updatedAt);
    expect(response.request().postData()).toBeNull();
    await expect(page).toHaveURL("/");
    await expect(peer.getByRole("heading", { name: "Itinerary deleted" })).toBeVisible();
    await expect(titleField(peer)).toHaveCount(0);
    expect((await page.request.get(path)).status()).toBe(404);
    await peer.getByRole("link", { name: "create or open an itinerary" }).click();
    await expect(peer).toHaveURL("/");
  } finally {
    await peer.close();
  }
});

test("deletion waits for pending edits and never retries a stale confirmation", async ({ page }) => {
  await importTrip(page, EXAMPLE_JSON);
  const path = "/api/trips/" + tripId(page);
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  let deletes = 0;
  await page.route("**" + path, async route => {
    if (route.request().method() === "PUT") await hold;
    if (route.request().method() === "DELETE") {
      deletes++;
      const { trip, updatedAt } = await (await page.request.get(path)).json();
      // A collaborator commits a change after confirmation, before DELETE lands.
      const changed = await page.request.put(path, {
        headers: { "X-Trip-Version": updatedAt }, data: { ...trip, title: "Portugal together" },
      });
      expect(changed.ok()).toBe(true);
    }
    await route.continue();
  });
  await titleField(page).fill("Lisbon weekend");
  await expect(saveStatus(page)).toHaveText("Saving…");
  await options(page).click();
  try {
    await expect(remove(page)).toBeDisabled();
  } finally {
    release();
  }
  await expect(remove(page)).toBeEnabled();
  await remove(page).click();
  await expect(confirm(page)).toContainText("Lisbon weekend");
  const stale = page.waitForResponse(response => response.request().method() === "DELETE");
  await remove(page).click();
  expect((await stale).status()).toBe(409);
  await expect(confirm(page).getByRole("alert")).toContainText("itinerary changed");
  await expect(remove(page)).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(titleField(page)).toHaveValue("Portugal together");
  expect(deletes).toBe(1);
});

test("a paused draft can be deleted without running generation", async ({ page }) => {
  const response = await page.request.post("/api/trips/draft", { data: {
    plan: { title: "Lisbon", start: "2029-05-08", end: "2029-05-08", cover: "coast",
      preferences: "An afternoon walk", headings: ["Alfama"] },
    turns: [{ question: "Lisbon for a day", answer: "Explore Alfama." }],
  } });
  expect(response.status()).toBe(201);
  const { id } = await response.json();
  await page.goto("/i/" + id);
  await expect(page.getByRole("button", { name: "Resume planning" })).toBeVisible();
  await openConfirmation(page);
  await remove(page).click();
  await expect(page).toHaveURL("/");
  expect((await page.request.get("/api/trips/" + id)).status()).toBe(404);
});
