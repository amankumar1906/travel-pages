import { expect, test, type Page } from "@playwright/test";
import { andSaved, day, editStop, importTrip, stop, toggle, tripId } from "./helpers";

const garden = { name: "Garden", time: "09:00", notes: "Private garden code 4331" };
const lunch = { name: "Lunch", address: "Market Hall", time: "12:00", notes: "Private table number 12" };
const gallery = { name: "Gallery", time: "15:00" };
const trip = {
  title: "Private weekend", cover: "plain",
  days: [
    { date: "2027-04-02", activities: [
      garden,
      { ...lunch, travel: { mode: "walk", minutes: 10 } },
      { ...gallery, travel: { mode: "drive", minutes: 20 } },
    ] },
    // A second card with the same name must survive changes to the first one.
    { date: "2027-04-03", activities: [{ ...lunch, time: "13:00" }] },
  ],
};

const base = {
  kind: "update", day: 0, stop: 1, toDay: null, to: null,
  name: null, address: null, time: null, notes: null,
};

const tip = {
  kind: "tip", day: 0, stop: 0, to: 0, title: "Check the gate",
  reason: "The garden has two entrances.", name: "", address: "",
};

type Reply = { answer: string; change: Record<string, unknown> | null };
type ChatRequest = {
  days: { stops: { time?: string }[] }[];
  message: string;
  history: { role: string; text: string }[];
};

/** Wait for the shared thread to be committed before loading it from a different browser. */
async function saved(page: Page, method: "POST" | "PUT", action: () => Promise<void>) {
  const path = "/api/trips/" + tripId(page) + "/review";
  const response = page.waitForResponse(r =>
    r.request().method() === method && new URL(r.url()).pathname === path);
  await action();
  expect((await response).ok()).toBe(true);
}

function controls(page: Page) {
  const open = page.getByRole("button", { name: /^(Review trip|Trip chat|Review change)$/ });
  const dialog = page.getByRole("dialog", { name: /^Trip (review|chat)$/ });
  const run = dialog.getByRole("button", { name: "Run AI review" });
  const composer = dialog.getByRole("textbox", { name: "Ask about your trip" });
  const close = dialog.getByRole("button", { name: "Close review" });
  const approve = dialog.getByRole("button", { name: "Approve", exact: true });
  const discard = dialog.getByRole("button", { name: "Discard", exact: true });

  async function send(message: string) {
    await composer.fill(message);
    await saved(page, "POST", () => dialog.getByRole("button", { name: "Send message" }).click());
  }
  return { open, close, dialog, run, composer, send, approve, discard };
}

async function startChat(page: Page, replies: Reply[], suggestions: typeof tip[] = []) {
  const chats: ChatRequest[] = [];
  const reviews: unknown[] = [];
  const writes: string[] = [];
  async function observe(tab: Page) {
    tab.on("request", request => {
      if (request.method() === "PUT" && request.url().includes("/api/trips/")) writes.push(request.url());
    });
    // Mock Azure only. Reads and writes to the trip and thread go through the real stack.
    await tab.route("**/api/plan", async route => {
      const body = route.request().postDataJSON();
      if (body.task === "review") {
        reviews.push(body);
        return route.fulfill({ json: { suggestions, weather: [] } });
      }
      expect(body.task).toBe("chat");
      const reply = replies[chats.length];
      chats.push(body);
      const events = [
        { type: "delta", text: reply.answer.slice(0, 4) },
        { type: "delta", text: reply.answer.slice(4) },
        { type: "done", change: reply.change },
      ];
      await route.fulfill({
        contentType: "application/x-ndjson",
        body: events.map(event => JSON.stringify(event)).join("\n") + "\n",
      });
    });
  }

  await observe(page);
  await importTrip(page, JSON.stringify(trip));
  const ui = controls(page);
  await expect(ui.open).toHaveAccessibleName("Review trip");
  const board = await day(page, 1).boundingBox();
  const review = await ui.open.boundingBox();
  expect(review!.y).toBeGreaterThanOrEqual(board!.y + board!.height);
  await ui.open.click();
  await saved(page, "POST", () => ui.run.click());
  await expect(ui.composer).toBeVisible();
  await expect(ui.dialog).toHaveAccessibleName("Trip chat");
  return { ...ui, observe, chats, reviews, writes };
}

