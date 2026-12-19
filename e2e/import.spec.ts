import { expect, test, type Page } from "@playwright/test";
import { countTripsTitled } from "./db";
import {
  day,
  dayHeadings,
  editorReady,
  openLanding,
  showItineraryForm,
  stop,
  stops,
  titleField,
  toggle,
  tripId,
} from "./helpers";

/** A title no other test uses, so database counts belong to this test alone. */
function uniqueTitle(label: string): string {
  return `${label} ${test.info().project.name} ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function openForm(page: Page) {
  const form = page.getByRole("region", { name: "Open itinerary" });
  return {
    form,
    input: form.getByLabel("Itinerary JSON"),
    submit: form.getByRole("button", { name: /^Open/ }),
    problem: form.getByRole("alert"),
  };
}

/** Collect every request this page makes to create a trip. */
function watchCreates(page: Page): { count: () => number } {
  let creates = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/api/trips") creates += 1;
  });
  return { count: () => creates };
}

test.describe("JSON import", () => {
  test.beforeEach(async ({ page }) => {
    await openLanding(page);
    await showItineraryForm(page, "Open itinerary");
  });

  test("Copy prompt sits beside the input and copies an example that imports", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const { form, input, submit } = openForm(page);

    const copy = form.getByRole("button", { name: "Copy prompt" });
    const [copyBox, inputBox] = [await copy.boundingBox(), await input.boundingBox()];
    // Directly above the field, on the label's row.
    expect(copyBox!.y + copyBox!.height).toBeLessThanOrEqual(inputBox!.y + 1);
    expect(inputBox!.y - (copyBox!.y + copyBox!.height)).toBeLessThan(24);

    await copy.click();
    await expect(form.getByRole("button", { name: "Copied" })).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain('"title"');
    expect(copied).toContain("YYYY-MM-DD");
    expect(copied).toContain("HH:MM");
    expect(copied).toContain('"travel"');
    expect(copied).toContain('"estimate"');

    // An agent that follows the copied text produces JSON the form accepts.
    const example = copied.slice(copied.indexOf("{"), copied.lastIndexOf("}") + 1);
    await input.fill(example);
    await submit.click();
    await editorReady(page);
    await expect(titleField(page)).toHaveValue("Lisbon");
    await expect(stops(day(page, 1))).toHaveText([/Lunch/, /Walk through Alfama/]);
    const response = await page.request.get(`/api/trips/${tripId(page)}`);
    expect((await response.json()).trip.days[0].activities[1].travel).toEqual({
      mode: "walk", minutes: 20, km: 1.2, source: "estimate",
    });
  });

  test("creates exactly one trip and opens it in the editor", async ({ page }) => {
    const title = uniqueTitle("One trip");
    const creates = watchCreates(page);
    const { input, submit } = openForm(page);

    await input.fill(
      JSON.stringify({
        title,
        days: [
          {
            date: "2027-05-16",
            activities: [
              { name: "Dinner", time: "20:00", address: "Bairro Alto" },
              { name: "Coffee", time: "08:00" },
              { name: "Wander", notes: "No plan" },
            ],
          },
          { date: "2027-05-15", activities: [] },
        ],
      }),
    );
    // A double click must not create the trip twice.
    await submit.dblclick();
    await editorReady(page);

    expect(creates.count()).toBe(1);
    expect(await countTripsTitled(title)).toBe(1);
    await expect(titleField(page)).toHaveValue(title);

    // Days and activities keep the order they were written in.
    await expect(dayHeadings(page)).toHaveText([/Sun 16 May/, /Sat 15 May/]);
    await expect(stops(day(page, 1))).toHaveText([/Dinner/, /Coffee/, /Wander/]);
    await expect(toggle(stop(day(page, 1), "Wander"))).toContainText("Anytime");
    await expect(toggle(stop(day(page, 1), "Dinner"))).toContainText("Bairro Alto");
  });

  test("accepts JSON pasted with a Markdown code fence around it", async ({ page }) => {
    const { input, submit } = openForm(page);
    await input.fill('```json\n{"title":"Fenced","days":[{"date":"2027-05-15","activities":[]}]}\n```');
    await submit.click();
    await editorReady(page);
    await expect(titleField(page)).toHaveValue("Fenced");
  });

  test("text that is not JSON: kept, explained, cursor on the fault, nothing saved", async ({ page }) => {
    const title = uniqueTitle("Broken");
    const creates = watchCreates(page);
    const { input, submit, problem } = openForm(page);
    const broken = `{\n  "title": "${title}",\n  "days": [oops]\n}`;

    await input.fill(broken);
    await submit.click();

    await expect(problem).toContainText("This is not valid JSON. Something is wrong at line 3, column 12");
    await expect(input).toHaveValue(broken);
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(input).toBeFocused();
    const selected = await input.evaluate((element: HTMLTextAreaElement) =>
      element.value.slice(element.selectionStart, element.selectionEnd),
    );
    expect(selected).toBe("o");

    await expect(page).toHaveURL(/\/$/);
    expect(creates.count()).toBe(0);
    expect(await countTripsTitled(title)).toBe(0);
  });

  test("a faulty field: kept, pointed to by its path, nothing saved", async ({ page }) => {
    const title = uniqueTitle("Nameless");
    const creates = watchCreates(page);
    const { input, submit, problem } = openForm(page);
    const invalid = JSON.stringify({
      title,
      days: [{ date: "2027-05-15", activities: [{ name: "Lunch" }, { time: "13:00" }] }],
    });

    await input.fill(invalid);
    await submit.click();

    await expect(problem).toContainText("1 problem in this itinerary. Nothing was saved.");
    await expect(problem.getByRole("listitem")).toHaveText([
      /days\[0\]\.activities\[1\]\.name\s*Add a name for this activity\./,
    ]);
    await expect(input).toHaveValue(invalid);
    await expect(page).toHaveURL(/\/$/);
    expect(creates.count()).toBe(0);
    expect(await countTripsTitled(title)).toBe(0);

    // Fixing the field in place is enough.
    await input.fill(invalid.replace('{"time":"13:00"}', '{"name":"Coffee","time":"13:00"}'));
    await expect(problem).toHaveCount(0);
    await submit.click();
    await editorReady(page);
    expect(await countTripsTitled(title)).toBe(1);
  });

  test("several faults are listed in document order", async ({ page }) => {
    const { input, submit, problem } = openForm(page);
    await input.fill(
      JSON.stringify({
        days: [
          { date: "15 May 2027", activities: [{ name: "Lunch", time: "1pm", location: "Market Hall" }] },
          { date: "2027-05-16" },
        ],
      }),
    );
    await submit.click();

    await expect(problem).toContainText("5 problems in this itinerary. Nothing was saved.");
    await expect(problem.getByRole("listitem")).toHaveText([
      /^title\s*Add a title for the trip\./,
      /^days\[0\]\.date\s*"15 May 2027" is not a calendar date/,
      /^days\[0\]\.activities\[0\]\.time\s*"1pm" is not a time/,
      /^days\[0\]\.activities\[0\]\.location\s*"location" is not a field here/,
      /^days\[1\]\.activities\s*Add an "activities" list/,
    ]);
  });

  test("shows the server's findings the same way if it rejects the trip", async ({ page }) => {
    const { input, submit, problem } = openForm(page);
    // Stand in for a server that is stricter than this page's copy of the schema.
    await page.route("**/api/trips", (route) =>
      route.fulfill({
        status: 422,
        contentType: "application/json",
        body: JSON.stringify({
          error: "invalid_trip",
          message: "The itinerary is not valid.",
          issues: [{ path: "days[0].date", message: "This date is not allowed." }],
        }),
      }),
    );
    const valid = '{"title":"Lisbon","days":[{"date":"2027-05-15","activities":[]}]}';
    await input.fill(valid);
    await submit.click();

    await expect(problem.getByRole("listitem")).toHaveText([/days\[0\]\.date\s*This date is not allowed\./]);
    await expect(input).toHaveValue(valid);
    await expect(page).toHaveURL(/\/$/);
  });

  test("keeps the text when the service cannot be reached", async ({ page }) => {
    const { input, submit, problem } = openForm(page);
    await page.route("**/api/trips", (route) => route.abort("connectionrefused"));
    const valid = '{"title":"Lisbon","days":[{"date":"2027-05-15","activities":[]}]}';
    await input.fill(valid);
    await submit.click();

    await expect(problem).toContainText("Could not open the itinerary. Could not reach the server.");
    await expect(input).toHaveValue(valid);
    await expect(submit).toBeEnabled();
  });
});
