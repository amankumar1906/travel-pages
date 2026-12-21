import { expect, test, type Page } from "@playwright/test";
import { andSaved, importTrip, tripId } from "./helpers";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const days = [
  { date: "2028-05-01", activities: [{ name: "Dinner", address: "Paris, France", time: "22:00" }] },
  { date: "2028-05-02", activities: [{ name: "Coffee", address: "Rome, Italy", time: "08:00" }] },
  { date: "2028-05-03", activities: [{ name: "Lunch", address: "Rome, Italy" }] },
];
const trip = JSON.stringify({ title: "Spring", days });

test("an overnight hint is optional, shared, dismissible and never starts an AI review", async ({ page, browser }) => {
  const requests: string[] = [];
  page.on("request", r => { if (r.url().endsWith("/api/plan")) requests.push(r.url()); });
  await importTrip(page, trip);
  const url = "/api/trips/" + tripId(page);
  const read = async () => (await (await page.request.get(url)).json()).trip;
  const before = await read();
  const peer = await browser.newPage({ viewport: page.viewportSize() });
  try {
    await peer.goto(page.url());
    await expect(button(peer, "Trip chat")).toHaveAttribute("data-peer-count", "2");
    await button(page, "Trip checks").click();
    const text = "How will you get from Paris to Rome?";
    await expect(page.getByText(text)).toBeVisible();
    await button(page, "Dismiss overnight suggestion for Day 1").click();
    await expect(page.getByText(text)).toBeHidden();
    await expect(page.getByRole("region", { name: "Connections" })).toHaveCount(0);
    await button(page, "Close review").click();
    await expect(button(page, "Play trip")).toBeEnabled();
    await expect(await read()).toEqual(before);
    await button(peer, "Trip checks").click();
    await expect(peer.getByRole("dialog", { name: "Trip checks" })).toBeVisible();
    await expect(peer.getByText(text)).toHaveCount(0);
    await expect(peer.getByRole("region", { name: "Connections" })).toHaveCount(0);
    await button(peer, "Close review").click();
    await page.locator("#overnight-0").click();
    const dialog = page.getByRole("dialog", { name: "Night 1" });
    await dialog.getByText("Overnight travel").click();
    await dialog.getByLabel("Travel mode").selectOption("train");
    await andSaved(page, () => dialog.getByRole("button", { name: "Save", exact: true }).click());
    await expect(peer.locator("#overnight-0")).toContainText("Overnight train");
    expect((await read()).days[0].overnight).toEqual({ kind: "transit", mode: "train" });
    expect(requests).toEqual([]);
  } finally {
    await peer.close();
  }
});

test("mixed Mumbai address formats only prompt for the onward trip to Pune", async ({ page }) => {
  const stops = [
    { name: "Flora Fountain", address: "Dadabhai Naoroji Road at Veer Nariman Road, Mumbai, Maharashtra 400001, India" },
    { name: "Abode Bombay", address: "Lansdowne House, M. B. Marg, Apollo Bunder, Colaba, Mumbai, Maharashtra 400001, India" },
    { name: "Basilica of Our Lady of the Mount", address: "Mount Mary Road, Bandra West, Mumbai" },
    { name: "Shaniwar Wada", address: "Shaniwar Peth, Pune, Maharashtra 411030, India" },
  ];
  await importTrip(page, JSON.stringify({
    title: "Mumbai and Pune",
    days: stops.map((stop, i) => ({ date: "2026-12-" + (27 + i), activities: [stop] })),
  }));
  await button(page, "Trip checks").click();
  const connections = page.getByRole("region", { name: "Connections" });
  await expect(connections.getByText("How will you get from Mumbai to Pune?")).toBeVisible();
  await expect(connections.getByText("Day 3 → 4")).toBeVisible();
  await expect(button(page, "Next connection")).toHaveCount(0);
});

