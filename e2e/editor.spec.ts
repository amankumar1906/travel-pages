import { expect, test } from "@playwright/test";
import {
  addStop,
  andSaved,
  createTrip,
  day,
  dayHeadings,
  editStop,
  EXAMPLE_JSON,
  importTrip,
  stop,
  stops,
  titleField,
  toggle,
} from "./helpers";

const THREE_STOPS = JSON.stringify({
  title: "Lisbon",
  days: [
    {
      date: "2027-05-15",
      activities: [
        { name: "Coffee", time: "09:00" },
        { name: "Lunch", time: "13:00", address: "Market Hall", notes: "Meet outside" },
        { name: "Wander" },
      ],
    },
    { date: "2027-05-16", activities: [] },
  ],
});

test.describe("day editor", () => {
  test("creates one empty day per date and renders them in order", async ({ page }) => {
    await createTrip(page, "Lisbon", "2027-05-15", "2027-05-17");

    await expect(page.getByText("3 days · Sat 15 May to Mon 17 May 2027")).toBeVisible();
    await expect(dayHeadings(page)).toHaveText([
      /Day 1\s*Sat 15 May/,
      /Day 2\s*Sun 16 May/,
      /Day 3\s*Mon 17 May/,
    ]);
    for (const number of [1, 2, 3]) {
      await expect(day(page, number).getByText("Nothing planned yet.")).toBeVisible();
    }
  });

  test("opens card details without shifting the board and discards drafts on Escape", async ({ page }) => {
    await importTrip(page, EXAMPLE_JSON);

    const lunch = stop(day(page, 1), "Lunch");
    await expect(toggle(lunch)).toContainText("13:00");
    await expect(toggle(lunch)).toContainText("Lunch");
    await expect(toggle(lunch)).toContainText("Market Hall");
    await expect(lunch.getByLabel(/^Notes/)).toHaveCount(0);

    await toggle(lunch).focus();
    const before = await page.evaluate(() => window.scrollY);
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Edit stop" });
    await expect(dialog.and(page.locator("dialog:modal"))).toBeVisible();
    await expect(dialog.getByLabel("Name")).toBeFocused();
    await expect(dialog.getByLabel(/^Notes/)).toHaveValue("Meet outside");
    await dialog.getByLabel(/^Notes/).fill("A draft");
    await dialog.getByLabel("Name").fill("Dinner");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(toggle(lunch)).toBeFocused();
    expect(await page.evaluate(() => window.scrollY)).toBe(before);
    await editStop(lunch);
    await expect(dialog.getByLabel(/^Notes/)).toHaveValue("Meet outside");
    await dialog.getByLabel(/^Time/).fill("16:00");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(toggle(lunch)).toContainText("13:00");
    await expect(day(page, 2).getByText("Nothing planned yet.")).toBeVisible();
  });

  test("adds timed and untimed stops", async ({ page }) => {
    await createTrip(page, "Porto", "2027-06-01", "2027-06-01");
    const first = day(page, 1);

    const opener = first.getByRole("button", { name: /^Add stop to/ });
    await opener.click();
    const form = page.getByRole("dialog", { name: "Add stop" });
    await expect(form.getByLabel("Name")).toBeFocused();
    await form.getByRole("button", { name: "Add stop" }).click();
    await expect(form.getByText("Give the stop a name.")).toBeVisible();
    await form.getByLabel("Name").fill("Unfinished");
    await page.keyboard.press("Escape");
    await expect(opener).toBeFocused();
    await expect(stops(first)).toHaveCount(0);

    await addStop(first, { name: "Dinner", time: "20:00", address: "Ribeira", notes: "Outside" });
    await expect(opener).toBeFocused();
    await addStop(first, { name: "Wander" });
    await addStop(first, { name: "Coffee", time: "09:00" });

    // A timed stop lands in time order. One without a time goes last.
    await expect(stops(first)).toHaveText([/Coffee/, /Dinner/, /Wander/]);
    await expect(toggle(stop(first, "Wander"))).toContainText("Anytime");
    await expect(toggle(stop(first, "Dinner"))).toContainText("20:00");
    await expect(toggle(stop(first, "Dinner"))).toContainText("Ribeira");
    await expect(first.getByText("3 stops")).toBeVisible();

    const details = await editStop(stop(first, "Dinner"));
    await expect(details.getByLabel(/^Notes/)).toHaveValue("Outside");
  });

  test("saves a complete edit only on submit, including clearing its time", async ({ page }) => {
    await importTrip(page, EXAMPLE_JSON);
    const lunch = stop(day(page, 1), "lunch");
    const details = await editStop(lunch);
    const save = details.getByRole("button", { name: "Save changes" });

    await details.getByLabel("Name").fill("  ");
    await save.click();
    await expect(details.getByText("A stop needs a name.")).toBeVisible();
    await expect(details.getByLabel("Name")).toBeFocused();
    await details.getByLabel("Name").fill("Long lunch");
    await details.getByLabel(/^Time/).fill("13:30");
    await details.getByLabel(/^Address/).fill("Time Out Market");
    await details.getByLabel(/^Notes/).fill("Table for two");

    await andSaved(page, () => save.click());
    await expect(toggle(lunch)).toBeFocused();
    await expect(toggle(lunch)).toContainText("13:30");
    await expect(toggle(lunch)).toContainText("Long lunch");
    await expect(toggle(lunch)).toContainText("Time Out Market");

    await editStop(lunch);
    await expect(details.getByLabel(/^Notes/)).toHaveValue("Table for two");
    await details.getByRole("button", { name: "Clear time" }).click();
    await expect(details.getByLabel(/^Time/)).toHaveValue("");
    await andSaved(page, () => save.click());
    await expect(toggle(lunch)).toContainText("Anytime");
    await expect(toggle(lunch)).toContainText("Long lunch");
  });

  test("moves stops within a day and to another day", async ({ page }) => {
    await importTrip(page, THREE_STOPS);
    const first = day(page, 1);
    const second = day(page, 2);
    await expect(stops(first)).toHaveText([/Coffee/, /Lunch/, /Wander/]);

    const grip = first.getByRole("button", { name: "Drag Wander" });
    await grip.press("Space");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await expect(stops(first)).toHaveText([/Coffee/, /Wander/, /Lunch/]);
    await expect(grip).toBeFocused();
    await grip.press("Space");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await expect(stops(first)).toHaveText([/Wander/, /Coffee/, /Lunch/]);
    await expect(grip).toBeFocused();
    await grip.press("Space");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(stops(first)).toHaveText([/Coffee/, /Wander/, /Lunch/]);

    await grip.press("Space");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await expect(stops(first)).toHaveText([/Coffee/, /Lunch/]);
    await expect(stops(second)).toHaveText([/Wander/]);
    await expect(second.getByRole("button", { name: "Drag Wander" })).toBeFocused();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("deletes a stop and can undo it", async ({ page }) => {
    await importTrip(page, THREE_STOPS);
    const first = day(page, 1);

    const lunch = await editStop(stop(first, "Lunch"));
    await lunch.getByRole("button", { name: "Delete" }).click();
    await expect(stops(first)).toHaveText([/Coffee/, /Wander/]);
    await expect(toggle(stop(first, "Wander"))).toBeFocused();
    await expect(page.getByText("Deleted “Lunch”")).toBeVisible();

    await page.getByRole("button", { name: "Undo" }).click();
    await expect(stops(first)).toHaveText([/Coffee/, /Lunch/, /Wander/]);
    await expect(toggle(stop(first, "Lunch"))).toContainText("Market Hall");
    await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);

    // Deleting the only stop leaves the day empty, with focus on Add stop.
    const second = day(page, 2);
    await addStop(second, { name: "Tram 28" });
    const tram = await editStop(stop(second, "Tram 28"));
    await tram.getByRole("button", { name: "Delete" }).click();
    await expect(second.getByText("Nothing planned yet.")).toBeVisible();
    await expect(second.getByRole("button", { name: /^Add stop to/ })).toBeFocused();
  });

  test("renames the trip but keeps a title", async ({ page }) => {
    await importTrip(page, EXAMPLE_JSON);

    await titleField(page).fill("Lisbon in May");
    await expect(page).toHaveTitle("Lisbon in May · Travel Pages");

    await titleField(page).fill("");
    await expect(page.getByText(/A trip needs a title/)).toBeVisible();
    await expect(page).toHaveTitle("Lisbon in May · Travel Pages");
    await titleField(page).blur();
    await expect(titleField(page)).toHaveValue("Lisbon in May");
  });

  test("fits a phone screen with a stop open", async ({ page }) => {
    await importTrip(page, THREE_STOPS);
    const dialog = await editStop(stop(day(page, 1), "Lunch"));
    await expect(dialog).toBeInViewport({ ratio: 1 });
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);

    const sidewaysOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(sidewaysOverflow).toBeLessThanOrEqual(0);
  });
});
