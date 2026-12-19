import { expect, test, type Page } from "@playwright/test";
import { andSaved, day, editStop, importTrip, stop, tripId } from "./helpers";

const park = { name: "Ueno Park", address: "Ueno Park, Tokyo", lat: 35.71222, lon: 139.77111 };
const point = { lat: 35.6715, lon: 139.7027 };
const oldTrip = JSON.stringify({ title: "Spring in Tokyo", days: [
  { date: "2027-04-07", activities: [
    { name: "Meet friends", notes: "not for search" },
    { name: "Station", address: "Tokyo Station, Tokyo", pin: { ...point, source: "auto" } },
  ] },
  { date: "2027-04-08", activities: [] },
] });

async function storedDay(page: Page) {
  const response = await page.request.get("/api/trips/" + tripId(page));
  return (await response.json()).trip.days[0];
}

test("search selects a saved pin by keyboard and changing the address invalidates it", async ({ page }) => {
  const queries: unknown[] = [];
  await page.route("**/api/places", route => {
    const data = route.request().postDataJSON();
    queries.push(data);
    return route.fulfill({ json: { results: data.query === "Ueno" ? [park] : [] } });
  });
  await importTrip(page, oldTrip);
  const open = () => editStop(stop(day(page, 1), "Meet friends"));
  const dialog = await open();
  const box = dialog.getByRole("combobox", { name: /Address/ });
  const save = () => andSaved(page, () => dialog.getByRole("button", { name: "Save changes" }).click());
  await box.fill("Ueno");
  await expect(dialog.getByRole("option")).toContainText(park.address);
  await box.fill("Ueno ");
  await expect(dialog.getByRole("option")).toContainText(park.address);
  expect(queries).toEqual([{ query: "Ueno", near: point, context: "Tokyo Station, Tokyo" }]);
  await box.press("ArrowDown");
  await box.press("Enter");
  await expect(box).toHaveValue(park.address);
  await expect(dialog.getByText("Pinned on map")).toBeVisible();
  await save();
  const expected = { lat: park.lat, lon: park.lon, source: "search" };
  expect((await storedDay(page)).activities[0]).toMatchObject({ name: "Meet friends", pin: expected });
  await page.reload();
  await open();
  await expect(dialog.getByRole("button", { name: "View pin" })).toBeVisible();
  await box.fill("Unmapped shed");
  await expect(dialog.getByText(/No match/)).toBeVisible();
  await box.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Drop a pin" })).toBeVisible();
  await save();
  expect((await storedDay(page)).activities[0]).toEqual({
    name: "Meet friends", notes: "not for search", address: "Unmapped shed",
  });
});

test("area suggestions never choose a pin, and a manual point can be saved and removed", async ({ page }) => {
  await page.route("**/api/places", route => route.fulfill({ json: { results: [], center: point } }));
  await page.route("**/api/trip-map/**", route => route.abort());
  await importTrip(page, oldTrip);
  await page.getByRole("button", { name: "Review trip", exact: true }).click();
  await page.getByText("Check locations", { exact: false }).first().click();
  await page.getByRole("button", { name: "Day 1 Meet friends" }).click();
  const edit = page.getByRole("dialog", { name: "Edit stop" });
  const save = () => andSaved(page, () => edit.getByRole("button", { name: "Save changes" }).click());
  await edit.getByLabel(/^Address/).fill("Harajuku");
  await edit.getByRole("option", { name: /Choose a point/ }).click();
  const map = page.getByRole("dialog", { name: "Drop a pin" });
  const use = map.getByRole("button", { name: "Use pin" });
  await expect(use).toBeDisabled();
  const coordinates = map.getByLabel("Latitude, longitude");
  if (!await coordinates.isVisible()) await map.getByRole("button", { name: "Enter coordinates" }).click();
  await coordinates.fill("110, 211");
  await expect(use).toBeDisabled();
  await coordinates.fill("35.6715, 139.7027");
  await use.click();
  await expect(map).toHaveCount(0);
  await expect(edit.getByText("Pinned on map")).toBeVisible();
  await save();
  expect((await storedDay(page)).activities[0].pin).toEqual({ ...point, source: "manual" });
  await page.reload();
  await editStop(stop(day(page, 1), "Meet friends"));
  await edit.getByRole("button", { name: "Remove pin" }).click();
  await save();
  expect((await storedDay(page)).activities[0]).not.toHaveProperty("pin");
});

test("search failure allows a free-text stop and stays can share a selected pin", async ({ page }) => {
  await page.route("**/api/places", route => route.request().postDataJSON().query === "Ueno"
    ? route.fulfill({ json: { results: [park] } }) : route.fulfill({ status: 503 }));
  await importTrip(page, oldTrip);
  await day(page, 1).getByRole("button", { name: /^Add stop to/ }).click();
  const form = page.getByRole("dialog", { name: "Add stop" });
  await form.getByLabel("Name").fill("Group photo");
  await form.getByLabel(/^Address/).fill("Beside the benches");
  await expect(form.getByText(/Search unavailable/)).toBeVisible();
  await andSaved(page, () => form.getByRole("button", { name: "Add stop" }).click());
  expect((await storedDay(page)).activities[2]).toEqual({ name: "Group photo", address: "Beside the benches" });
  await page.getByRole("button", { name: "Add stay or overnight travel after Day 1" }).click();
  const stay = page.getByRole("dialog", { name: "Night 1" });
  await stay.getByLabel("Place to stay").fill("Hotel by the park");
  await stay.getByLabel(/^Address/).fill("Ueno");
  await stay.getByRole("option", { name: /Ueno Park/ }).click();
  await andSaved(page, () => stay.getByRole("button", { name: /^Save/ }).click());
  expect((await storedDay(page)).overnight).toMatchObject({
    name: "Hotel by the park", address: park.address, pin: { lat: park.lat, lon: park.lon, source: "search" },
  });
});

test("renaming an automatically matched hotel clears its old pin", async ({ page }) => {
  const trip = JSON.parse(oldTrip);
  trip.days[0].overnight = { kind: "stay", name: "Park Hotel", pin: { ...point, source: "auto" } };
  await importTrip(page, JSON.stringify(trip));
  await page.getByRole("button", { name: /Edit overnight after Day 1/ }).click();
  const stay = page.getByRole("dialog", { name: "Night 1" });
  await expect(stay.getByText("Matched on map")).toBeVisible();
  await stay.getByLabel("Place to stay").fill("Elsewhere");
  await expect(stay.getByRole("button", { name: "Drop a pin" })).toBeVisible();
  await andSaved(page, () => stay.getByRole("button", { name: /^Save/ }).click());
  expect((await storedDay(page)).overnight).toEqual({ kind: "stay", name: "Elsewhere" });
});
