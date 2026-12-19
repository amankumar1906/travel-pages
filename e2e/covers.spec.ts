import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { andSaved, day, editorReady, tripId } from "./helpers";

async function openGallery(page: Page) {
  await day(page, 1).getByRole("button", { name: "Change cover" }).click();
  const gallery = page.getByRole("dialog");
  await expect(gallery).toBeVisible();
  return gallery;
}

async function saveCopy(page: Page) {
  await page.getByRole("button", { name: "Save a copy" }).click();
  await editorReady(page);
}

test.describe("day covers", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/example");
    await expect(day(page, 1)).toHaveAccessibleName(/^Day 1\s+Fri 2 Apr/);
  });

  test("keeps a gallery choice in a saved copy and distinguishes removal from reset", async ({ page }) => {
    const header = day(page, 1).locator("header[data-cover]");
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
    const header = day(page, 1).locator("header[data-cover]");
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
    expect(trip.days[0].cover).toMatch(/^data:image\/(jpeg|webp);base64,/);
  });
});

test("jumps to the correct day before and after saving a copy", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: /Higashiyama, view day 3/ }).click();
  await expect(day(page, 3).getByRole("heading")).toBeInViewport();
  await saveCopy(page);
  await page.getByRole("navigation", { name: "Itinerary days" })
    .getByRole("link", { name: /^Day 4/ }).click();
  await expect(day(page, 4).getByRole("heading")).toBeInViewport();
  await day(page, 4).getByRole("button", { name: "Change cover" }).click();
  await page.getByRole("dialog").press("Escape");
  await expect(day(page, 4).getByRole("button", { name: "Change cover" })).toBeFocused();
});
