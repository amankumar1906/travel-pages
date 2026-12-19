/**
 * The handoff from an external agent, start to finish.
 *
 * Both ways into the app are driven through the browser: pasting the agent's
 * JSON, and creating a trip by hand.
 */
import { expect, test } from "@playwright/test";
import {
  addStop,
  andSaved,
  createTrip,
  day,
  dayHeadings,
  editStop,
  importTrip,
  openLanding,
  showItineraryForm,
  stop,
  stops,
  titleField,
  toggle,
  tripId,
} from "./helpers";

// Exactly what the agent sends.
const AGENT_JSON = `{"title":"Lisbon","days":[{"date":"2027-05-15","activities":[
  {"name":"Lunch","time":"13:00","address":"Market Hall","notes":"Meet outside"}
]},{"date":"2027-05-16","activities":[]}]}`;

test("an agent's itinerary is imported, edited, reopened and kept apart from a hand-made trip", async ({
  page,
  browser,
}) => {
  // 1. Import the example.
  await importTrip(page, AGENT_JSON);
  const lisbonUrl = page.url();
  const lisbonId = tripId(page);

  await expect(titleField(page)).toHaveValue("Lisbon");
  await expect(dayHeadings(page)).toHaveText([
    /Day 1\s*Sat 15 May/,
    /Day 2\s*Sun 16 May/,
  ]);
  const lunch = stop(day(page, 1), "Lunch");
  await expect(toggle(lunch)).toContainText("13:00");
  await expect(toggle(lunch)).toContainText("Market Hall");
  await expect(day(page, 2).getByText("Nothing planned yet.")).toBeVisible();

  // 2. Move lunch to 13:30.
  const draft = await editStop(lunch);
  await expect(draft.getByLabel(/^Notes/)).toHaveValue("Meet outside");
  await draft.getByLabel(/^Time/).fill("13:30");
  await andSaved(page, () => draft.getByRole("button", { name: "Save changes" }).click());
  await expect(toggle(lunch)).toContainText("13:30");

  // 3. Reopen the URL in a browser that has never seen this trip.
  const visitor = await browser.newContext();
  const reopened = await visitor.newPage();
  await reopened.goto(lisbonUrl);

  await expect(titleField(reopened)).toHaveValue("Lisbon");
  await expect(dayHeadings(reopened)).toHaveText([
    /Day 1\s*Sat 15 May/,
    /Day 2\s*Sun 16 May/,
  ]);
  const reopenedLunch = stop(day(reopened, 1), "Lunch");
  await expect(stops(day(reopened, 1))).toHaveCount(1);
  await expect(toggle(reopenedLunch)).toContainText("13:30");
  await expect(toggle(reopenedLunch)).not.toContainText("13:00");
  await expect(toggle(reopenedLunch)).toContainText("Market Hall");
  const details = await editStop(reopenedLunch);
  await expect(details.getByLabel(/^Notes/)).toHaveValue("Meet outside");
  await details.getByRole("button", { name: "Cancel" }).click();
  await expect(day(reopened, 2).getByText("Nothing planned yet.")).toBeVisible();
  await visitor.close();

  // 4. Create a second trip by hand.
  await createTrip(page, "Porto", "2027-06-01", "2027-06-02");
  const portoUrl = page.url();
  const portoId = tripId(page);
  expect(portoId).not.toBe(lisbonId);
  await expect(dayHeadings(page)).toHaveText([
    /Day 1\s*Tue 1 Jun/,
    /Day 2\s*Wed 2 Jun/,
  ]);
  await andSaved(page, () =>
    addStop(day(page, 1), { name: "Port tasting", time: "17:00", address: "Vila Nova de Gaia" }),
  );
  await andSaved(page, () => addStop(day(page, 2), { name: "Bookshop" }));

  // 5. The two trips do not leak into each other, on screen or in storage.
  await page.goto(lisbonUrl);
  await expect(titleField(page)).toHaveValue("Lisbon");
  await expect(stops(day(page, 1))).toHaveText([/Lunch/]);
  await expect(toggle(stop(day(page, 1), "Lunch"))).toContainText("13:30");
  await expect(day(page, 2).getByText("Nothing planned yet.")).toBeVisible();

  await page.goto(portoUrl);
  await expect(titleField(page)).toHaveValue("Porto");
  await expect(stops(day(page, 1))).toHaveText([/Port tasting/]);
  await expect(stops(day(page, 2))).toHaveText([/Bookshop/]);

  const lisbon = await (await page.request.get(`/api/trips/${lisbonId}`)).json();
  const porto = await (await page.request.get(`/api/trips/${portoId}`)).json();
  expect(lisbon.trip).toEqual({
    title: "Lisbon",
    days: [
      {
        date: "2027-05-15",
        activities: [{ name: "Lunch", time: "13:30", address: "Market Hall", notes: "Meet outside" }],
      },
      { date: "2027-05-16", activities: [] },
    ],
  });
  expect(porto.trip).toEqual({
    title: "Porto",
    days: [
      {
        date: "2027-06-01",
        activities: [{ name: "Port tasting", time: "17:00", address: "Vila Nova de Gaia" }],
      },
      { date: "2027-06-02", activities: [{ name: "Bookshop" }] },
    ],
  });
});

test("invalid JSON from an agent is kept, explained and not saved", async ({ page }) => {
  let creates = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/api/trips") creates += 1;
  });
  await openLanding(page);
  const form = await showItineraryForm(page, "Open itinerary");
  const input = form.getByLabel("Itinerary JSON");
  const submit = form.getByRole("button", { name: "Open itinerary" });
  const problem = form.getByRole("alert");

  // Cut off mid-document.
  const truncated = AGENT_JSON.slice(0, 60);
  await input.fill(truncated);
  await submit.click();
  await expect(problem).toContainText("This is not valid JSON. The text ends before the JSON is complete.");
  await expect(input).toHaveValue(truncated);

  // Valid JSON, but an activity has no name and the date is not a date.
  const faulty = AGENT_JSON.replace('"name":"Lunch",', "").replace("2027-05-16", "16/05/2027");
  await input.fill(faulty);
  await submit.click();
  await expect(problem).toContainText("2 problems in this itinerary. Nothing was saved.");
  await expect(problem.getByRole("listitem")).toHaveText([
    /^days\[0\]\.activities\[0\]\.name\s*Add a name for this activity\./,
    /^days\[1\]\.date\s*"16\/05\/2027" is not a calendar date/,
  ]);
  await expect(input).toHaveValue(faulty);

  await expect(page).toHaveURL(/\/$/);
  expect(creates).toBe(0);
});
