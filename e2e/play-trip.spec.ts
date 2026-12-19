import { expect, test, type Locator, type Page } from "@playwright/test";
import { andSaved, day, editStop, importTrip, stop, toggle, tripId } from "./helpers";

const start = { name: "Riverside", address: "Ribeira, Porto" };
const finish = { name: "Cathedral", address: "Terreiro da Sé, Porto" };
const picnic = { name: "Picnic", address: "Our favourite bench" };
const trip = JSON.stringify({
  title: "Two days in Porto",
  days: [
    { date: "2027-05-15", activities: [
      { ...start, time: "09:00", notes: "Private reservation number" },
      { ...finish, time: "11:30", travel: { mode: "walk", minutes: 12 } },
    ] },
    { date: "2027-05-16", activities: [picnic] },
  ],
});

const a = [-8.6121, 41.1406];
const b = [-8.611, 41.1427];
const routeData = {
  days: [
    { stops: [
      { point: a, path: null },
      { point: b, path: [a, [-8.6115, 41.141], [-8.6117, 41.142], b], mode: "walk" },
    ] },
    { stops: [{ point: null, path: null }] },
  ],
};

const button = (scope: Page | Locator, name: string) => scope.getByRole("button", { name, exact: true });
const tripMap = (dialog: Locator) => dialog.getByRole("navigation", { name: "Trip map" });

async function openPlayer(page: Page) {
  await button(page, "Play trip").click();
  const player = page.getByRole("dialog", { name: "Play trip", exact: true });
  await expect(player).toBeVisible();
  return player;
}

test.beforeEach(async ({ page }) => {
  // Keep playback independent of external tile services and GPU availability.
  await page.route("**/api/trip-map/**", route => route.fulfill({ status: 204 }));
});

test("explores the whole route, visits a day and restarts the tour without refetching or editing", async ({ page }) => {
  const requests: unknown[] = [];
  await page.route("**/api/play-trip", route => {
    const request = route.request();
    requests.push({ method: request.method(), body: request.postDataJSON() });
    return route.fulfill({ json: routeData });
  });
  await importTrip(page, trip);
  expect(requests).toEqual([]);
  const url = "/api/trips/" + tripId(page);
  const before = await (await page.request.get(url)).json();

  const player = await openPlayer(page);
  const map = tripMap(player);
  const all = button(map, "All days");
  const first = button(map, "Day 1");
  await expect(button(player, "Pause tour")).toBeVisible();
  await player.press("Space");
  await expect(button(player, "Resume tour")).toBeVisible();
  await expect(all).toHaveAttribute("aria-current", "location");
  await expect(map.getByRole("button")).toHaveText(["All days", "Day 1", "Day 2"]);
  await expect(player.getByRole("slider")).toHaveCount(0);
  await expect(player.getByRole("button", { name: /Playback speed/ })).toHaveCount(0);

  await first.click();
  await expect(first).toHaveAttribute("aria-current", "step");
  await expect(all).not.toHaveAttribute("aria-current");
  await expect(player.getByRole("button", { name: /Day 1.*09:00.*Riverside.*Show on board/ })).toBeVisible();
  await button(player, "Resume tour").click();
  await expect(button(player, "Next stop")).toBeHidden();
  await expect(button(player, "Previous stop")).toBeHidden();
  // The tour advances to the next place without a seek or an extra request.
  await expect(player.getByRole("status")).toHaveText("Day 1, Cathedral", { timeout: 10_000 });
  await button(player, "Pause tour").click();
  await expect(button(player, "Resume tour")).toBeVisible();

  await all.click();
  await expect(all).toHaveAttribute("aria-current", "location");
  await expect(first).not.toHaveAttribute("aria-current");
  await expect(player.getByRole("status")).toHaveText("Two days in Porto, all days");
  await expect(player.getByRole("button", { name: /Show on board/ })).toHaveCount(0);
  await button(player, "Start tour").click();
  await expect(button(player, "Pause tour")).toBeVisible();
  await expect(player.getByRole("heading", { name: "Two days in Porto" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(player).toBeHidden();
  await expect(button(page, "Play trip")).toBeFocused();

  expect(requests).toEqual([{ method: "POST", body: {
    days: [
      { stops: [start, { ...finish, mode: "walk" }] },
      { stops: [picnic] },
    ],
  } }]);
  expect(await (await page.request.get(url)).json()).toEqual(before);
});

test("reduced motion starts paused and a stop without coordinates still links back to its card", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/play-trip", route => route.fulfill({ json: routeData }));
  await importTrip(page, trip);
  const player = await openPlayer(page);
  await expect(button(player, "Resume tour")).toBeVisible();
  const map = tripMap(player);
  await expect(button(map, "Day 1")).toHaveAttribute("aria-current", "step");
  await button(map, "Day 2").click();
  await expect(button(map, "Day 2")).toHaveAttribute("aria-current", "step");
  await expect(button(player, "Resume tour")).toBeVisible();
  await player.getByRole("button", { name: /Day 2.*Picnic.*Location unavailable.*Show on board/ }).click();
  await expect(player).toBeHidden();
  await expect(toggle(stop(day(page, 2), "Picnic"))).toBeInViewport();
  await expect(page.getByRole("dialog", { name: "Edit stop" })).toBeHidden();
});

test("skip and rewind a night, jump to the next morning and return directly to the shared stay", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const stay = { kind: "stay", name: "Douro Inn", address: "Porto", arrival: "walk", departure: "drive" };
  const holidays = JSON.parse(trip);
  holidays.days[0].overnight = stay;
  const hotel = [-8.61, 41.15];
  const mountain = [-8.66, 41.19];
  const requests: unknown[] = [];
  await page.route("**/api/play-trip", route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { days: [
      { ...routeData.days[0], stay: { point: hotel, path: [b, hotel], mode: "walk" } },
      { stops: [{ point: mountain, path: [hotel, mountain], mode: "drive" }] },
    ] } });
  });
  await importTrip(page, JSON.stringify(holidays));
  const player = await openPlayer(page);
  await expect(button(player, "Resume tour")).toBeVisible();
  await expect(button(player, "Previous stop")).toBeDisabled();
  await player.press("ArrowRight");
  await expect(player.getByRole("status")).toHaveText("Day 1, Cathedral");
  await button(player, "Next stop").click();
  await expect(player.getByRole("status")).toHaveText("Night 1, Douro Inn");
  await expect(button(tripMap(player), "Day 1")).toHaveAttribute("aria-current", "step");
  await button(tripMap(player), "Day 2").click();
  await expect(player.getByRole("status")).toHaveText("Day 2, Picnic");
  await button(player, "Previous stop").click();
  await expect(player.getByRole("status")).toHaveText("Night 1, Douro Inn");
  await player.getByRole("button", { name: /Night 1.*Douro Inn.*Show on board/ }).click();
  await expect(player).toBeHidden();
  await expect(page.locator("#overnight-0")).toBeFocused();
  expect(requests).toEqual([{ days: [
    { stops: [start, { ...finish, mode: "walk" }], overnight: stay }, { stops: [picnic] },
  ] }]);
});

