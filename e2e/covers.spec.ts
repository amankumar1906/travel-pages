import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { andSaved, day, editorReady, importTrip, tripId } from "./helpers";

const tripHeader = (page: Page) => page.locator("header[data-cover]").filter({ visible: true });

async function openGallery(page: Page) {
  if (new URL(page.url()).pathname.startsWith("/i/")) {
    await page.getByRole("button", { name: "Trip options" }).click();
  }
  await page.getByRole("button", { name: "Change cover" }).click();
  const gallery = page.getByRole("dialog", { name: "Trip cover" });
  await expect(gallery).toBeVisible();
  return gallery;
}

async function saveCopy(page: Page) {
  await page.getByRole("button", { name: "Save a copy" }).click();
  await editorReady(page);
}

test.describe("trip cover", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/example");
    await expect(day(page, 1)).toHaveAccessibleName(/^Day 1\s+Fri 2 Apr/);
    await expect(tripHeader(page)).toHaveCount(1);
    await expect(page.getByRole("region", { name: /^Day \d+\b/ }).locator("header[data-cover]")).toHaveCount(0);
  });

  test("keeps a gallery choice in a saved copy and distinguishes removal from reset", async ({ page }) => {
    const header = tripHeader(page);
    const gallery = await openGallery(page);
    await gallery.getByRole("button", { name: "Coast" }).click();
    await expect(gallery).toBeHidden();
    await expect(header).toHaveAttribute("data-cover", "coast");

    await saveCopy(page);
    await page.reload();
    await expect(header).toHaveAttribute("data-cover", "coast");

    const remove = await openGallery(page);
    await andSaved(page, () => remove.getByRole("button", { name: "Remove photo" }).click());
    await page.reload();
    await expect(header).toHaveAttribute("data-cover", "plain");

    const reset = await openGallery(page);
    await andSaved(page, () => reset.getByRole("button", { name: "Use default" }).click());
    await page.reload();
    await expect(header).toHaveAttribute("data-cover", "alpine");
  });

  test("saves an uploaded photo with the trip and reopens it after reload", async ({ page }) => {
    const header = tripHeader(page);
    const gallery = await openGallery(page);
    // This source photo exceeds the cover size limit and must be compressed before storage.
    const photo = path.resolve(__dirname, "../apps/web/src/assets/garden.webp");
    await gallery.getByLabel("Upload photo").setInputFiles(photo);
    await expect(gallery).toBeHidden();
    await expect(header).toHaveAttribute("data-cover", "upload");

    await saveCopy(page);
    await page.reload();
    await expect(header).toHaveAttribute("data-cover", "upload");
    const response = await page.request.get(`/api/trips/${tripId(page)}`);
    expect(response.ok()).toBe(true);
    const { trip } = await response.json();
    expect(trip.cover).toMatch(/^data:image\/(jpeg|webp);base64,/);
    for (const day of trip.days) expect(day).not.toHaveProperty("cover");
  });
});

test("follows the Day 3 postcard and reaches Day 4 in the saved copy", async ({ page, isMobile }) => {
  await page.goto("/");
  await page.getByRole("link", { name: /Higashiyama, view day 3/ }).click();
  await expect(page).toHaveURL("/example#day-3");
  await expect(day(page, 3).getByRole("heading")).toBeInViewport();
  await saveCopy(page);
  const nav = page.getByRole("navigation", { name: "Itinerary days" });
  if (isMobile) {
    await nav.getByRole("link", { name: /^Day 4/ }).click();
  } else {
    await expect(nav).toBeHidden();
  }
  await expect(day(page, 4).getByRole("heading")).toBeInViewport();
  const gallery = await openGallery(page);
  await gallery.press("Escape");
  await expect(page.getByRole("button", { name: "Trip options" })).toBeFocused();
});

test("legacy day covers survive changing the trip cover", async ({ page }) => {
  await importTrip(page, JSON.stringify({
    title: "Old trip",
    days: [
      { date: "2027-04-02", activities: [], cover: "island" },
      { date: "2027-04-03", activities: [], cover: "river" },
    ],
  }));
  await expect(tripHeader(page)).toHaveAttribute("data-cover", "island");
  const gallery = await openGallery(page);
  await andSaved(page, () => gallery.getByRole("button", { name: "Desert" }).click());
  await page.reload();
  await expect(tripHeader(page)).toHaveAttribute("data-cover", "desert");
  const response = await page.request.get(`/api/trips/${tripId(page)}`);
  const { trip } = await response.json();
  expect(trip.cover).toBe("desert");
  expect(trip.days.map((day: { cover: string }) => day.cover)).toEqual(["island", "river"]);
});
