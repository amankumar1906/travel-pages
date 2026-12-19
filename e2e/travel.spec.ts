import { expect, test, type Page } from "@playwright/test";
import { andSaved, day, importTrip, tripId } from "./helpers";

const from = { name: "Coffee", address: "Rua das Flores" };
const to = { name: "Lunch", address: "Ribeira" };
const coffee = { ...from, time: "09:00", notes: "Ask for Ana" };
const lunch = { ...to, time: "13:00", notes: "Reservation 1234" };
const pair = JSON.stringify({
  title: "Porto",
  days: [{ date: "2027-05-15", activities: [coffee, lunch] }],
});

async function storedTrip(page: Page) {
  const response = await page.request.get(`/api/trips/${tripId(page)}`);
  expect(response.ok()).toBe(true);
  return (await response.json()).trip;
}

async function showTravel(page: Page, action: "Add" | "Edit") {
  const name = `${action} travel from Coffee to Lunch`;
  await day(page, 1).getByRole("button", { name, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: `${action} travel`, exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

test("saves a manual leg on its destination, reopens it and clears it", async ({ page }) => {
  await importTrip(page, pair);
  const add = await showTravel(page, "Add");
  await add.getByRole("button", { name: "Bike", exact: true }).click();
  await add.getByLabel("Minutes").fill("17");
  await add.getByLabel("Distance (km)").fill("3.2");
  await andSaved(page, () => add.getByRole("button", { name: "Save", exact: true }).click());
  await page.reload();

  expect((await storedTrip(page)).days[0].activities).toEqual([
    coffee, { ...lunch, travel: { mode: "bike", minutes: 17, km: 3.2, source: "manual" } },
  ]);
  const link = day(page, 1).getByRole("button", { name: "Edit travel from Coffee to Lunch" });
  await expect(link).toHaveText("17 min");
  await expect(link).toHaveAccessibleDescription(/Bike.*17 min.*3.2 km.*Manual/);
  const edit = await showTravel(page, "Edit");
  await expect(edit.getByLabel("Minutes")).toHaveValue("17");
  await expect(edit.getByLabel("Distance (km)")).toHaveValue("3.2");
  await andSaved(page, () => edit.getByRole("button", { name: "Clear travel" }).click());
  await page.reload();
  await expect(day(page, 1).getByRole("button", { name: "Add travel from Coffee to Lunch" })).toBeVisible();
  expect((await storedTrip(page)).days[0].activities).toEqual([coffee, lunch]);
});

test("walking and driving show temporary Azure Maps results without saving them", async ({ page }) => {
  const walk = { mode: "walk", minutes: 18, km: 1.4, source: "route" };
  const drive = { mode: "drive", minutes: 9, km: 2.2, source: "route" };
  const requests: unknown[] = [];
  await page.route("**/api/plan", async (route) => {
    const body = route.request().postDataJSON();
    requests.push(body);
    await route.fulfill({ json: { travel: body.mode === "walk" ? walk : drive } });
  });

  await importTrip(page, pair);
  const dialog = await showTravel(page, "Add");
  const calculate = dialog.getByRole("button", { name: "Calculate route" });
  await expect(dialog.getByRole("button", { name: "Estimate with AI" })).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Microsoft Azure Maps" })).toHaveAttribute(
    "href", /https:\/\/azure\.microsoft\.com\/.*azure-maps/,
  );
  await expect(dialog.getByRole("link", { name: "Google Maps" })).toHaveAttribute("href", /travelmode=walking/);
  expect(requests).toEqual([]);
  await calculate.click();
  await expect(dialog.getByText("Azure Maps route · 18 min · 1.4 km")).toBeVisible();
  await expect(dialog.getByLabel("Minutes")).toHaveValue("");
  await expect(dialog.getByLabel("Distance (km)")).toHaveValue("");
  expect((await storedTrip(page)).days[0].activities).toEqual([coffee, lunch]);

  await dialog.getByRole("button", { name: "Drive", exact: true }).click();
  await expect(dialog.getByText("Azure Maps route · 18 min · 1.4 km")).toHaveCount(0);
  await calculate.click();
  await expect(dialog.getByText("Azure Maps route · 9 min · 2.2 km")).toBeVisible();
  expect(requests).toEqual([
    { task: "estimate", from, to, mode: "walk" },
    { task: "estimate", from, to, mode: "drive" },
  ]);
  await andSaved(page, () => dialog.getByRole("button", { name: "Save", exact: true }).click());
  expect((await storedTrip(page)).days[0].activities).toEqual([coffee, { ...lunch, travel: { mode: "drive" } }]);
  await page.reload();
  const reopened = await showTravel(page, "Edit");
  await expect(reopened.getByText(/Azure Maps route/)).toHaveCount(0);
  await expect(reopened.getByLabel("Minutes")).toHaveValue("");
  expect(requests).toHaveLength(2);
});

test("saved pins reach travel directions and Play trip after reload, but stay out of AI estimates", async ({ page }) => {
  const start = { name: "Coffee", pin: { lon: -8.6121, lat: 41.1406, source: "manual" } };
  const end = { ...to, pin: { lon: -8.611, lat: 41.1427, source: "search" } };
  const activities = [{ ...start, notes: "Private table" }, end];
  const requests: unknown[] = [];
  await page.route("**/api/plan", route => {
    const body = route.request().postDataJSON();
    requests.push(body);
    return route.fulfill({ json: { travel: {
      mode: "walk", minutes: 7, km: 0.5, source: body.ai ? "estimate" : "route",
    } } });
  });
  await page.route("**/api/trip-map/**", route => route.fulfill({ status: 204 }));
  await page.route("**/api/play-trip", route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { days: [{ stops: activities.map(({ pin }) => ({
      point: [pin.lon, pin.lat], path: null,
    })) }] } });
  });

  await importTrip(page, JSON.stringify({ title: "Porto", days: [{ date: "2027-05-15", activities }] }));
  await page.reload();
  const dialog = await showTravel(page, "Add");
  const directions = new URL((await dialog.getByRole("link", { name: "Google Maps" }).getAttribute("href"))!);
  expect(directions.searchParams.get("origin")).toBe("41.1406,-8.6121");
  expect(directions.searchParams.get("destination")).toBe("41.1427,-8.611");
  await dialog.getByRole("button", { name: "Calculate route" }).click();
  await expect(dialog.getByText("Azure Maps route · 7 min · 500 m")).toBeVisible();
  await dialog.getByRole("button", { name: "Estimate with AI" }).click();
  await expect(dialog.getByRole("status").filter({ hasText: /^AI estimate$/ })).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Play trip", exact: true }).click();
  await expect(page.getByRole("navigation", { name: "Trip map" })).toBeVisible();
  await page.keyboard.press("Escape");
  expect(requests).toEqual([
    { task: "estimate", from: start, to: end, mode: "walk" },
    { task: "estimate", from: { name: start.name }, to, mode: "walk", ai: true },
    { days: [{ stops: [start, end] }] },
  ]);
  expect((await storedTrip(page)).days[0].activities).toEqual(activities);
});

