import { expect, test } from "@playwright/test";
import { day, editStop, importTrip, stop, toggle } from "./helpers";

const hotel = "Hotel Gracery Kyoto Sanjo, Higashiyama Riverside Annex and Garden Suites";
const trip = JSON.stringify({
  title: "Kyoto",
  days: [
    {
      date: "2027-04-02",
      activities: [
        { name: "Nishiki Market", address: "Nishiki Market, Kyoto, Japan" },
        { name: "Tea ceremony", address: "Higashiyama Ward" },
        { name: "Kyoto Station", address: "Kyoto Station, Gate 2" },
      ],
      overnight: { kind: "stay", name: hotel },
    },
    { date: "2027-04-03", activities: [] },
  ],
});

test("wrapped LA addresses and venue titles keep Day 4 level with the other days", async ({ page, isMobile }) => {
  test.skip(isMobile, "This compares four columns at laptop size.");
  await page.setViewportSize({ width: 1512, height: 805 });
  const days = Array.from({ length: 6 }, (_, d) => ({
    date: "2026-12-" + (25 + d),
    activities: [
      d ? { name: "Bradbury Building", address: "304 S Broadway, Los Angeles, CA" }
        : { name: "Will Rogers State Beach", address: "17000 Pacific Coast Highway, Pacific Palisades, CA" },
      { name: d === 2 ? "Academy Museum of Motion Pictures in Los Angeles" : "Lunch" },
      { name: "Gallery" },
    ],
    ...(d < 5 && { overnight: { kind: "stay", name: "Rental" } }),
  }));
  await importTrip(page, JSON.stringify({ title: "Six days in LA", days }));
  await page.evaluate(() => document.fonts.ready);
  const spread = (selector: string) => page.locator(selector).evaluateAll(items => {
    const tops = items.map(item => item.getBoundingClientRect().top);
    return Math.max(...tops) - Math.min(...tops);
  });
  for (const view of ["View all 6 days", "Back to day view", "Zoom out"]) {
    for (const selector of ['[data-row="1"]', '[data-row="2"]', '[data-overnight]']) {
      await expect.poll(() => spread(selector), { timeout: 2000 }).toBeLessThan(1);
    }
    await page.getByRole("button", { name: view, exact: true }).click();
  }
  await expect.poll(() => spread('[data-row="2"]')).toBeLessThan(1);
});

test("the board skips repeated venue addresses, keeps directions and wraps long hotel names", async ({ page }) => {
  await importTrip(page, trip);
  const first = day(page, 1);
  const market = stop(first, "Nishiki Market");
  await expect(toggle(market)).not.toContainText("Nishiki Market, Kyoto, Japan");
  await expect(toggle(stop(first, "Tea ceremony"))).toContainText("Higashiyama Ward");
  await expect(toggle(stop(first, "Kyoto Station"))).toContainText("Kyoto Station, Gate 2");

  const label = first.getByText(hotel, { exact: true });
  await expect(label).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const layout = await label.evaluate(el => ({
    wraps: el.clientHeight > parseFloat(getComputedStyle(el).lineHeight),
    clipped: el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight,
    pageOverflows: document.documentElement.scrollWidth > document.documentElement.clientWidth,
  }));
  expect(layout).toEqual({ wraps: true, clipped: false, pageOverflows: false });

  const editor = await editStop(market);
  await expect(editor.getByLabel(/^Address/)).toHaveValue("Nishiki Market, Kyoto, Japan");
});

test("stop controls appear on hover and focus, stay visible on touch and leave empty days actionable", async ({ page, hasTouch }) => {
  await importTrip(page, trip);
  const first = day(page, 1);
  const market = stop(first, "Nishiki Market");
  const menu = market.getByRole("button", { name: "More options for Nishiki Market" });
  const drag = market.getByRole("button", { name: "Drag Nishiki Market" });
  const add = first.getByRole("button", { name: /^Add stop to/ });
  // Opacity is applied to the footer. Playwright considers transparent elements visible.
  const footer = add.locator("..");
  const emptyFooter = day(page, 2).getByRole("button", { name: /^Add stop to/ }).locator("..");
  await page.mouse.move(0, 0);
  await expect(emptyFooter).toHaveCSS("opacity", "1");
  const checkControls = async (opacity: string) => {
    for (const control of [menu, drag, footer]) await expect(control).toHaveCSS("opacity", opacity);
  };
  if (hasTouch) {
    await checkControls("1");
    await menu.tap();
    await expect(page.getByRole("menu")).toBeVisible();
    return;
  }

  await checkControls("0");
  await toggle(market).hover();
  await checkControls("1");
  await page.mouse.move(0, 0);
  await checkControls("0");
  await toggle(market).focus();
  await checkControls("1");
  await add.focus();
  await expect(menu).toHaveCSS("opacity", "0");
  await expect(footer).toHaveCSS("opacity", "1");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Add stop" })).toBeVisible();
});
