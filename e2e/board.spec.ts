import { expect, test, type Locator, type Page } from "@playwright/test";
import { andSaved, createTrip, day, importTrip, stop, stops } from "./helpers";

const TRIP = JSON.stringify({
  title: "Lisbon",
  days: [
    { date: "2027-05-15", activities: [{ name: "Walk" }, { name: "Coffee" }] },
    { date: "2027-05-16", activities: [{ name: "Museum" }, { name: "Dinner" }] },
    { date: "2027-05-17", activities: [] },
  ],
});

const handle = (page: Page) => page.getByRole("button", { name: "Drag Coffee", exact: true });

/** Move a real pointer through the drag threshold, then aim above or below the row midpoint. */
async function dropCoffee(page: Page, target: Locator, side: "before" | "after" | "empty") {
  await target.scrollIntoViewIfNeeded();
  await handle(page).hover();
  const box = await target.boundingBox();
  if (!box) throw new Error("Drop target has no bounds");
  const fraction = { before: 0.25, after: 0.75, empty: 0.5 }[side];
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * fraction, { steps: 15 });
  await page.mouse.up();
}

test("fits all four Kyoto day headings on the desktop board", async ({ page, isMobile }) => {
  test.skip(isMobile, "Phones use day links.");
  await page.goto("/example");
  await expect(page.getByRole("navigation", { name: "Itinerary days" })).toBeHidden();
  for (const number of [1, 2, 3, 4]) {
    await expect(day(page, number).getByRole("heading")).toBeInViewport({ ratio: 1 });
  }
});

test("long trips keep links to days beyond the first four", async ({ page }) => {
  await createTrip(page, "Lisbon", "2027-05-15", "2027-05-20");
  const nav = page.getByRole("navigation", { name: "Itinerary days" });
  await nav.getByRole("link", { name: /^Day 6/ }).click();
  await expect(day(page, 6).getByRole("heading")).toBeInViewport();
});

test("the day link stays selected when several days share the end of the board", async ({ page }) => {
  await createTrip(page, "Tokyo", "2027-04-06", "2027-04-15");
  const nav = page.getByRole("navigation", { name: "Itinerary days" });
  const board = page.getByRole("list", { name: "Trip itinerary", exact: true });
  const current = nav.locator('a[aria-current="location"]');
  const link = (n: number) => nav.getByRole("link", { name: new RegExp("^Day " + n + "\\b") });

  for (const n of [7, 10, 8, 9, 7]) {
    if (n === 8) await link(n).press("Enter");
    else await link(n).click();
    await expect(day(page, n).getByRole("heading")).toBeInViewport({ ratio: 1 });
    await expect(current).toHaveText(["Day " + n]);
  }

  // A manual scroll takes over again, even after an explicit selection.
  await board.evaluate(el => { el.scrollLeft = 0; });
  await expect(current).toHaveText(["Day 1"]);
  await board.evaluate(el => { el.scrollLeft = el.scrollWidth; });
  const firstVisible = await board.evaluate(el => Array.from(el.children).findIndex(
    day => day.getBoundingClientRect().left >= el.getBoundingClientRect().left - 1,
  ));
  await expect(current).toHaveText(["Day " + (firstVisible + 1)]);
});

test("drags to an empty day, between days and within a day, then reloads", async ({ page, isMobile }) => {
  test.skip(isMobile, "This test uses a mouse.");
  await importTrip(page, TRIP);
  const [first, second, third] = [day(page, 1), day(page, 2), day(page, 3)];

  await andSaved(page, () => dropCoffee(page, third.getByText("Nothing planned yet."), "empty"));
  await expect(stops(first)).toHaveText([/Walk/]);
  await expect(stops(third)).toHaveText([/Coffee/]);

  await andSaved(page, () => dropCoffee(page, stop(second, "Dinner"), "before"));
  await expect(stops(third)).toHaveCount(0);
  await expect(stops(second)).toHaveText([/Museum/, /Coffee/, /Dinner/]);

  await andSaved(page, () => dropCoffee(page, stop(first, "Walk"), "after"));
  await expect(stops(second)).toHaveText([/Museum/, /Dinner/]);
  await expect(stops(first)).toHaveText([/Walk/, /Coffee/]);

  await andSaved(page, () => dropCoffee(page, stop(first, "Walk"), "before"));
  await expect(stops(first)).toHaveText([/Coffee/, /Walk/]);
  await page.reload();
  await expect(stops(first)).toHaveText([/Coffee/, /Walk/]);
  await expect(stops(second)).toHaveText([/Museum/, /Dinner/]);
  await expect(stops(third)).toHaveCount(0);
});

