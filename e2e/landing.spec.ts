import { expect, test, type Locator } from "@playwright/test";
import { day, openLanding, showItineraryForm } from "./helpers";

async function expectTapTargets(...controls: Locator[]) {
  for (const control of controls) {
    await expect(control).toBeVisible();
    const box = await control.boundingBox();
    expect(box, "control is laid out").not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
}

test.describe("landing page", () => {
  test.beforeEach(async ({ page }) => {
    await openLanding(page);
  });

  test("shows the two itinerary actions and help links before opening a form", async ({ page }) => {
    await expect(page).toHaveTitle(/Travel Pages/);
    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
    for (const name of ["Create itinerary", "Open itinerary"]) {
      await expect(main.getByRole("button", { name, exact: true })).toBeVisible();
    }
    const nav = page.getByRole("navigation");
    for (const name of ["How it works", "FAQ"]) {
      await expect(nav.getByRole("link", { name, exact: true })).toBeVisible();
    }
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Trip title" })).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Itinerary JSON" })).toHaveCount(0);
  });

  test("opens the four-day Kyoto example without creating a saved trip", async ({ page }) => {
    const creates: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && new URL(request.url()).pathname === "/api/trips") {
        creates.push(request.url());
      }
    });
    const explore = page.getByRole("link", { name: /Explore Kyoto/ });
    await expect(explore).toHaveAttribute("href", "/example");
    await explore.click();
    await expect(page).toHaveURL("/example");
    await expect(page).toHaveTitle(/Kyoto/);
    await expect(page.getByRole("region", { name: /^Day \d+\b/ })).toHaveCount(4);
    for (const number of [1, 2, 3, 4]) {
      await expect(day(page, number)).toBeVisible();
    }
    expect(creates).toEqual([]);
  });

  for (const name of ["Create itinerary", "Open itinerary"]) {
    test(`${name} takes focus and returns it to its button on Escape`, async ({ page }) => {
      const launcher = page.getByRole("button", { name, exact: true });
      await launcher.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name, exact: true });
      await expect(dialog.and(page.locator("dialog:modal"))).toBeVisible();
      await expect(dialog.locator(":focus")).toBeVisible();
      await expect(dialog.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(launcher).toBeFocused();
      await expect(page).toHaveURL("/");
    });
  }

  test("the creation choice stays keyboard accessible and waits for input", async ({ page }) => {
    const writes: string[] = [];
    page.on("request", request => {
      if (request.method() === "POST" && /\/api\/(?:plan|trips)/.test(request.url())) writes.push(request.url());
    });
    await page.getByRole("button", { name: "Create itinerary", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Create itinerary" });
    const bot = dialog.getByRole("button", { name: "Plan with Travelbot", exact: true });
    const manual = dialog.getByRole("button", { name: "Start from scratch", exact: true });
    await expectTapTargets(bot, manual);
    await expect(bot).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog.getByRole("textbox", { name: "Describe your trip" })).toBeVisible();
    await dialog.getByRole("button", { name: "Back", exact: true }).click();
    await manual.click();
    await expect(dialog.getByLabel("Trip title")).toBeVisible();
    await dialog.getByRole("button", { name: "Back", exact: true }).click();
    await expect(bot).toBeVisible();
    expect(writes).toEqual([]);
  });

  test("fits the screen with comfortable tap targets", async ({ page }) => {
    const sidewaysOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(sidewaysOverflow).toBeLessThanOrEqual(0);

    await expectTapTargets(
      page.getByRole("button", { name: "Create itinerary", exact: true }),
      page.getByRole("button", { name: "Open itinerary", exact: true }),
    );
    const create = await showItineraryForm(page, "Create itinerary");
    await expectTapTargets(
      create.getByLabel("Trip title"),
      create.getByLabel("Start date"),
      create.getByLabel("End date"),
      create.getByRole("button", { name: "Create itinerary" }),
    );
    await page.keyboard.press("Escape");
    await expect(create).toBeHidden();
    const open = await showItineraryForm(page, "Open itinerary");
    await expectTapTargets(
      open.getByLabel("Itinerary JSON"),
      open.getByRole("button", { name: "Open itinerary" }),
    );
  });

  test("create form asks for a title and both dates", async ({ page }) => {
    const create = await showItineraryForm(page, "Create itinerary");
    await create.getByRole("button", { name: "Create itinerary" }).click();

    await expect(create.getByText("Give the trip a title.")).toBeVisible();
    await expect(create.getByText("Pick a start date.")).toBeVisible();
    await expect(create.getByText("Pick an end date.")).toBeVisible();
    await expect(create.getByLabel("Trip title")).toBeFocused();
    await expect(create.getByLabel("Trip title")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  test("create form rejects an end date before the start", async ({ page }) => {
    const create = await showItineraryForm(page, "Create itinerary");
    await create.getByLabel("Trip title").fill("Lisbon");
    await create.getByLabel("Start date").fill("2027-05-16");
    await create.getByLabel("End date").fill("2027-05-15");
    await create.getByRole("button", { name: "Create itinerary" }).click();

    await expect(
      create.getByText("The end date is before the start date."),
    ).toBeVisible();
    await expect(create.getByLabel("End date")).toBeFocused();
    await expect(create.getByLabel("Trip title")).toHaveValue("Lisbon");
  });

  test("create form counts the days in the range", async ({ page }) => {
    const create = await showItineraryForm(page, "Create itinerary");
    await create.getByLabel("Start date").fill("2027-05-15");
    await create.getByLabel("End date").fill("2027-05-16");

    await expect(
      create.getByText("2 days · Sat 15 May to Sun 16 May 2027"),
    ).toBeVisible();
  });

  test("open form keeps text that is not JSON and explains", async ({ page }) => {
    const open = await showItineraryForm(page, "Open itinerary");
    const input = open.getByLabel("Itinerary JSON");

    await open.getByRole("button", { name: "Open itinerary" }).click();
    await expect(open.getByRole("alert")).toHaveText(
      "Paste the itinerary JSON first.",
    );

    await input.fill('{"title":"Lisbon",');
    await open.getByRole("button", { name: "Open itinerary" }).click();
    await expect(open.getByRole("alert")).toContainText("This is not valid JSON.");
    await expect(input).toHaveValue('{"title":"Lisbon",');
    await expect(input).toHaveAttribute("aria-invalid", "true");
  });
});