test("a failed route request can be retried and playback closed without leaving the board", async ({ page }) => {
  let attempts = 0;
  await page.route("**/api/play-trip", route => ++attempts === 1
    ? route.fulfill({ status: 503, json: { error: "Maps unavailable" } })
    : route.fulfill({ json: routeData }));
  await importTrip(page, trip);
  const player = await openPlayer(page);
  await expect(player.getByText("Maps unavailable")).toBeVisible();
  await button(player, "Try again").click();
  await expect(button(tripMap(player), "All days")).toBeVisible();
  await expect(button(player, "Pause tour")).toBeVisible();
  expect(attempts).toBe(2);
  await button(player, "Close trip").click();
  await expect(player).toBeHidden();
  await expect(day(page, 1)).toBeVisible();
});

test("an empty itinerary has no playback action", async ({ page }) => {
  await importTrip(page, JSON.stringify({
    title: "Unplanned trip",
    days: [{ date: "2027-05-15", activities: [] }],
  }));
  await expect(button(page, "Play trip")).toBeHidden();
});


test("a shared board catches up after a private preview without changing the scene", async ({ page, browser }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/play-trip", route => route.fulfill({ json: routeData }));
  await importTrip(page, trip);
  const peer = await browser.newPage();
  try {
    await peer.goto(page.url());
    await expect(button(page, "Trip chat")).toHaveAttribute("data-peer-count", "2");
    const player = await openPlayer(page);
    const card = player.getByRole("button", { name: /Riverside.*Show on board/ });
    await expect(card).toContainText("09:00");
    const dialog = await editStop(stop(day(peer, 1), start.name));
    await dialog.getByLabel(/^Time/).fill("10:45");
    await andSaved(peer, () => button(dialog, "Save changes").click());
    await expect(card).toContainText("09:00");
    await button(player, "Close trip").click();
    await expect(toggle(stop(day(page, 1), start.name))).toContainText("10:45");
  } finally {
    await peer.close();
  }
});
