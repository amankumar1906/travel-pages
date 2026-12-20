import { expect, test, type Page } from "@playwright/test";
import { andSaved, day, editStop, importTrip, stop, tripId } from "./helpers";

const museum = { name: "The Broad", address: "221 S Grand Ave, Los Angeles" };
const matched = { lat: 34.0544, lon: -118.2505, source: "auto" };
const hotel = { name: "The Biltmore", address: "506 S Grand Ave, Los Angeles" };
const hotelPin = { lat: 34.0497, lon: -118.2534, source: "auto" };
const title = "Los Angeles";
const date = "2027-05-02";

async function openLocations(page: Page) {
  await page.getByRole("button", { name: "Review trip", exact: true }).click();
  const review = page.getByRole("dialog", { name: "Trip review" });
  await review.locator("summary").filter({ hasText: "Check locations" }).click();
  const find = review.getByRole("button", { name: /^Find and add pins/ });
  await expect(find).toBeEnabled();
  return { review, find };
}

async function stored(page: Page) {
  const response = await page.request.get("/api/trips/" + tripId(page));
  return (await response.json()).trip;
}

test("checking selected stops and stays preserves existing pins and journeys, with a single undo", async ({ page }) => {
  const requests: unknown[] = [];
  await page.route("**/api/places", route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { pins: [matched, hotelPin] } });
  });
  const first = {
    date, overnight: { kind: "stay", ...hotel, arrival: "drive" },
    activities: [
      { name: "Grand Park", pin: { lat: 34.056, lon: -118.245, source: "manual" } },
      { ...museum, notes: "Private ticket code", time: "10:00", travel: { mode: "walk", minutes: 15, source: "estimate" } },
      { name: "Meet friends" },
    ],
  };
  const trip = { title, days: [first, { date: "2027-05-03", activities: [] }] };
  await importTrip(page, JSON.stringify(trip));
  const { review, find } = await openLocations(page);
  expect(requests).toEqual([]);
  await expect(review.getByRole("checkbox")).toHaveCount(3);
  await review.getByRole("checkbox", { name: /Meet friends/ }).uncheck();
  await andSaved(page, () => find.click());
  await expect(review.getByText("Added 2 pins")).toBeVisible();
  expect(requests).toEqual([{ places: [museum, hotel] }]);
  expect((await stored(page)).days[0]).toEqual({
    ...first, overnight: { ...first.overnight, pin: hotelPin },
    activities: [first.activities[0], { ...first.activities[1], pin: matched }, first.activities[2]],
  });
  await andSaved(page, () => review.getByRole("button", { name: "Undo" }).click());
  expect(await stored(page)).toEqual(trip);
});

test("ambiguous matches stay editable and the next search advances past the first twelve", async ({ page }) => {
  const places = Array.from({ length: 12 }, (_, i) => ({ name: "Meeting point " + (i + 1) }));
  const requests: unknown[] = [];
  await page.route("**/api/places", route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { pins: requests.length === 1 ? Array(12).fill(null) : [matched] } });
  });
  await importTrip(page, JSON.stringify({ title, days: [{ date, activities: [...places, museum] }] }));
  const { review, find } = await openLocations(page);
  await expect(review.getByRole("checkbox", { checked: true })).toHaveCount(12);
  await expect(review.getByRole("checkbox", { name: /The Broad/ })).toBeDisabled();
  await find.click();
  await expect(review.getByText(/No clear match for 12 places/)).toBeVisible();
  await expect(review.getByRole("checkbox", { checked: true })).toHaveCount(1);
  await expect(review.getByRole("checkbox", { name: /The Broad/ })).toBeChecked();
  await andSaved(page, () => find.click());
  expect(requests).toEqual([{ places }, { places: [museum] }]);
  expect((await stored(page)).days[0].activities).toEqual([...places, { ...museum, pin: matched }]);
  await review.getByRole("button", { name: /^Day 1 Meeting point 2/ }).click();
  await expect(page.getByRole("dialog", { name: "Edit stop" }).getByRole("button", { name: "Drop a pin" })).toBeVisible();
});

test("a collaborator editing the place during a lookup cancels the outdated match", async ({ page, browser }) => {
  await importTrip(page, JSON.stringify({ title, days: [{ date, activities: [museum] }] }));
  const writer = await browser.newPage();
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  try {
    await writer.goto(page.url());
    await expect(page.locator('[data-peer-count="2"]')).toBeVisible();
    const { review, find } = await openLocations(page);
    await page.route("**/api/places", async route => {
      await held;
      await route.fulfill({ json: { pins: [matched] } });
    });
    const started = page.waitForRequest("**/api/places");
    await find.click();
    await started;
    const edit = await editStop(stop(day(writer, 1), museum.name));
    await edit.getByLabel("Name", { exact: true }).fill("LACMA");
    await andSaved(writer, () => edit.getByRole("button", { name: "Save changes" }).click());
    await expect(review.getByRole("button", { name: "Day 1 LACMA" })).toBeEnabled();
    release();
    await expect(find).toBeEnabled();
    expect((await stored(page)).days[0].activities[0]).toEqual({ ...museum, name: "LACMA" });
  } finally {
    release();
    await writer.close();
  }
});