test("a route failure keeps manual values without falling back to AI", async ({ page }) => {
  const requests: unknown[] = [];
  await page.route("**/api/plan", async (route) => {
    requests.push(route.request().postDataJSON());
    await route.fulfill({ status: 503, json: { error: "No matching route found." } });
  });
  await importTrip(page, pair);
  const dialog = await showTravel(page, "Add");
  await dialog.getByLabel("Minutes").fill("15");
  await dialog.getByRole("button", { name: "Calculate route" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("No matching route found.");
  await expect(dialog.getByLabel("Minutes")).toHaveValue("15");
  await andSaved(page, () => dialog.getByRole("button", { name: "Save", exact: true }).click());
  expect(requests).toEqual([{ task: "estimate", from, to, mode: "walk" }]);
  expect((await storedTrip(page)).days[0].activities[1].travel).toEqual({
    mode: "walk", minutes: 15, source: "manual",
  });
});

test("AI on a walking leg requires a separate request and clears when switching modes", async ({ page }) => {
  const requests: unknown[] = [];
  await page.route("**/api/plan", async (route) => {
    requests.push(route.request().postDataJSON());
    await route.fulfill({ json: { travel: { mode: "walk", source: "estimate", minutes: 12, km: 1 } } });
  });
  await importTrip(page, pair);
  const dialog = await showTravel(page, "Add");
  await dialog.getByRole("button", { name: "Estimate with AI" }).click();
  await expect(dialog.getByRole("status")).toHaveText("AI estimate");
  await expect(dialog.getByLabel("Minutes")).toHaveValue("12");
  await expect(dialog.getByLabel("Distance (km)")).toHaveValue("1");
  expect(requests).toEqual([{ task: "estimate", from, to, mode: "walk", ai: true }]);
  await dialog.getByRole("button", { name: "Drive", exact: true }).click();
  await expect(dialog.getByLabel("Minutes")).toHaveValue("");
  await expect(dialog.getByLabel("Distance (km)")).toHaveValue("");
});

test("estimates with only the two places and mode, then waits for confirmation", async ({ page }) => {
  const travel = { mode: "transit", minutes: 24, km: 4.6, source: "estimate" };
  const requests: unknown[] = [];
  await page.route("**/api/plan", async (route) => {
    const request = route.request();
    requests.push({ method: request.method(), body: request.postDataJSON() });
    await route.fulfill({ json: { travel } });
  });
  await importTrip(page, pair);

  async function estimate() {
    const dialog = await showTravel(page, "Add");
    await dialog.getByRole("button", { name: "Transit", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Calculate route" })).toHaveCount(0);
    await expect(dialog.getByText(/Azure OpenAI/)).toBeVisible();
    await dialog.getByRole("button", { name: "Estimate with AI" }).click();
    await expect(dialog.getByRole("status")).toHaveText("AI estimate");
    await expect(dialog.getByLabel("Minutes")).toHaveValue("24");
    await expect(dialog.getByLabel("Distance (km)")).toHaveValue("4.6");
    return dialog;
  }

  const draft = await estimate();
  const expected = { method: "POST", body: { task: "estimate", from, to, mode: "transit" } };
  expect(requests).toEqual([expected]);
  await draft.getByRole("button", { name: "Cancel" }).click();
  await expect(draft).toBeHidden();
  expect((await storedTrip(page)).days[0].activities).toEqual([coffee, lunch]);

  const confirmed = await estimate();
  await andSaved(page, () => confirmed.getByRole("button", { name: "Save", exact: true }).click());
  expect(requests).toEqual([expected, expected]);
  expect((await storedTrip(page)).days[0].activities).toEqual([coffee, { ...lunch, travel }]);
  const link = day(page, 1).getByRole("button", { name: "Edit travel from Coffee to Lunch" });
  await expect(link).toHaveText("~24 min");
  await expect(link).toHaveAccessibleDescription(/Transit.*24 min.*4.6 km.*Estimate/);
  await expect(link).toHaveAttribute("title", /Transit.*24 min.*Estimate/);
  const reopened = await showTravel(page, "Edit");
  await expect(reopened.getByRole("status")).toHaveText("Estimate");
  await expect(reopened.getByLabel("Distance (km)")).toHaveValue("4.6");
});

test("dragging clears only broken connections and Undo restores the original travel details", async ({ page }) => {
  const museum = { name: "Museum" };
  const park = { name: "Park" };
  const dinner = { name: "Dinner" };
  const hotel = { name: "Hotel", travel: { mode: "drive", minutes: 7, km: 2, source: "manual" } };
  const original = {
    title: "Porto",
    days: [
      { date: "2027-05-15", activities: [
        coffee,
        { ...lunch, travel: { mode: "walk", minutes: 12, km: 0.8, source: "estimate" } },
        { ...museum, travel: { mode: "bike", minutes: 9, km: 2.1, source: "manual" } },
      ] },
      { date: "2027-05-16", activities: [
        park,
        { ...dinner, travel: { mode: "transit", minutes: 18, km: 5, source: "route" } },
        hotel,
      ] },
    ],
  };
  await importTrip(page, JSON.stringify(original));
  await day(page, 1).getByRole("button", { name: "Drag Lunch" }).press("Space");
  await page.keyboard.press("ArrowRight");
  await andSaved(page, () => page.keyboard.press("Enter"));

  const moved = await storedTrip(page);
  expect(moved.days[0].activities).toEqual([coffee, museum]);
  expect(moved.days[1].activities).toEqual([park, lunch, dinner, hotel]);
  await expect(day(page, 1).getByRole("button", { name: "Add travel from Coffee to Museum" })).toBeVisible();
  await expect(day(page, 2).getByRole("button", { name: "Edit travel from Dinner to Hotel" })).toBeVisible();

  await andSaved(page, () => page.getByRole("button", { name: "Undo", exact: true }).click());
  await page.reload();
  await expect(day(page, 1).getByRole("button", { name: "Edit travel from Coffee to Lunch" })).toBeVisible();
  expect(await storedTrip(page)).toEqual(original);
});
