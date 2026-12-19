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
    await button(page, "Review trip").click();
    const text = "How will you get from Paris to Rome?";
    await expect(page.getByText(text)).toBeVisible();
    await button(page, "Dismiss overnight suggestion for Day 1").click();
    await expect(page.getByText(text)).toBeHidden();
    await expect(page.getByText("Where will you spend the night?")).toBeVisible();
    await button(page, "Close review").click();
    await expect(button(page, "Play trip")).toBeEnabled();
    await expect(await read()).toEqual(before);
    await button(peer, "Review trip").click();
    await expect(peer.getByText("Where will you spend the night?")).toBeVisible();
    await expect(peer.getByText(text)).toHaveCount(0);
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

test("a hotel can be reused across nights, edited independently and removed without moving activities", async ({ page }) => {
  await importTrip(page, trip);
  await expect(page.locator("[data-overnight]")).toHaveCount(2);
  await button(page, "Review trip").click();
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
  await button(page, "Review trip").click();
  const review = page.getByRole("dialog", { name: "Trip review" });
  await review.getByRole("button", { name: "Add travel" }).click();
  await expect(review).toBeHidden();
  await expect(page.getByRole("dialog")).toContainText("Quay");
  await expect(page.getByRole("dialog")).toContainText("Garden");
});
