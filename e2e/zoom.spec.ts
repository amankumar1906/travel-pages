import { expect, test, type Page } from "@playwright/test";
import { andSaved, day, editStop, importTrip, saveStatus, stop, stops } from "./helpers";

const trip = JSON.stringify({
  title: "Ten days in Japan",
  days: Array.from({ length: 10 }, (_, i) => ({
    date: `2027-04-${i + 11}`,
    activities: [{ name: `Walk ${i + 1}` }],
  })),
});

const control = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const width = (page: Page) => page.locator("[data-column]").first().evaluate(el => el.getBoundingClientRect().width);

async function fit(page: Page) {
  await control(page, "Fit all days").click();
  const columns = page.locator("[data-column]");
  await expect(columns).toHaveCount(10);
  await expect(columns.first()).toBeInViewport({ ratio: 0.99 });
  await expect(columns.last()).toBeInViewport({ ratio: 0.99 });
  // Check all ten at once so wrapping or scrolling to the last day can't pass.
  await expect.poll(() => columns.evaluateAll(items => {
    const boxes = items.map(el => el.getBoundingClientRect());
    return boxes.every((box, i) => box.width > 0 && box.left >= -1 && box.right <= innerWidth + 1 &&
      Math.abs(box.top - boxes[0].top) < 1 && (!i || box.left >= boxes[i - 1].right - 1));
  })).toBe(true);
}

test("fit shows ten days in one row, zoom is local and the last stop stays editable", async ({ page }) => {
  await importTrip(page, trip);
  const writes: string[] = [];
  page.on("request", req => {
    if (req.method() !== "GET" && req.url().includes("/api/trips/")) writes.push(req.url());
  });
  const original = await width(page);
  await fit(page);
  const fitted = await width(page);
  expect(fitted).toBeLessThan(original);
  await control(page, "Zoom in").click();
  await expect.poll(() => width(page)).toBeGreaterThan(fitted + 1);
  await control(page, "Reset zoom").click();
  await expect.poll(() => width(page)).toBeCloseTo(original, 0);
  await control(page, "Zoom out").click();
  await expect.poll(() => width(page)).toBeLessThan(original - 1);

  await fit(page);
  const dialog = await editStop(stop(day(page, 10), "Walk 10"));
  await expect(saveStatus(page)).toHaveText("Saved");
  expect(writes).toEqual([]);
  await dialog.getByLabel("Name").fill("Sunset walk");
  await andSaved(page, () => dialog.getByRole("button", { name: "Save changes" }).click());
  await expect(stop(day(page, 10), "Sunset walk")).toBeInViewport();
  expect(writes).toHaveLength(1);
});

test("a pointer drop from Day 1 to Day 10 uses the fitted card positions", async ({ page, isMobile }) => {
  test.skip(isMobile, "Uses a mouse.");
  await importTrip(page, trip);
  await fit(page);
  await control(page, "Drag Walk 1").hover();
  const target = await stop(day(page, 10), "Walk 10").boundingBox();
  if (!target) throw new Error("Missing Day 10 drop target");
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 4, { steps: 20 });
  await andSaved(page, () => page.mouse.up());
  await expect(stops(day(page, 1))).toHaveCount(0);
  await expect(stops(day(page, 10))).toHaveText([/Walk 1(?!\d)/, /Walk 10/]);
});

test("a busy trip fits vertically and choosing a heading returns to the selected day", async ({ page }) => {
  const busy = JSON.parse(trip);
  for (const date of busy.days) {
    date.activities = Array.from({ length: 9 }, (_, i) => ({
      name: "Walk through the palace gardens " + (i + 1), time: (i + 10) + ":00",
    }));
  }
  await importTrip(page, JSON.stringify(busy));
  const original = await width(page);
  for (const n of [10, 7]) {
    await fit(page);
    await control(page, "Zoom to Day " + n).click();
    await expect.poll(() => width(page)).toBeCloseTo(original, 0);
    await expect(page.locator('[data-jump="' + (n - 1) + '"]')).toHaveAttribute("aria-current", "location");
    await expect(stops(day(page, n)).first()).toBeInViewport({ ratio: 0.95 });
    await fit(page);
    await control(page, "Fit all days").click();
    await expect(stops(day(page, n)).first()).toBeInViewport({ ratio: 0.95 });
  }
});

test("Space and drag pans across cards without moving a stop", async ({ page, isMobile }) => {
  test.skip(isMobile, "Uses a mouse.");
  await importTrip(page, trip);
  const card = stop(day(page, 3), "Walk 3");
  await card.hover();
  const box = await card.boundingBox();
  if (!box) throw new Error("Missing card");
  await page.keyboard.down("Space");
  await page.mouse.down();
  await page.mouse.move(box.x - 250, box.y + 10, { steps: 12 });
  await page.mouse.up();
  await page.keyboard.up("Space");
  await expect.poll(() => page.locator('[aria-label="Trip itinerary"]').evaluate(el => el.scrollLeft)).toBeGreaterThan(100);
  await expect(card).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