test("a phone touch drag onto the Day 2 link appends Coffee and persists", async ({
  page, isMobile, browserName,
}) => {
  test.skip(!isMobile || browserName !== "chromium", "Requires a Chromium phone context.");
  await importTrip(page, TRIP);
  const target = page.getByRole("navigation", { name: "Itinerary days" })
    .getByRole("link", { name: /^Day 2/ });
  await handle(page).scrollIntoViewIfNeeded();
  await target.scrollIntoViewIfNeeded();

  async function center(control: Locator) {
    await expect(control).toBeInViewport({ ratio: 1 });
    const box = await control.boundingBox();
    if (!box) throw new Error("Touch target has no bounds");
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }
  const from = await center(handle(page));
  const to = await center(target);
  // Playwright's touchscreen API only taps. Chromium can keep a finger down across moves.
  const session = await page.context().newCDPSession(page);
  try {
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
    for (let i = 1; i <= 12; i++) {
      const x = from.x + (to.x - from.x) * i / 12;
      const y = from.y + (to.y - from.y) * i / 12;
      await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
    }
    await andSaved(page, async () => {
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await expect(stops(day(page, 2))).toHaveText([/Museum/, /Dinner/, /Coffee/]);
    });
  } finally {
    await session.detach();
  }
  await page.reload();
  await expect(stops(day(page, 1))).toHaveText([/Walk/]);
  await expect(stops(day(page, 2))).toHaveText([/Museum/, /Dinner/, /Coffee/]);
});

test("keyboard moves retain the row across days, allow reordering and cancel on Escape", async ({ page }) => {
  await importTrip(page, TRIP);
  const first = day(page, 1);
  const second = day(page, 2);
  await handle(page).focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(handle(page)).toBeFocused();
  await expect(stops(first)).toHaveText([/Walk/, /Coffee/]);
  await expect(stops(second)).toHaveText([/Museum/, /Dinner/]);

  await handle(page).press("Enter");
  await page.keyboard.press("ArrowRight");
  await andSaved(page, () => page.keyboard.press("Enter"));
  await page.reload();
  await expect(stops(first)).toHaveText([/Walk/]);
  await expect(stops(second)).toHaveText([/Museum/, /Coffee/, /Dinner/]);

  await handle(page).press("Space");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowUp");
  await andSaved(page, () => page.keyboard.press("Enter"));
  await expect(stops(first)).toHaveText([/Coffee/, /Walk/]);
  await expect(stops(second)).toHaveText([/Museum/, /Dinner/]);

  await handle(page).press("Space");
  await page.keyboard.press("ArrowDown");
  await andSaved(page, () => page.keyboard.press("Enter"));
  await expect(stops(first)).toHaveText([/Walk/, /Coffee/]);
});

test("undo restores a moved stop to its original position and persists", async ({ page }) => {
  await importTrip(page, TRIP);
  await handle(page).press("Space");
  await page.keyboard.press("ArrowRight");
  await andSaved(page, () => page.keyboard.press("Enter"));
  await expect(stops(day(page, 2))).toHaveText([/Museum/, /Coffee/, /Dinner/]);
  await andSaved(page, () => page.getByRole("button", { name: "Undo" }).click());
  await page.reload();
  await expect(stops(day(page, 1))).toHaveText([/Walk/, /Coffee/]);
  await expect(stops(day(page, 2))).toHaveText([/Museum/, /Dinner/]);
});
