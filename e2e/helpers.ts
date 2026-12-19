import { expect, type Locator, type Page } from "@playwright/test";

/** The handoff example an external agent would send. */
export const EXAMPLE_JSON = `{"title":"Lisbon","days":[{"date":"2027-05-15","activities":[
  {"name":"Lunch","time":"13:00","address":"Market Hall","notes":"Meet outside"}
]},{"date":"2027-05-16","activities":[]}]}`;

/** Wait until both buttons can open their dialogs. */
export async function openLanding(page: Page) {
  await page.goto("/");
  for (const name of ["Create itinerary", "Open itinerary"]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeEnabled();
  }
}

/** Scope the submit button to its form because the launcher has the same name. */
export async function showItineraryForm(
  page: Page,
  name: "Create itinerary" | "Open itinerary",
): Promise<Locator> {
  await page.getByRole("button", { name, exact: true }).click();
  const dialog = page.getByRole("dialog", { name, exact: true });
  await expect(dialog).toBeVisible();
  if (name === "Create itinerary") {
    await dialog.getByRole("button", { name: "Start from scratch", exact: true }).click();
  }
  const form = dialog.getByRole("region", { name, exact: true });
  await expect(form.getByRole("button", { name, exact: true })).toBeEnabled();
  return form;
}

/** Fill in Create itinerary and wait for the editor. */
export async function createTrip(page: Page, title: string, start: string, end: string) {
  await openLanding(page);
  const form = await showItineraryForm(page, "Create itinerary");
  await form.getByLabel("Trip title").fill(title);
  await form.getByLabel("Start date").fill(start);
  await form.getByLabel("End date").fill(end);
  await form.getByRole("button", { name: "Create itinerary" }).click();
  await editorReady(page);
  await expect(titleField(page)).toHaveValue(title);
}

/** Paste JSON into Open itinerary and wait for the editor. */
export async function importTrip(page: Page, json: string) {
  await openLanding(page);
  const form = await showItineraryForm(page, "Open itinerary");
  await form.getByLabel("Itinerary JSON").fill(json);
  await form.getByRole("button", { name: "Open itinerary" }).click();
  await editorReady(page);
}

/**
 * Wait until the editor has replaced the landing page.
 *
 * The landing page stays in the DOM, hidden, after navigating away. A locator
 * that resolved to one of its fields before the switch would keep waiting on
 * that hidden field, so nothing should touch the editor until a day is shown.
 */
export async function editorReady(page: Page) {
  await page.waitForURL(/\/i\/[0-9a-f-]{36}$/);
  await expect(day(page, 1)).toBeVisible();
}

/** The save state in the editor's top bar: Saved, Saving… or Not saved. */
export function saveStatus(page: Page): Locator {
  return page.locator("header [data-state]").filter({ visible: true });
}

/** The band that appears under the top bar while a save is failing. */
export function saveFailure(page: Page): Locator {
  // Next.js keeps its own route announcer in the page as a second alert.
  return page.getByRole("alert").filter({ hasText: "Changes are not saved." });
}

/** Run an edit, then wait until autosave has stored it. */
export async function andSaved(page: Page, edit: () => Promise<unknown>) {
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" &&
      response.url().includes("/api/trips/") &&
      response.ok(),
  );
  await edit();
  await saved;
  await expect(saveStatus(page)).toHaveText("Saved");
}

/** The id in an itinerary URL. */
export function tripId(page: Page): string {
  const match = /\/i\/([0-9a-f-]{36})$/.exec(new URL(page.url()).pathname);
  if (!match) throw new Error(`Not an itinerary URL: ${page.url()}`);
  return match[1];
}

/** The editor's title field. Found by role, which skips the hidden landing form. */
export function titleField(page: Page): Locator {
  return page.getByRole("textbox", { name: "Trip title" });
}

/** One day of the editor, by its position starting at 1. */
export function day(page: Page, number: number): Locator {
  return page.getByRole("region", { name: new RegExp(`^Day ${number}\\b`) });
}

/** Day headings in itinerary order, independent of the day navigation. */
export function dayHeadings(page: Page): Locator {
  return page.getByRole("region", { name: /^Day \d+\b/ }).getByRole("heading", { level: 2 });
}

/** The rows of a day, in order. */
export function stops(dayRegion: Locator): Locator {
  return dayRegion.getByRole("listitem");
}

/** One stop row, found by its name. */
export function stop(dayRegion: Locator, name: string): Locator {
  return stops(dayRegion).filter({ hasText: name });
}

/** The stop summary opens its editor. Other card buttons can have their own popups. */
export function toggle(stopRow: Locator): Locator {
  return stopRow.locator('button[data-summary][aria-haspopup="dialog"]');
}

/** Open a stop's local draft in its modal editor. */
export async function editStop(row: Locator) {
  await toggle(row).click();
  const dialog = row.page().getByRole("dialog", { name: "Edit stop" });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Add a stop through a day's dialog, then wait for the new card. */
export async function addStop(
  dayRegion: Locator,
  fields: { name: string; time?: string; address?: string; notes?: string },
) {
  await dayRegion.getByRole("button", { name: /^Add stop to/ }).click();
  const form = dayRegion.page().getByRole("dialog", { name: "Add stop" });
  await form.getByLabel("Name").fill(fields.name);
  if (fields.time) await form.getByLabel(/^Time/).fill(fields.time);
  if (fields.address) await form.getByLabel(/^Address/).fill(fields.address);
  if (fields.notes) await form.getByLabel(/^Notes/).fill(fields.notes);
  await form.getByRole("button", { name: "Add stop" }).click();
  await expect(form).toBeHidden();
  await expect(stop(dayRegion, fields.name)).toBeVisible();
}
