import { expect, test } from "@playwright/test";
import {
  addStop,
  createTrip,
  day,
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
    await expect(page.getByRole("heading", { level: 2 })).toHaveText([
      /Day 1\s*Sat 15 May/,
      /Day 2\s*Sun 16 May/,
      /Day 3\s*Mon 17 May/,
    ]);
    for (const number of [1, 2, 3]) {
      await expect(day(page, number).getByText("Nothing planned yet.")).toBeVisible();
    }
  });

  test("shows time, name and address, and opens details for notes", async ({ page }) => {
    await importTrip(page, EXAMPLE_JSON);

    const lunch = stop(day(page, 1), "Lunch");
    await expect(toggle(lunch)).toContainText("13:00");
    await expect(toggle(lunch)).toContainText("Lunch");
    await expect(toggle(lunch)).toContainText("Market Hall");
    await expect(lunch.getByLabel(/^Notes/)).toHaveCount(0);

    await toggle(lunch).click();
    await expect(toggle(lunch)).toHaveAttribute("aria-expanded", "true");
    await expect(lunch.getByLabel(/^Notes/)).toHaveValue("Meet outside");

    await toggle(lunch).click();
    await expect(lunch.getByLabel(/^Notes/)).toHaveCount(0);
    await expect(day(page, 2).getByText("Nothing planned yet.")).toBeVisible();
  });

  test("adds timed and untimed stops", async ({ page }) => {
    await createTrip(page, "Porto", "2027-06-01", "2027-06-01");
    const first = day(page, 1);

    await first.getByRole("button", { name: /^Add stop to/ }).click();
    const form = first.getByRole("form", { name: /^Add stop to/ });
    await expect(form.getByLabel("Name")).toBeFocused();
    await form.getByRole("button", { name: "Add stop" }).click();
    await expect(form.getByText("Give the stop a name.")).toBeVisible();

    await addStop(first, { name: "Dinner", time: "20:00", address: "Ribeira" });
    await addStop(first, { name: "Wander" });
    await addStop(first, { name: "Coffee", time: "09:00" });

    // A timed stop lands in time order. One without a time goes last.
    await expect(stops(first)).toHaveText([/Coffee/, /Dinner/, /Wander/]);
    await expect(toggle(stop(first, "Wander"))).toContainText("Anytime");
    await expect(toggle(stop(first, "Dinner"))).toContainText("20:00");
    await expect(toggle(stop(first, "Dinner"))).toContainText("Ribeira");
    await expect(first.getByText("3 stops")).toBeVisible();

    await form.getByRole("button", { name: "Done" }).click();
    await expect(form).toHaveCount(0);
  });

  test("edits a stop in place, including clearing its time", async ({ page }) => {
    await importTrip(page, EXAMPLE_JSON);
    const lunch = stop(day(page, 1), "lunch");
    await toggle(stop(day(page, 1), "Lunch")).click();

    const details = day(page, 1).getByRole("group", { name: /details$/ });
    await details.getByLabel("Name").fill("Long lunch");
    await details.getByLabel(/^Time/).fill("13:30");
    await details.getByLabel(/^Address/).fill("Time Out Market");
    await details.getByLabel(/^Notes/).fill("Table for two");

    await expect(toggle(lunch)).toContainText("13:30");
    await expect(toggle(lunch)).toContainText("Long lunch");
    await expect(toggle(lunch)).toContainText("Time Out Market");

    await details.getByRole("button", { name: "Clear time" }).click();
    await expect(toggle(lunch)).toContainText("Anytime");
    await expect(details.getByLabel(/^Time/)).toHaveValue("");

    // A stop cannot lose its name: the row keeps the last good one.
    await details.getByLabel("Name").fill("");
    await expect(details.getByText(/A stop needs a name/)).toBeVisible();
    await expect(toggle(lunch)).toContainText("Long lunch");
  });

  test("moves stops within a day and to another day", async ({ page }) => {
    await importTrip(page, THREE_STOPS);
    const first = day(page, 1);
    const second = day(page, 2);
    await expect(stops(first)).toHaveText([/Coffee/, /Lunch/, /Wander/]);

    // The stop without a time moves like any other.
    await toggle(stop(first, "Wander")).click();
    const down = first.getByRole("button", { name: "Move Wander down" });
    const up = first.getByRole("button", { name: "Move Wander up" });
    await expect(down).toBeDisabled();

    await up.click();
    await expect(stops(first)).toHaveText([/Coffee/, /Wander/, /Lunch/]);
    await expect(up).toBeFocused();

    await up.click();
    await expect(stops(first)).toHaveText([/Wander/, /Coffee/, /Lunch/]);
    await expect(up).toBeDisabled();
    await expect(toggle(stop(first, "Wander"))).toBeFocused();

    await down.click();
    await expect(stops(first)).toHaveText([/Coffee/, /Wander/, /Lunch/]);

    await first
      .getByRole("combobox", { name: "Move Wander to another day" })
      .selectOption({ label: "Day 2 · Sun 16 May" });
    await expect(stops(first)).toHaveText([/Coffee/, /Lunch/]);
    await expect(stops(second)).toHaveText([/Wander/]);
    // It arrives still open, with focus on its row.
    await expect(toggle(stop(second, "Wander"))).toHaveAttribute("aria-expanded", "true");
    await expect(toggle(stop(second, "Wander"))).toBeFocused();
  });

  test("deletes a stop and can undo it", async ({ page }) => {
    await importTrip(page, THREE_STOPS);
    const first = day(page, 1);

    await toggle(stop(first, "Lunch")).click();
    await first.getByRole("button", { name: "Delete Lunch" }).click();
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
    await second.getByRole("button", { name: "Done" }).click();
    await toggle(stop(second, "Tram 28")).click();
    await second.getByRole("button", { name: "Delete Tram 28" }).click();
    await expect(second.getByText("Nothing planned yet.")).toBeVisible();
    await expect(second.getByRole("button", { name: /^Add stop to/ })).toBeFocused();
  });

  test("renames the trip but keeps a title", async ({ page }) => {
    await importTrip(page, EXAMPLE_JSON);

    await titleField(page).fill("Lisbon in May");
    await expect(page).toHaveTitle("Lisbon in May · Itinerary Docs");

    await titleField(page).fill("");
    await expect(page.getByText(/A trip needs a title/)).toBeVisible();
    await expect(page).toHaveTitle("Lisbon in May · Itinerary Docs");
    await titleField(page).blur();
    await expect(titleField(page)).toHaveValue("Lisbon in May");
  });

  test("fits a phone screen with a stop open", async ({ page }) => {
    await importTrip(page, THREE_STOPS);
    await toggle(stop(day(page, 1), "Lunch")).click();

    const sidewaysOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(sidewaysOverflow).toBeLessThanOrEqual(0);
  });
});