async function storedTrip(page: Page) {
  const response = await page.request.get("/api/trips/" + tripId(page));
  expect(response.ok()).toBe(true);
  return (await response.json()).trip;
}

test("discarding a review item clears just its flag and stays discarded after reload", async ({ page }) => {
  const second = { ...tip, stop: 2, title: "Allow time for the exhibition" };
  const { dialog, open, close, reviews, chats, writes } = await startChat(page, [], [tip, second]);
  const first = dialog.getByRole("article").filter({ hasText: tip.title });
  await saved(page, "POST", () => first.getByRole("button", { name: /Discard/ }).click());
  await expect(first).toHaveCount(0);
  await expect(dialog.getByText(second.title)).toBeVisible();
  await page.reload();
  await open.click();
  await expect(dialog.getByText(second.title)).toBeVisible();
  await expect(dialog.getByText(tip.title)).toHaveCount(0);
  await close.click();
  await expect(day(page, 1).getByRole("button", { name: "Review Garden" })).toHaveCount(0);
  await expect(day(page, 1).getByRole("button", { name: "Review Gallery" })).toBeVisible();
  expect(reviews).toHaveLength(1);
  expect(chats).toHaveLength(0);
  expect(writes).toHaveLength(0);
  expect(await storedTrip(page)).toEqual(trip);
});

test("another browser can discard and approve shared replacements without repeating the AI review", async ({ page, browser }) => {
  const first = { ...base, kind: "replace", name: "River Cafe", address: "South Bank" };
  const second = { ...first, name: "Orchard Cafe", address: "North Street" };
  const question = "Find an alternative to lunch on the first day.";
  const chat = await startChat(page, [
    { answer: "Here is one nearby cafe.", change: first },
    { answer: "This alternative is closer.", change: second },
  ]);
  await chat.send(question);
  await expect(chat.approve).toBeVisible();
  await expect(chat.dialog).toContainText("River Cafe");
  expect(await storedTrip(page)).toEqual(trip);

  // A new browser context shares neither local storage nor cookies with the original.
  const peer = await browser.newPage();
  try {
    await chat.observe(peer);
    await peer.goto(page.url());
    const other = controls(peer);
    await expect(other.open).toHaveAccessibleName("Review change");
    await other.open.click();
    await expect(other.dialog).toContainText(question);
    await expect(other.dialog).toContainText("River Cafe");
    await saved(peer, "POST", () => other.discard.click());
    await expect(other.approve).toHaveCount(0);
    await expect(other.discard).toHaveCount(0);
    await expect(other.dialog).not.toContainText("River Cafe");
    await page.reload();
    await expect(toggle(stop(day(page, 1), "Lunch"))).toContainText("Market Hall");
    await chat.open.click();
    await expect(chat.composer).toBeVisible();
    await expect(chat.approve).toHaveCount(0);
    await expect(chat.dialog).not.toContainText("River Cafe");
    expect(await storedTrip(page)).toEqual(trip);

    await chat.send("Find another option nearby.");
    await expect(chat.dialog).toContainText("Orchard Cafe");
    await peer.reload();
    await other.open.click();
    await expect(other.dialog).toContainText("Orchard Cafe");
    expect(chat.writes).toHaveLength(0);
    await saved(peer, "PUT", () => other.approve.click());
    await expect(other.approve).toHaveCount(0);
  } finally {
    await peer.close();
  }

  await page.reload();
  await expect(toggle(stop(day(page, 1), "Orchard Cafe"))).toContainText("North Street");
  await expect(toggle(stop(day(page, 2), "Lunch"))).toContainText("13:00");
  // Both travel connections have changed, but times and private notes are still intact.
  expect(await storedTrip(page)).toEqual({
    ...trip,
    days: [
      { ...trip.days[0], activities: [garden, { ...lunch, name: second.name, address: second.address }, gallery] },
      trip.days[1],
    ],
  });
  await chat.open.click();
  await expect(chat.dialog).toContainText("Find another option nearby.");
  await expect(chat.approve).toHaveCount(0);
  expect(chat.writes).toHaveLength(1);
  expect(chat.chats).toHaveLength(2);
  expect(JSON.stringify(chat.chats)).not.toMatch(/Private|"(notes|key|title|cover)":/);
  expect(chat.reviews).toHaveLength(1);
});

