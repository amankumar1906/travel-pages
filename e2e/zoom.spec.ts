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

test("day arrows and the persistent overview switch work after the zoom tip is gone", async ({ page, isMobile }) => {
  await page.addInitScript(() => localStorage.setItem("travel-pages.zoom-hint", "seen"));
  await importTrip(page, trip);
  const previous = control(page, "Previous day");
  const next = control(page, "Next day");
  const overview = control(page, "View all 10 days");
  const current = page.locator('[data-jump][aria-current="location"]');
  for (const button of [previous, next, overview]) await expect(button).toBeInViewport({ ratio: 1 });
  await expect(previous).toBeDisabled();
  await next.click();
  await expect(current).toHaveText("Day 2");
  await expect(day(page, isMobile ? 2 : 5).getByRole("heading")).toBeInViewport({ ratio: .99 });
  await previous.click();
  await expect(previous).toBeDisabled();
  await expect(current).toHaveText("Day 1");
  await page.getByRole("link", { name: /^Day 10 / }).click();
  await expect(next).toBeDisabled();
  await overview.click();
  await expect(previous).toBeHidden();
  await expect(next).toBeHidden();
  await expect(day(page, 1)).toBeInViewport({ ratio: .99 });
  await expect(day(page, 10)).toBeInViewport({ ratio: .99 });
  const firstStops = await page.locator("[data-column] [data-row]").evaluateAll(rows =>
    rows.map(row => row.getBoundingClientRect().top));
  expect(firstStops).toHaveLength(10);
  expect(Math.max(...firstStops) - Math.min(...firstStops)).toBeLessThan(1);
  await control(page, "Back to day view").click();
  await expect(current).toHaveText("Day 10");
  await expect(day(page, 10).getByRole("heading")).toBeInViewport({ ratio: .99 });
  await expect(control(page, "Reset zoom")).toHaveText("100%");
  await expect(next).toBeDisabled();
  await previous.click();
  await expect(current).toHaveText(isMobile ? "Day 9" : "Day 6");
});

test("the first zoom tip fits the trip and stays dismissed on reload", async ({ page }) => {
  await importTrip(page, trip);
  const tip = page.getByRole("button", { name: /^See all 10 days/ });
  await expect(tip).toBeVisible();
  await tip.click();
  await expect(control(page, "Fit all days")).toHaveAttribute("aria-pressed", "true");
  await expect(tip).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Itinerary days" })).toBeHidden();
  await page.reload();
  await expect(page.getByRole("navigation", { name: "Itinerary days" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("travel-pages.zoom-hint"))).toBe("seen");
  await expect(tip).toBeHidden();
});

test("the zoom tip can be dismissed without changing the view and respects reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await importTrip(page, trip);
  const close = control(page, "Dismiss zoom tip");
  await expect(close).toBeVisible();
  await expect(page.locator("[data-zoom-hint] svg g").first()).toHaveCSS("animation-name", "none");
  await close.click();
  await expect(close).toBeHidden();
  await expect(control(page, "Reset zoom")).toHaveText("100%");
  await expect(page.getByRole("navigation", { name: "Itinerary days" })).toBeVisible();
});

test("manual zoom shows day tabs only while the ten-day board overflows", async ({ page, isMobile }) => {
  await importTrip(page, trip);
  const tabs = page.getByRole("navigation", { name: "Itinerary days" });
  const board = page.getByRole("list", { name: "Trip itinerary", exact: true });
  const overflows = () => board.evaluate(el => el.scrollWidth > el.clientWidth + 1);
  const expectFit = async () => {
    await expect.poll(overflows).toBe(false);
    await expect(tabs).toBeHidden();
    await expect(board).toHaveCSS("scrollbar-width", "none");
    await expect(board.locator("[data-column]").first()).toBeInViewport({ ratio: 0.99 });
    await expect(board.locator("[data-column]").last()).toBeInViewport({ ratio: 0.99 });
  };

  await expect(tabs).toBeVisible();
  // At 100% one day fits on a phone, four on desktop. Stop at the exact boundary.
  const fitPercent = isMobile ? "10%" : "40%";
  const percent = control(page, "Reset zoom");
  for (let step = 0; step < 12 && await percent.innerText() !== fitPercent; step++) {
    await control(page, "Zoom out").click();
  }
  await expect(percent).toHaveText(fitPercent);
  await expect(control(page, "Fit all days")).toHaveAttribute("aria-pressed", "false");
  await expectFit();

  if (!isMobile) {
    const viewport = page.viewportSize()!;
    await page.setViewportSize({ ...viewport, width: 800 });
    await expect.poll(overflows).toBe(true);
    await expect(tabs).toBeVisible();
    await page.setViewportSize(viewport);
    await expectFit();
  }

  await control(page, "Zoom in").click();
  await expect.poll(overflows).toBe(true);
  await expect(tabs).toBeVisible();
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
