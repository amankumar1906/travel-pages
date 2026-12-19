import { expect, test } from "@playwright/test";
import {
  addStop,
  andSaved,
  createTrip,
  day,
  editStop,
  EXAMPLE_JSON,
  importTrip,
  saveFailure,
  saveStatus,
  showItineraryForm,
  stop,
  stops,
  titleField,
  toggle,
  tripId,
} from "./helpers";

test.describe("persistence", () => {
  test("opens a new trip at /i/<uuid> and reloads it from the server", async ({ page, context }) => {
    await importTrip(page, EXAMPLE_JSON);
    await expect(page).toHaveURL(/\/i\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    await expect(saveStatus(page)).toHaveText("Saved");
    const url = page.url();

    // A second tab has no state of its own: everything it shows was stored.
    const reopened = await context.newPage();
    await reopened.goto(url);
    await expect(titleField(reopened)).toHaveValue("Lisbon");
    await expect(toggle(stop(day(reopened, 1), "Lunch"))).toContainText("13:00");
    await expect(day(reopened, 2).getByText("Nothing planned yet.")).toBeVisible();
  });

  test("autosaves every kind of edit", async ({ page }) => {
    await importTrip(page, EXAMPLE_JSON);
    const first = day(page, 1);
    const second = day(page, 2);

    await andSaved(page, () => titleField(page).fill("Lisbon in May"));
    await andSaved(page, () => addStop(first, { name: "Coffee", time: "09:00", address: "Chiado" }));
    await andSaved(page, () => addStop(second, { name: "Tram 28" }));
    const details = await editStop(stop(first, "Lunch"));
    await details.getByLabel(/^Notes/).fill("Meet at the north door");
    await andSaved(page, () => details.getByRole("button", { name: "Save changes" }).click());
    await first.getByRole("button", { name: "Drag Lunch" }).press("Space");
    await page.keyboard.press("ArrowUp");
    await andSaved(page, () => page.keyboard.press("Enter"));

    await page.reload();
    await expect(titleField(page)).toHaveValue("Lisbon in May");
    await expect(stops(day(page, 1))).toHaveText([/Lunch/, /Coffee/]);
    await expect(toggle(stop(day(page, 1), "Coffee"))).toContainText("Chiado");
    await expect(stops(day(page, 2))).toHaveText([/Tram 28/]);
    const reopened = await editStop(stop(day(page, 1), "Lunch"));
    await expect(reopened.getByLabel(/^Notes/)).toHaveValue("Meet at the north door");
  });

  test("saves a deletion, and its undo", async ({ page }) => {
    await importTrip(page, EXAMPLE_JSON);
    const first = day(page, 1);

    const lunch = await editStop(stop(first, "Lunch"));
    await andSaved(page, () => lunch.getByRole("button", { name: "Delete" }).click());
    await page.reload();
    await expect(day(page, 1).getByText("Nothing planned yet.")).toBeVisible();

    await andSaved(page, () => addStop(first, { name: "Dinner", time: "20:00" }));
    const dinner = await editStop(stop(first, "Dinner"));
    await andSaved(page, () => dinner.getByRole("button", { name: "Delete" }).click());
    await andSaved(page, () => page.getByRole("button", { name: "Undo" }).click());
    await page.reload();
    await expect(stops(day(page, 1))).toHaveText([/Dinner/]);
  });

  test("shows a save failure, keeps the edit and saves it on retry", async ({ page }) => {
    await importTrip(page, EXAMPLE_JSON);
    const url = page.url();

    // Cut the connection for saves only.
    await page.route("**/api/trips/*", (route) =>
      route.request().method() === "PUT" ? route.abort("connectionrefused") : route.fallback(),
    );
    await titleField(page).fill("Lisbon, offline");

    const alert = saveFailure(page);
    await expect(alert).toContainText("Changes are not saved.");
    await expect(alert).toContainText("Could not reach the server.");
    await expect(saveStatus(page)).toHaveText("Not saved");
    await expect(titleField(page)).toHaveValue("Lisbon, offline");

    // Nothing reached the server yet.
    const before = await page.request.get(`/api/trips/${tripId(page)}`);
    expect((await before.json()).trip.title).toBe("Lisbon");

    await page.unroute("**/api/trips/*");
    await andSaved(page, () => alert.getByRole("button", { name: "Retry now" }).click());
    await expect(alert).toHaveCount(0);

    await page.goto(url);
    await expect(titleField(page)).toHaveValue("Lisbon, offline");
  });

  test("reports a rejected save with the server's reason", async ({ page }) => {
    await importTrip(page, EXAMPLE_JSON);

    await page.route("**/api/trips/*", (route) =>
      route.request().method() === "PUT"
        ? route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({
              error: "storage_unavailable",
              message: "The database is not reachable right now.",
            }),
          })
        : route.fallback(),
    );
    await titleField(page).fill("Lisbon again");

    const alert = saveFailure(page);
    await expect(alert).toContainText("The database is not reachable right now.");
    await expect(alert).toContainText("will be sent again shortly");
  });

  test("says so when no itinerary lives at the link", async ({ page }) => {
    await page.goto("/i/11111111-1111-4111-8111-111111111111");
    await expect(page.getByRole("heading", { name: "No itinerary at this link" })).toBeVisible();

    await page.goto("/i/not-an-id");
    await expect(page.getByRole("heading", { name: "No itinerary at this link" })).toBeVisible();
    await page.getByRole("link", { name: "create or open an itinerary" }).click();
    await expect(page).toHaveURL("/");
    const create = await showItineraryForm(page, "Create itinerary");
    await expect(create.getByRole("heading", { name: "Create itinerary" })).toBeVisible();
  });

  test("keeps two trips apart", async ({ page }) => {
    await importTrip(page, EXAMPLE_JSON);
    const lisbon = page.url();

    await createTrip(page, "Porto", "2027-06-01", "2027-06-02");
    const porto = page.url();
    expect(porto).not.toBe(lisbon);
    await andSaved(page, () => addStop(day(page, 1), { name: "Port tasting", time: "17:00" }));

    await page.goto(lisbon);
    await expect(titleField(page)).toHaveValue("Lisbon");
    await expect(stops(day(page, 1))).toHaveText([/Lunch/]);
    await expect(page.getByText("Port tasting")).toHaveCount(0);

    await page.goto(porto);
    await expect(titleField(page)).toHaveValue("Porto");
    await expect(stops(day(page, 1))).toHaveText([/Port tasting/]);
    await expect(page.getByText("Lunch")).toHaveCount(0);
  });
});

