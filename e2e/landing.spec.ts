import { expect, test, type Page } from "@playwright/test";

/** The submit buttons stay disabled until the page is interactive. */
async function openLanding(page: Page) {
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Create itinerary" }),
  ).toBeEnabled();
}

test.describe("landing page", () => {
  test.beforeEach(async ({ page }) => {
    await openLanding(page);
  });

  test("shows only Create itinerary and Open itinerary", async ({ page }) => {
    await expect(page.getByRole("heading", { level: 2 })).toHaveText([
      "Create itinerary",
      "Open itinerary",
    ]);
    await expect(page.getByRole("button")).toHaveText([
      "Create itinerary",
      "Open itinerary",
    ]);
    await expect(page.getByRole("link")).toHaveCount(0);
  });

  test("fits the screen with comfortable tap targets", async ({ page }) => {
    const sidewaysOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(sidewaysOverflow).toBeLessThanOrEqual(0);

    for (const control of [
      page.getByLabel("Trip title"),
      page.getByLabel("Start date"),
      page.getByLabel("End date"),
      page.getByLabel("Itinerary JSON"),
      page.getByRole("button", { name: "Create itinerary" }),
      page.getByRole("button", { name: "Open itinerary" }),
    ]) {
      const box = await control.boundingBox();
      expect(box, "control is laid out").not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }
  });

  test("create form asks for a title and both dates", async ({ page }) => {
    const create = page.getByRole("region", { name: "Create itinerary" });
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
    const create = page.getByRole("region", { name: "Create itinerary" });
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
    const create = page.getByRole("region", { name: "Create itinerary" });
    await create.getByLabel("Start date").fill("2027-05-15");
    await create.getByLabel("End date").fill("2027-05-16");

    await expect(
      create.getByText("2 days · Sat 15 May to Sun 16 May 2027"),
    ).toBeVisible();
  });

  test("open form keeps text that is not JSON and explains", async ({ page }) => {
    const open = page.getByRole("region", { name: "Open itinerary" });
    const input = open.getByLabel("Itinerary JSON");

    await open.getByRole("button", { name: "Open itinerary" }).click();
    await expect(open.getByRole("alert")).toHaveText(
      "Paste the itinerary JSON first.",
    );

    await input.fill('{"title":"Lisbon",');
    await open.getByRole("button", { name: "Open itinerary" }).click();
    await expect(open.getByRole("alert")).toContainText("not valid JSON");
    await expect(input).toHaveValue('{"title":"Lisbon",');
    await expect(input).toHaveAttribute("aria-invalid", "true");
  });
});
