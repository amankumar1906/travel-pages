import { expect, test, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { andSaved, day, importTrip, stops, tripId } from "./helpers";

const trip = {
  title: "Los Angeles",
  days: [
    { date: "2028-12-25", activities: [{ name: "Lunch", time: "12:00" }] },
    { date: "2028-12-26", activities: [] },
  ],
};

async function ticket() {
  const pdf = await PDFDocument.create();
  pdf.setTitle("Private booking ABC123");
  pdf.addPage([400, 500]).drawText("Passenger details and PNR ABC123", { x: 10, y: 450 });
  pdf.addPage([400, 500]).drawText("Flight to LAX arriving 25 Dec 2028, 09:00", { x: 10, y: 450, size: 14 });
  return { name: "ABC123.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) };
}

async function attach(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  const selection = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach ticket" }).click();
  await (await selection).setFiles(file);
}

test("Travelbot uses only the selected PDF page and inserts the flight after approval", async ({ page }) => {
  const requests: Record<string, unknown>[] = [];
  const arrival = { name: "Flight arrival at LAX", address: "Los Angeles International Airport, Los Angeles", time: "09:00" };
  await page.route("**/api/plan", async route => {
    requests.push(route.request().postDataJSON());
    const change = { ...arrival, kind: "add", day: 0, stop: 0, notes: null, toDay: null, to: null };
    await route.fulfill({ contentType: "application/x-ndjson", body: [
      { type: "delta", text: "Here’s the change for your approval." },
      { type: "done", change },
    ].map(event => JSON.stringify(event) + "\n").join("") });
  });
  await importTrip(page, JSON.stringify(trip));
  const stored = async () => (await page.request.get("/api/trips/" + tripId(page))).json();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Travelbot").click();
  await attach(page, await ticket());
  const preview = page.getByRole("dialog", { name: "Choose a ticket page" });
  await expect(preview.getByText("Page 1 of 2")).toBeVisible({ timeout: 15_000 });
  const firstPage = await preview.getByRole("img").getAttribute("src");
  await button("Next ticket page").click();
  await expect(preview.getByText("Page 2 of 2")).toBeVisible();
  const selected = await preview.getByRole("img").getAttribute("src");
  expect(selected).toMatch(/^data:image\/jpeg;base64,/);
  expect(selected === firstPage).toBe(false);
  await button("Attach page").click();
  await expect(button("Remove attachment")).toBeVisible();
  expect(requests).toHaveLength(0);
  await button("Send message").click();
  await expect(button("Approve")).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(requests[0].image === selected).toBe(true);
  expect(requests[0].bookingText).toBeUndefined();
  expect(requests[0].message).not.toContain("ABC123");
  const pending = await stored();
  expect(pending.trip).toEqual(trip);
  expect(JSON.stringify(pending)).not.toMatch(/ABC123|data:image|application\/pdf/);
  await andSaved(page, () => button("Approve").click());
  const record = await stored();
  expect(record.trip.days[0].activities[0]).toMatchObject(arrival);
  expect(JSON.stringify(record)).not.toMatch(/ABC123|data:image|application\/pdf/);
  await page.reload();
  await expect(stops(day(page, 1))).toHaveText([/09:00.*Flight arrival at LAX/, /12:00.*Lunch/]);
});

test("a corrupt or cancelled PDF never sends, and a screenshot still works", async ({ page }) => {
  await page.goto("/example");
  const calls: string[] = [];
  await page.route("**/api/plan", route => { calls.push(route.request().method()); return route.abort(); });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Travelbot").click();
  const file = await ticket();
  await attach(page, { ...file, buffer: Buffer.from("not a PDF") });
  const preview = page.getByRole("dialog", { name: "Choose a ticket page" });
  await expect(preview.getByRole("alert")).toContainText("Couldn’t open this PDF", { timeout: 15_000 });
  await expect(button("Attach page")).toBeDisabled();
  await button("Cancel").click();
  await attach(page, file);
  await expect(preview).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(button("Send message")).toBeDisabled();
  await attach(page, { name: "boarding-pass.png", mimeType: "image/png", buffer: await page.screenshot() });
  await expect(button("Send message")).toBeEnabled();
  await button("Remove attachment").click();
  await expect(button("Send message")).toBeDisabled();
  expect(calls).toEqual([]);
});