test("a time edit can be undone from the drawer, and the next answer sees the restored schedule", async ({ page }) => {
  const question = "Move lunch on the first day to 12:45.";
  const answer = "Lunch is back at noon.";
  const { open, close, send, dialog, approve, chats, writes } = await startChat(page, [
    { answer: "Only the start time will change.", change: { ...base, time: "12:45" } },
    { answer, change: null },
  ]);
  await send(question);
  await expect(approve).toBeVisible();
  expect(writes).toHaveLength(0);
  await saved(page, "PUT", () => approve.click());
  await expect(dialog).toBeVisible();
  const updated = structuredClone(trip);
  updated.days[0].activities[1].time = "12:45";
  expect(await storedTrip(page)).toEqual(updated);
  await saved(page, "PUT", () => dialog.getByRole("button", { name: "Undo", exact: true }).click());
  expect(await storedTrip(page)).toEqual(trip);
  await close.click();
  await open.click();
  await expect(dialog).toContainText(question);
  await send("What time is lunch now?");
  await expect(dialog).toContainText(answer);
  expect(chats[1].history).toContainEqual({ role: "user", text: question });
  expect(chats[1].message).toBe("What time is lunch now?");
  expect(chats[1].days[0].stops[1].time).toBe("12:00");
  expect(JSON.stringify(chats)).not.toMatch(/Private|"(notes|key|title|cover)":/);
  await expect(approve).toHaveCount(0);
  expect(writes).toHaveLength(2);
});

test("a pending proposal is scoped to its trip and cannot overwrite a newer manual edit", async ({ page }) => {
  const { close, open, run, dialog, send, approve, reviews, writes } = await startChat(page, [
    { answer: "Here is a later time.", change: { ...base, time: "12:30" } },
  ]);
  const original = page.url();
  const question = "Make lunch half an hour later.";
  await send(question);
  await expect(approve).toBeVisible();
  await close.click();
  await importTrip(page, JSON.stringify(trip));
  expect(page.url()).not.toBe(original);
  await open.click();
  await expect(run).toBeVisible();
  await expect(dialog).not.toContainText(question);
  await expect(approve).toHaveCount(0);
  await page.goto(original);
  const edit = await editStop(stop(day(page, 1), "Lunch"));
  await edit.getByLabel(/^Time/).fill("13:30");
  await andSaved(page, () => edit.getByRole("button", { name: "Save changes" }).click());
  await open.click();
  await expect(dialog).toBeVisible();
  await expect(approve).toHaveCount(0);
  expect((await storedTrip(page)).days[0].activities[1].time).toBe("13:30");
  expect(writes).toHaveLength(1);
  expect(reviews).toHaveLength(1);
});

test("a stale approval cannot reverse another visitor’s discard", async ({ page, browser }) => {
  const chat = await startChat(page, [{ answer: "Later lunch", change: { ...base, time: "13:30" } }]);
  await chat.send("Move lunch on day one to 13:30.");
  await expect(chat.approve).toBeVisible();
  const peer = await browser.newPage();
  try {
    await peer.goto(page.url());
    const other = controls(peer);
    await expect(other.open).toHaveAccessibleName("Review change");
    await other.open.click();
    await saved(peer, "POST", () => other.discard.click());
    await chat.approve.click();
    await expect(chat.dialog.getByText(/Someone changed this trip/)).toBeVisible();
    await chat.dialog.getByRole("button", { name: "Load latest trip" }).click();
    await expect(chat.approve).toHaveCount(0);
    expect(await storedTrip(page)).toEqual(trip);
  } finally {
    await peer.close();
  }
});
