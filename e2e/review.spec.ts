import { expect, test } from "@playwright/test";
import { andSaved, day, editStop, importTrip, stop, stops } from "./helpers";

const trip = JSON.stringify({
  title: "Personal trip", cover: "plain",
  days: [{ date: "2027-04-02", activities: [
    { name: "Garden", time: "08:00", notes: "Personal note" },
    { name: "Lunch", time: "12:00", travel: { mode: "walk", minutes: 10 } },
    { name: "Gallery", time: "15:00", address: "Kyoto" },
  ] }],
});

test("warns on save without an AI call, restores chronological order and supports Undo", async ({ page }) => {
  let calls = 0;
  await page.route("**/api/plan", route => { calls++; return route.abort(); });
  await importTrip(page, trip);
  const first = day(page, 1);
  const form = await editStop(stop(first, "Lunch"));
  await form.getByLabel(/^Time/).fill("07:30");
  await andSaved(page, () => form.getByRole("button", { name: "Save changes" }).click());
  await page.getByRole("button", { name: "Review Lunch", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Trip checks", exact: true });
  await expect(dialog.getByText("Stops out of time order")).toBeVisible();
  await andSaved(page, () => dialog.getByRole("button", { name: "Apply new order" }).click());
  await dialog.getByRole("button", { name: "Close review" }).click();
  await expect(stops(first)).toHaveText([/07:30.*Lunch/, /08:00.*Garden/, /Gallery/]);
  await page.getByRole("button", { name: "Trip checks", exact: true }).click();
  await andSaved(page, () => dialog.getByRole("button", { name: "Undo" }).click());
  await dialog.getByRole("button", { name: "Close review" }).click();
  await expect(stops(first)).toHaveText([/Garden/, /07:30.*Lunch/, /Gallery/]);
  expect(calls).toBe(0);
});

test("previews one AI change, protects notes, shows a forecast, clears stale advice and supports Undo", async ({ page }) => {
  const bodies: unknown[] = [];
  const base = { day: 0, stop: 2, to: 1, title: "Shorter walk", reason: "The gallery is beside the garden.", name: "", address: "" };
  await page.route("**/api/plan", async route => {
    bodies.push(route.request().postDataJSON());
    await route.fulfill({ json: {
      suggestions: [
        { ...base, kind: "move" },
        { ...base, kind: "place", title: "See the temple", name: "Temple", address: "Kyoto" },
      ],
      weather: [{ day: 0, location: "Kyoto", forecast: "Light rain · 10–16°C" }],
    }});
  });
  await importTrip(page, trip);
  const first = day(page, 1);
  const dialog = page.getByRole("dialog", { name: "Trip checks", exact: true });
  const open = page.getByRole("button", { name: "Trip checks", exact: true });
  // Both tools remain available after reading the end of a long day.
  const header = page.getByRole("banner");
  await expect(header.getByRole("button", { name: "Trip checks" })).toBeInViewport();
  await expect(open).toContainText("Trip checks", { useInnerText: true });
  await expect(open).not.toContainText("Timing & routes");
  await expect(open).toHaveAccessibleDescription(/timing, routes and map pins/);
  await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }));
  await expect(open).toBeInViewport();
  await expect(header.getByRole("button", { name: "Travelbot", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Travelbot", exact: true })).toBeInViewport();
  await open.click();
  await expect(dialog.getByText(/Timing, routes & pins/)).toBeVisible();
  expect(bodies).toHaveLength(0);
  await dialog.getByRole("button", { name: "Run AI review" }).click();
  await expect(dialog.getByText("Shorter walk")).toBeVisible();
  await expect(dialog.getByText(/Light rain/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Review again" })).toBeVisible();
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
  expect(bodies).toHaveLength(1);
  expect(JSON.stringify(bodies)).not.toMatch(/Personal|notes|title|cover|key/);
  await dialog.getByRole("button", { name: "Close review" }).click();
  await expect(stops(first)).toHaveText([/Garden/, /12:00.*Lunch/, /15:00.*Gallery/]);
  const flag = page.getByRole("button", { name: "Review Gallery", exact: true });
  await flag.click();
  await andSaved(page, () => dialog.getByRole("button", { name: "Approve move" }).click());
  await dialog.getByRole("button", { name: "Close review" }).click();
  await expect(stops(first)).toHaveText([/Garden/, /12:00.*Gallery/, /15:00.*Lunch/]);
  await expect(flag).toHaveCount(0);
  await open.click();
  await andSaved(page, () => dialog.getByRole("button", { name: "Undo" }).click());
  await dialog.getByRole("button", { name: "Close review" }).click();
  await expect(stops(first)).toHaveText([/Garden/, /12:00.*Lunch/, /15:00.*Gallery/]);
  await open.click();
  await expect(dialog.getByText("See the temple")).toBeVisible();
  await andSaved(page, () => dialog.getByRole("button", { name: "Approve addition" }).click());
  await dialog.getByRole("button", { name: "Close review" }).click();
  await expect(stop(first, "Temple")).toBeVisible();
  await page.reload();
  await expect(stop(day(page, 1), "Temple")).toBeVisible();
  expect(bodies).toHaveLength(1);
});

test("shows forecasts on their trip dates and keeps a separate notice for uncovered days", async ({ page }) => {
  const days = Array.from({ length: 7 }, (_, i) => ({ date: "2026-12-" + (21 + i), activities: [{ name: "Hotel" }] }));
  const weather = days.slice(0, 6).map((_, day) => ({ day, location: "Mumbai", forecast: "Light rain · 24–28°C" }));
  await page.route("**/api/plan", route => route.fulfill({ json: {
    suggestions: [], weather, weatherNotice: "Add a pin for Sun 27 Dec.",
  } }));
  await importTrip(page, JSON.stringify({ title: "Mumbai", days }));
  await page.getByRole("button", { name: "Trip checks", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Trip checks", exact: true });
  await dialog.getByRole("button", { name: "Run AI review" }).click();
  await expect(dialog.getByText("Day 1 · Mon 21 Dec · Mumbai")).toBeVisible();
  await expect(dialog.getByText("Add a pin for Sun 27 Dec.")).toBeVisible();
  await dialog.getByText("Show 3 more days").click();
  await expect(dialog.getByText("Day 6 · Sat 26 Dec · Mumbai")).toBeVisible();
});

test("explains a distant trip without suggesting the location is wrong", async ({ page }) => {
  const weatherNotice = "Forecasts reach up to 45 days ahead. For Fri 2 Apr, check again around Wed 17 Feb.";
  await page.route("**/api/plan", route => route.fulfill({ json: { suggestions: [], weather: [], weatherNotice } }));
  await importTrip(page, trip);
  await page.getByRole("button", { name: "Trip checks", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Trip checks", exact: true });
  await dialog.getByRole("button", { name: "Run AI review" }).click();
  await expect(dialog.getByText(weatherNotice)).toBeVisible();
  await expect(dialog.getByText(/recognizable location|next five days/i)).toHaveCount(0);
});

test("a failed review leaves editing available", async ({ page }) => {
  await page.route("**/api/plan", route => route.fulfill({ status: 429, json: { error: "Try later." } }));
  await importTrip(page, trip);
  await page.getByRole("button", { name: "Trip checks" }).click();
  await page.getByRole("button", { name: "Run AI review" }).click();
  await expect(page.getByText("Try later.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(stops(day(page, 1))).toHaveCount(3);
});

test("daily travel shows one total and reveals named journeys, including missing times", async ({ page }) => {
  await importTrip(page, JSON.stringify({ title: "Three days", days: [
    { date: "2028-05-11", activities: [
      { name: "Hotel" },
      { name: "Market", travel: { mode: "walk", minutes: 15, source: "estimate" } },
      { name: "Pier", travel: { mode: "train", minutes: 65 } },
    ] },
    { date: "2028-05-12", activities: [
      { name: "Old town" },
      { name: "Tower", travel: { mode: "drive", minutes: 10 } },
      { name: "River", travel: { mode: "bike" } },
    ] },
    { date: "2028-05-13", activities: [] },
  ] }));
  await page.getByRole("button", { name: "Trip checks", exact: true }).click();
  const travel = page.getByRole("region", { name: "Travel time", exact: true });
  const selector = travel.getByRole("combobox", { name: "Travel day" });
  const journeys = travel.getByRole("list");
  await expect(travel.getByText("~1h 20m")).toBeVisible();
  await expect(travel.getByText("Hotel", { exact: true })).toBeVisible();
  await expect(travel.getByText("Pier", { exact: true })).toBeVisible();
  await expect(journeys).toBeHidden();
  await travel.getByRole("button").click();
  await expect(journeys.getByRole("listitem")).toHaveText([/Hotel.*Market.*~15 min/, /Market.*Pier.*1h 5m/]);
  await selector.selectOption("1");
  await expect(travel.getByText(/1 time missing/)).toBeVisible();
  await expect(journeys.getByRole("listitem")).toHaveText([/Old town.*Tower.*10 min/, /Tower.*River.*No time/]);
  await selector.selectOption("2");
  await expect(travel.getByText("No stops planned.")).toBeVisible();
  await expect(journeys).toBeHidden();
});