test.describe("trips API through the web app", () => {
  const trip = { title: "Via proxy", days: [{ date: "2027-05-15", activities: [{ name: "Walk" }] }] };

  test("creates, loads and replaces a trip", async ({ request }) => {
    const created = await request.post("/api/trips", { data: trip });
    expect(created.status()).toBe(201);
    const { id } = await created.json();
    expect(created.headers().location).toBe(`/api/trips/${id}`);

    const loaded = await request.get(`/api/trips/${id}`);
    expect(loaded.status()).toBe(200);
    const snapshot = await loaded.json();
    expect(snapshot.trip).toEqual(trip);
    expect(loaded.headers()["cache-control"]).toBe("no-store");

    const edited = { ...trip, title: "Via proxy, edited" };
    const unversioned = await request.put(`/api/trips/${id}`, { data: edited });
    expect(unversioned.status()).toBe(428);
    const headers = { "X-Trip-Version": snapshot.updatedAt };
    const saved = await request.put(`/api/trips/${id}`, { data: edited, headers });
    expect(saved.status()).toBe(200);
    const stale = await request.put(`/api/trips/${id}`, { data: trip, headers });
    expect(stale.status()).toBe(409);
    expect((await stale.json()).error).toBe("version_conflict");
    expect((await (await request.get(`/api/trips/${id}`)).json()).trip).toEqual(edited);
  });

  test("passes validation errors and 404s through unchanged", async ({ request }) => {
    const invalid = await request.post("/api/trips", { data: { title: "No days" } });
    expect(invalid.status()).toBe(422);
    expect((await invalid.json()).issues).toEqual([
      { path: "days", message: 'Add a "days" list with one entry per day.' },
    ]);

    const missing = await request.get("/api/trips/11111111-1111-4111-8111-111111111111");
    expect(missing.status()).toBe(404);
    expect((await missing.json()).error).toBe("not_found");
  });
});