test("six days in one metro area have five optional stay slots and no overnight review prompts", async ({ page }) => {
  const places = [
    ["Griffith Observatory", "Los Angeles", 34.119, -118.3],
    ["Pier", "Santa Monica", 34.009, -118.497],
    ["The Broad", "Los Angeles", 34.054, -118.25],
    ["Huntington Library", "San Marino", 34.128, -118.115],
    ["Getty Center", "Los Angeles", 34.078, -118.475],
    ["Grand Central Market", "Los Angeles", 34.051, -118.249],
  ];
  const local = {
    title: "Six days in LA",
    days: places.map(([name, address, lat, lon], i) => ({
      date: "2028-05-0" + (i + 1), activities: [{ name, address, pin: { lat, lon, source: "auto" } }],
    })),
  };
  await importTrip(page, JSON.stringify(local));
  await expect(page.locator("[data-overnight]")).toHaveText(Array(5).fill("Add stay"));
  const review = button(page, "Trip checks");
  await expect(review).toHaveAttribute("title", "Check timing, routes and map pins, or ask AI for suggestions.");
  await review.click();
  const drawer = page.getByRole("dialog", { name: "Trip checks" });
  await expect(drawer).toBeVisible();
  await expect(drawer).not.toContainText(/Connections|Check locations|Where will you spend the night/);
  await button(page, "Close review").click();
  await page.locator("#overnight-0").click();
  const night = page.getByRole("dialog", { name: "Night 1" });
  await expect(night.getByLabel("Length of stay").locator("option")).toHaveCount(5);
  await night.getByRole("button", { name: "Cancel" }).click();
  const saved = await (await page.request.get("/api/trips/" + tripId(page))).json();
  expect(saved.trip.days).toEqual(local.days);
});

test("reusing last night's stay copies the pin without guessing new travel modes", async ({ page }) => {
  const stay = { kind: "stay", name: "Canal House", address: "2 River Lane",
    pin: { lat: 41.9, lon: 12.49, source: "manual" }, arrival: "drive", departure: "walk" };
  await importTrip(page, JSON.stringify({ title: "Weekend", days: [{ ...days[0], overnight: stay }, ...days.slice(1)] }));
  await page.locator("#overnight-1").click();
  const dialog = page.getByRole("dialog", { name: "Night 2" });
  await dialog.getByRole("button", { name: "Same as last night" }).click();
  await expect(dialog.getByLabel("Place to stay")).toHaveValue(stay.name);
  await expect(dialog.getByLabel("Address (optional)")).toHaveValue(stay.address);
  await expect(dialog.getByText("Pinned on map")).toBeVisible();
  await andSaved(page, () => dialog.getByRole("button", { name: "Save", exact: true }).click());
  const saved = await (await page.request.get("/api/trips/" + tripId(page))).json();
  expect(saved.trip.days[1].overnight).toEqual({ kind: "stay", name: stay.name, address: stay.address, pin: stay.pin });
});

test("a hotel can be reused across nights, edited independently and removed without moving activities", async ({ page }) => {
  await importTrip(page, trip);
  await expect(page.locator("[data-overnight]")).toHaveCount(2);
  await button(page, "Trip checks").click();
  await button(page, "Plan overnight").click();
  const dialog = page.getByRole("dialog", { name: "Night 1" });
  await dialog.getByLabel("Place to stay").fill("Canal House");
  await dialog.getByLabel("Address (optional)").fill("2 River Lane");
  await dialog.getByLabel("Length of stay").selectOption("2");
  await dialog.getByLabel("Getting there").selectOption("drive");
  await dialog.getByLabel("Next morning").selectOption("walk");
  await andSaved(page, () => dialog.getByRole("button", { name: "Save", exact: true }).click());
  await page.reload();
  await expect(page.locator("[data-overnight]")).toHaveText(["Canal House", "Canal House"]);
  await page.locator("#overnight-0").click();
  await expect(dialog.getByLabel("Getting there")).toHaveValue("drive");
  await expect(dialog.getByLabel("Next morning")).toHaveValue("walk");
  await andSaved(page, () => button(page, "Remove overnight").click());
  const result = (await (await page.request.get("/api/trips/" + tripId(page))).json()).trip;
  expect(result.days[0]).toEqual(days[0]);
  expect(result.days[1]).toEqual({ ...days[1], overnight: {
    kind: "stay", name: "Canal House", address: "2 River Lane", arrival: "drive", departure: "walk",
  } });
  expect(result.days[2]).toEqual(days[2]);
});

test("a missing travel mode opens the relevant connector from review", async ({ page }) => {
  await importTrip(page, JSON.stringify({ title: "A walk", days: [
    { date: days[0].date, activities: [{ name: "Quay" }, { name: "Garden" }] },
  ] }));
  await expect(page.locator("[data-overnight]")).toHaveCount(0);
  await button(page, "Trip checks").click();
  const review = page.getByRole("dialog", { name: "Trip checks" });
  await review.getByRole("button", { name: "Add travel" }).click();
  await expect(review).toBeHidden();
  await expect(page.getByRole("dialog")).toContainText("Quay");
  await expect(page.getByRole("dialog")).toContainText("Garden");
});
