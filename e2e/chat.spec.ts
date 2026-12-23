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

type Reply = {
  memory?: import("@itinerary/schema").MemoryState;
  answer: string;
  change: Record<string, unknown> | null;
  rationale?: string;
  references?: { source: "route" | "weather" | "place"; text: string }[];
};
type ChatRequest = {
  days: { stops: { time?: string }[] }[];
  message: string;
  context?: { day: number; stop: number };
  image?: string;
  bookingText?: string;
  threadContext: { memory?: import("@itinerary/schema").MemoryState; turns: { question: string; answer: string; outcome?: string }[] };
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
  const open = page.getByRole("button", { name: "Travelbot", exact: true });
  const dialog = page.getByRole("dialog", { name: "Travelbot", exact: true });
  const composer = dialog.getByRole("textbox", { name: "Ask about your trip" });
  const close = dialog.getByRole("button", { name: "Close Travelbot" });
  const openReview = page.getByRole("button", { name: "Trip checks", exact: true });
  const review = page.getByRole("dialog", { name: "Trip checks", exact: true });
  const closeReview = review.getByRole("button", { name: "Close review" });
  const approve = dialog.getByRole("button", { name: "Approve", exact: true });
  const discard = dialog.getByRole("button", { name: "Discard", exact: true });

  async function send(message?: string) {
    if (message !== undefined) await composer.fill(message);
    await saved(page, "POST", () => dialog.getByRole("button", { name: "Send message" }).click());
  }

  async function runReview() {
    await openReview.click();
    await saved(page, "POST", () => review.getByRole("button", { name: "Run AI review" }).click());
    await expect(review.getByRole("button", { name: "Review again" })).toBeVisible();
    await expect(dialog).toHaveCount(0);
  }

  return { open, close, dialog, composer, send, approve, discard, openReview, review, closeReview, runReview };
}

async function prepareTrip(page: Page, replies: Reply[], suggestions: typeof tip[] = [], itinerary: object = trip) {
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
        ...(reply.references ?? []).map(reference => ({ type: "reference", ...reference })),
        { type: "delta", text: reply.answer.slice(0, 4) },
        { type: "delta", text: reply.answer.slice(4) },
        { type: "done", change: reply.change, rationale: reply.rationale, memory: reply.memory },
      ];
      await route.fulfill({
        contentType: "application/x-ndjson",
        body: events.map(event => JSON.stringify(event)).join("\n") + "\n",
      });
    });
  }

  await observe(page);
  await importTrip(page, JSON.stringify(itinerary));
  const ui = controls(page);
  await expect(ui.open).toBeVisible();
  await expect(ui.openReview).toBeVisible();
  return { ...ui, observe, chats, reviews, writes };
}

async function startChat(page: Page, replies: Reply[], suggestions: typeof tip[] = []) {
  const chat = await prepareTrip(page, replies, suggestions);
  await chat.open.click();
  await expect(chat.composer).toBeVisible();
  expect(chat.reviews).toHaveLength(0);
  return chat;
}

async function storedRecord(page: Page) {
  const response = await page.request.get("/api/trips/" + tripId(page));
  expect(response.ok()).toBe(true);
  return response.json();
}

async function storedTrip(page: Page) {
  return (await storedRecord(page)).trip;
}

test("discarding a review item clears just its flag and stays discarded after reload", async ({ page }) => {
  const second = { ...tip, stop: 2, title: "Allow time for the exhibition" };
  const { review, openReview, closeReview, runReview, reviews, chats, writes } = await prepareTrip(page, [], [tip, second]);
  await runReview();
  const first = review.getByRole("article").filter({ hasText: tip.title });
  await saved(page, "POST", () => first.getByRole("button", { name: /Discard/ }).click());
  await expect(first).toHaveCount(0);
  await expect(review.getByText(second.title)).toBeVisible();
  await page.reload();
  await openReview.click();
  await expect(review.getByText(second.title)).toBeVisible();
  await expect(review.getByText(tip.title)).toHaveCount(0);
  await closeReview.click();
  await expect(day(page, 1).getByRole("button", { name: "Review Garden" })).toHaveCount(0);
  await expect(day(page, 1).getByRole("button", { name: "Review Gallery" })).toBeVisible();
  expect(reviews).toHaveLength(1);
  expect(chats).toHaveLength(0);
  expect(writes).toHaveLength(0);
  expect(await storedTrip(page)).toEqual(trip);
});

test("Travelbot shows progress until the next answer chunk and Stop restores the draft", async ({ page }) => {
  const chat = await startChat(page, []);
  // Send individual stream chunks on demand. Playwright's route.fulfill sends the whole body at once.
  const emit = await page.evaluateHandle(() => {
    const original = window.fetch;
    const stream = new TransformStream();
    const writer = stream.writable.getWriter();
    window.fetch = (input, options) => {
      if (input !== "/api/plan") return original(input, options);
      options?.signal?.addEventListener("abort", () => void writer.close());
      return Promise.resolve(new Response(stream.readable));
    };
    return (event: object) => writer.write(new TextEncoder().encode(JSON.stringify(event) + "\n"));
  });
  const question = "Would this add a detour before lunch?";
  await chat.composer.fill(question);
  await chat.dialog.getByRole("button", { name: "Send message" }).click();
  const status = chat.dialog.getByRole("status");
  await expect(status).toHaveText("Thinking through your trip…");
  await expect(status).toBeInViewport();
  await emit.evaluate(send => send({ type: "progress", stage: "place" }));
  await expect(status).toHaveText("Finding the place on Azure Maps…");
  await emit.evaluate(send => send({ type: "delta", text: "Let me check. " }));
  await emit.evaluate(send => send({ type: "progress", stage: "detour" }));
  await expect(status).toHaveText("Comparing routes with Azure Maps…");
  await expect(status).toBeInViewport();
  await emit.evaluate(send => send({ type: "delta", text: "It’s a detour." }));
  await expect(chat.dialog).toContainText("It’s a detour.");
  await expect(chat.dialog).not.toContainText("Comparing routes");
  await emit.evaluate(send => send({ type: "progress", stage: "proposal" }));
  await expect(status).toHaveText("Preparing a change for approval…");
  await chat.dialog.getByRole("button", { name: "Stop reply" }).click();
  await expect(chat.composer).toHaveValue(question);
  await expect(chat.dialog).not.toContainText(/Thinking through|It’s a detour/);
  expect((await storedRecord(page)).thread?.turns ?? []).toEqual([]);
});

test("first-turn proposal keeps map evidence local while the reason survives reload", async ({ page }) => {
  const rationale = "A later lunch gives you time to walk from the garden.";
  const chat = await startChat(page, [{
    answer: "Unconfirmed option", rationale, change: { ...base, time: "12:30" },
    references: [
      { source: "place", text: "Market Hall on North Street" },
      { source: "route", text: "Garden → Market Hall · 17 min" },
      { source: "weather", text: "Light rain at noon" },
      { source: "route", text: "Market Hall → Gallery · 14 min" },
    ],
  }]);
  await chat.send("Can you check the walk and adjust lunch?");
  await expect(chat.approve).toBeVisible();
  await expect(chat.dialog).toContainText(rationale);
  await expect(chat.dialog).not.toContainText(/Unconfirmed option|Here’s the proposed change/);
  const details = chat.dialog.locator("details").filter({ hasText: "What Travelbot checked (4)" });
  await expect(details.getByText(/North Street/)).toBeHidden();
  await details.locator("summary").click();
  await expect(details.getByText(/North Street/)).toBeInViewport();
  for (const detail of [/North Street/, /17 min/, /Light rain/, /14 min/, /AccuWeather/]) {
    await expect(details.getByText(detail)).toBeVisible();
  }
  const savedTrip = await storedRecord(page);
  expect(savedTrip.trip).toEqual(trip);
  expect(savedTrip.thread.pending.answer).toBe(rationale);
  expect(savedTrip.thread.turns).toHaveLength(0);
  expect(JSON.stringify(savedTrip.thread)).not.toMatch(/North Street|17 min|Light rain|14 min|Unconfirmed option/);
  await page.reload();
  await chat.open.click();
  await expect(chat.dialog).toContainText(rationale);
  await expect(chat.dialog).not.toContainText(/What Travelbot checked|North Street/);
  await saved(page, "PUT", () => chat.approve.click());
  expect((await storedTrip(page)).days[0].activities[1].time).toBe("12:30");
});

test("a new proposal cannot put its evidence under an earlier answer", async ({ page }) => {
  const chat = await startChat(page, [
    { answer: "This walk fits.", change: null, references: [{ source: "route", text: "Walk · 8 min" }] },
    { answer: "", change: { ...base, time: "12:30" }, references: [{ source: "weather", text: "Rain at noon" }] },
  ]);
  await chat.send("Can we walk to lunch?");
  const previous = chat.dialog.getByText("Can we walk to lunch?").locator("..");
  await expect(previous).toContainText("Walk · 8 min");
  await chat.send("Check the weather and move lunch.");
  await expect(chat.approve).toBeVisible();
  await expect(previous).toContainText("Walk · 8 min");
  await expect(previous).not.toContainText("Rain at noon");
  await expect(chat.dialog.getByText("Rain at noon")).toBeVisible();
  expect(JSON.stringify(chat.chats[1])).not.toContain("Walk · 8 min");
  await saved(page, "POST", () => chat.discard.click());
  await expect(chat.dialog).not.toContainText("Rain at noon");
});

test("a busy Travelbot keeps the question local until the traveller retries", async ({ page }) => {
  const question = "Can I fit in a walk before lunch?";
  const chat = await startChat(page, [{ answer: "There’s time after the garden.", change: null }]);
  const message = "The planner is busy. Try again in a minute.";
  await page.route("**/api/plan", route => route.fulfill({
    contentType: "application/x-ndjson",
    body: JSON.stringify({ type: "error", message }) + "\n",
  }), { times: 1 });
  await chat.composer.fill(question);
  await chat.dialog.getByRole("button", { name: "Send message" }).click();
  await expect(chat.dialog.getByRole("alert")).toContainText(message);
  await expect(chat.composer).toHaveValue(question);
  expect((await storedRecord(page)).thread?.turns ?? []).toEqual([]);
  await chat.send();
  await expect(chat.composer).toHaveValue("");
  await expect(chat.dialog.getByRole("alert")).toHaveCount(0);
  expect((await storedRecord(page)).thread.turns).toEqual([expect.objectContaining({ question })]);
});

test("a detour follow-up keeps the shared advice when Maps cannot verify the route", async ({ page }) => {
  const original = { title: "Tokyo", cover: "plain", days: [{ date: "2027-04-08", activities: [
    { name: "Imperial Palace plaza", time: "15:00" },
    { name: "Marunouchi terraces", time: "17:30" },
    { name: "Tokyo Station ramen", time: "19:15" },
  ] }] };
  const question = "Then, when should I do Takeshita Street?";
  const suggestion = "Consider Takeshita Street at 17:30 after the Imperial Palace plaza.";
  const answer = "Harajuku would be a detour before your Tokyo Station dinner. I couldn’t verify the extra travel time.";
  const chat = await prepareTrip(page, [
    { answer: suggestion, change: null }, { answer, change: null },
  ], [], original);
  await chat.open.click();
  await chat.send(question);
  await chat.send("Is it on the way, or is it going to cost me a lot of distance and stuff like that?");
  expect(chat.chats[1].threadContext.turns).toEqual([{ question, answer: suggestion }]);
  await expect(chat.dialog).toContainText(answer);
  await expect(chat.dialog).not.toContainText(/lookup result|No route available|Microsoft Azure Maps/i);
  await expect(chat.approve).toHaveCount(0);

  await page.reload();
  await chat.open.click();
  await expect(chat.dialog).toContainText(answer);
  expect(chat.chats).toHaveLength(2);
  expect(chat.writes).toHaveLength(0);
  expect(await storedTrip(page)).toEqual(original);
});

test("a detour previews both walks through the replacement before approval", async ({ page }) => {
  const change = { ...base, kind: "replace", time: "10:30", name: "Cat Street", address: "Jingumae, Tokyo" };
  const walk = { travel: { mode: "walk", minutes: 12, source: "estimate" } };
  const day = { date: "2027-04-07", activities: [
    { name: "Breakfast", address: "Harajuku", time: "09:30", notes: "Private" },
    { name: "Takeshita Street", time: "10:30", ...walk },
    { name: "Omotesando", time: "11:30", ...walk },
  ] };
  const original = { ...trip, days: [day] };
  const chat = await prepareTrip(page, [{ answer: "Detour", change }], [], original);
  await chat.open.click();
  await chat.send("Suppose Takeshita Street is closed. Propose a nearby replacement.");
  const link = chat.dialog.getByRole("link", { name: "Check route on Google Maps" });
  const url = new URL((await link.getAttribute("href"))!);
  expect(Object.fromEntries(url.searchParams)).toEqual({
    api: "1", origin: "Breakfast, Harajuku", waypoints: "Cat Street, Jingumae, Tokyo",
    destination: "Omotesando", travelmode: "walking",
  });
  await expect(chat.dialog).toContainText("Keeps the 10:30 start time");
  expect(await storedTrip(page)).toEqual(original);
  await saved(page, "POST", () => chat.discard.click());
  expect(await storedTrip(page)).toEqual(original);
});

test("Tongva Park keeps both measured journeys across a shared proposal, approval and reload", async ({ page }) => {
  const inbound = { mode: "drive", minutes: 12, km: 6, source: "route" };
  const outbound = { mode: "walk", minutes: 7, km: .5, source: "route" };
  const change = { ...base, kind: "replace", name: "Tongva Park", address: "Santa Monica, CA",
    pin: { lat: 34.011, lon: -118.493, source: "auto" }, journeys: { inbound, outbound } };
  const original = { title: "Los Angeles", days: [{ date: "2026-12-25", activities: [
    { name: "Will Rogers State Beach", time: "10:00" },
    { name: "Santa Monica Beach", time: "11:30", travel: { mode: "walk", minutes: 49 } },
    { name: "Santa Monica Pier", time: "13:30", travel: { mode: "walk", minutes: 21 } },
    { name: "Palisades Park", time: "15:15", travel: { mode: "walk", minutes: 14 } },
  ] }] };
  const chat = await prepareTrip(page, [{ answer: "Try the park.", change }], [], original);
  await chat.open.click();
  await chat.send("Replace Santa Monica Beach with a park nearby.");
  expect(await storedTrip(page)).toEqual(original);
  await page.reload();
  await chat.open.click();
  await expect(chat.dialog).toContainText("12 min drive");
  await expect(chat.dialog).toContainText("7 min walk");
  await expect(chat.dialog).not.toContainText("Resets");
  await saved(page, "PUT", () => chat.approve.click());
  await page.reload();
  await expect(page.getByRole("button", { name: "Edit travel from Will Rogers State Beach to Tongva Park" })).toHaveText("12 min");
  await expect(page.getByRole("button", { name: "Edit travel from Tongva Park to Santa Monica Pier" })).toHaveText("7 min");
  const stops = (await storedTrip(page)).days[0].activities;
  expect(stops[1]).toMatchObject({ time: "11:30", pin: change.pin, travel: inbound });
  expect(stops[2].travel).toEqual(outbound);
  expect(stops[3]).toEqual(original.days[0].activities[3]);
  expect(chat.writes).toHaveLength(1);
});

test("an earlier Tongva Park replacement previews missing times on reopen without writing", async ({ page }) => {
  const pin = (lat: number, lon: number) => ({ lat, lon, source: "auto" });
  const change = { ...base, kind: "replace", name: "Tongva Park", address: "Santa Monica, CA",
    pin: pin(34.011, -118.493) };
  const original = { title: "Los Angeles", days: [{ date: "2026-12-25", activities: [
    { name: "Will Rogers State Beach", pin: pin(34.036, -118.54) },
    { name: "Santa Monica Beach", pin: pin(34.009, -118.497) },
    { name: "Santa Monica Pier", pin: pin(34.008, -118.497) },
  ] }] };
  const chat = await prepareTrip(page, [{ answer: "Try the park.", change }], [], original);
  await chat.open.click();
  await chat.send("Replace Santa Monica Beach with a park nearby.");
  await saved(page, "PUT", () => chat.approve.click());
  const requests: string[] = [];
  await page.route("**/api/plan", route => {
    const { task, mode, from, to } = route.request().postDataJSON();
    expect(task).toBe("estimate");
    expect(from.pin && to.pin).toBeTruthy();
    requests.push(mode);
    return route.fulfill({ json: { travel: { mode, source: "route", minutes: mode === "drive" ? 12 : 7 } } });
  });
  await page.reload();
  const first = page.getByRole("button", { name: /from Will Rogers State Beach to Tongva Park/ });
  const second = page.getByRole("button", { name: /from Tongva Park to Santa Monica Pier/ });
  await expect(first).toHaveText("12 min");
  await expect(second).toHaveText("7 min");
  expect(chat.writes).toHaveLength(1);
  expect((await storedTrip(page)).days[0].activities[1].travel).toBeUndefined();
  await first.click();
  const dialog = page.getByRole("dialog", { name: "Add travel" });
  await expect(dialog.getByLabel("Minutes")).toHaveValue("12");
  await andSaved(page, () => dialog.getByRole("button", { name: "Save" }).click());
  await expect(second).toHaveText("7 min");
  expect((await storedTrip(page)).days[0].activities[1].travel).toMatchObject({ mode: "drive", minutes: 12, source: "route" });
  expect(requests.sort()).toEqual(["drive", "walk"]);
});

test("another browser can discard and approve shared replacements without repeating the AI review", async ({ page, browser }) => {
  const first = { ...base, kind: "replace", name: "River Cafe", address: "South Bank" };
  const second = { ...first, name: "Orchard Cafe", address: "North Street" };
  const question = "Find an alternative to lunch on the first day.";
  const chat = await prepareTrip(page, [
    { answer: "Here is one nearby cafe.", change: first },
    { answer: "This alternative is closer.", change: second },
  ]);
  await chat.runReview();
  await chat.closeReview.click();
  await chat.open.click();
  await chat.send(question);
  await expect(chat.approve).toBeVisible();
  await expect(chat.dialog).toContainText("River Cafe");
  await expect(chat.dialog.getByRole("link", { name: "Check place on Google Maps" })).toBeVisible();
  expect(await storedTrip(page)).toEqual(trip);

  // A new browser context shares neither local storage nor cookies with the original.
  const peer = await browser.newPage();
  try {
    await chat.observe(peer);
    await peer.goto(page.url());
    const other = controls(peer);
    await other.open.click();
    await expect(other.dialog).toContainText(question);
    await expect(other.dialog).toContainText("River Cafe");
    await saved(peer, "POST", () => other.discard.click());
    await expect(other.approve).toHaveCount(0);
    await expect(other.discard).toHaveCount(0);
    await expect(other.dialog).not.toContainText("River Cafe");
    await expect(chat.approve).toHaveCount(0);
    await expect(chat.dialog).not.toContainText("River Cafe");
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

test("one Travelbot approval moves duplicate hotel stops into a shared three-night stay and one undo restores them", async ({ page, browser }) => {
  const hotel = {
    name: "Abode Bombay",
    address: "Lansdowne House, M. B. Marg, Apollo Bunder, Colaba, Mumbai, Maharashtra 400001, India",
  };
  const pin = { lat: 18.923948, lon: 72.832505, source: "auto" };
  const change = { ...base, kind: "stay", stop: 0, toDay: 3, ...hotel, pin };
  const original = { title: "Mumbai", days: [
    { date: "2026-12-27", activities: [{ name: "Chhatrapati Shivaji Maharaj Vastu Sangrahalaya", time: "14:00" }, hotel] },
    { date: "2026-12-28", activities: [{ name: "Marine Drive", time: "17:00" }, hotel] },
    { date: "2026-12-29", activities: [{ name: "Gateway of India", time: "09:00" }] },
    { date: "2026-12-30", activities: [{ name: "Flight home", time: "12:00" }] },
  ] };
  const chat = await prepareTrip(page, [{ answer: "", change }], [], original);
  await chat.open.click();
  await chat.send("add it for all days");
  await expect(chat.approve).toBeVisible();
  expect(await storedTrip(page)).toEqual(original);

  // A second browser loads the shared proposal, then watches the approval and undo.
  const peer = await browser.newPage();
  try {
    await peer.goto(page.url());
    const other = controls(peer);
    await other.open.click();
    const proposal = other.dialog.getByRole("article");
    await expect(proposal).toContainText(hotel.name);
    await expect(proposal).toContainText("3 nights");
    await expect(proposal).toContainText(/27 Dec.*30 Dec/s);
    await other.close.click();
    const nights = peer.locator("[data-overnight]");
    await expect(nights).toHaveText(Array(3).fill("Add stay"));
    await saved(page, "PUT", () => chat.approve.click());
    await expect(nights).toHaveText(Array(3).fill(hotel.name));
    const overnight = { kind: "stay", ...hotel, pin };
    expect((await storedTrip(page)).days).toEqual(original.days.map((day, i) =>
      i === 3 ? day : { ...day, activities: [day.activities[0]], overnight }));
    expect(chat.writes).toHaveLength(1);

    await saved(page, "PUT", () => chat.dialog.getByRole("button", { name: "Undo", exact: true }).click());
    await expect(nights).toHaveText(Array(3).fill("Add stay"));
    expect(await storedTrip(page)).toEqual(original);
    expect(chat.writes).toHaveLength(2);
    expect(chat.chats).toHaveLength(1);
  } finally {
    await peer.close();
  }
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
  expect(chats[1].threadContext.turns).toContainEqual(expect.objectContaining({ question, outcome: "undone" }));
  expect(chats[1].message).toBe("What time is lunch now?");
  expect(chats[1].days[0].stops[1].time).toBe("12:00");
  expect(JSON.stringify(chats)).not.toMatch(/Private|"(notes|key|title|cover)":/);
  await expect(approve).toHaveCount(0);
  expect(writes).toHaveLength(2);
});

test("a branch replacement survives editing a different day and approves against the latest trip", async ({ page }) => {
  const pin = { lat: 37.7824, lon: -122.4077, source: "auto" };
  const coffee = { name: "Blue Bottle Coffee", address: "Ferry Building, San Francisco", time: "09:30", notes: "Meet outside" };
  const change = { ...base, kind: "replace", stop: 0, name: coffee.name, address: "66 Mint St, San Francisco", pin };
  const chat = await prepareTrip(page, [{ answer: "Try their Mint Street branch.", change }], [], {
    ...trip, days: [{ ...trip.days[0], activities: [coffee] }, trip.days[1]],
  });
  await chat.open.click();
  await chat.send("Switch coffee to the branch on Mint Street.");
  await expect(chat.approve).toBeVisible();
  await expect(chat.dialog).toContainText(change.address);
  await chat.close.click();
  const edit = await editStop(stop(day(page, 2), "Lunch"));
  await edit.getByLabel(/^Time/).fill("13:30");
  await andSaved(page, () => edit.getByRole("button", { name: "Save changes" }).click());
  await chat.open.click();
  await expect(chat.approve).toBeEnabled();
  const pending = await storedRecord(page);
  expect(pending.thread.pending.change).toEqual(change);
  expect(pending.trip.days[0].activities[0]).toEqual(coffee);
  await page.reload();
  await chat.open.click();
  await saved(page, "PUT", () => chat.approve.click());
  const updated = await storedRecord(page);
  expect(updated.trip.days[0].activities[0]).toEqual({ ...coffee, address: change.address, pin });
  expect(updated.trip.days[1].activities[0].time).toBe("13:30");
  expect(updated.thread.pending).toBeNull();
  expect(chat.chats).toHaveLength(1);
});

test("a pending proposal is scoped to its trip and cannot overwrite a newer manual edit", async ({ page }) => {
  const { close, open, composer, dialog, send, approve, reviews, writes } = await startChat(page, [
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
  await expect(composer).toBeVisible();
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
  expect(reviews).toHaveLength(0);
});

test("a stale approval cannot reverse another visitor’s discard", async ({ page, browser }) => {
  // A connected tab would remove the preview as soon as the discard arrives.
  // Delay inbound broadcasts while the approval request still reaches the API.
  let disconnected = false;
  await page.routeWebSocket(/\/live\//, socket => {
    const server = socket.connectToServer();
    server.onMessage(message => { if (!disconnected) socket.send(message); });
  });
  const chat = await startChat(page, [{ answer: "Later lunch", change: { ...base, time: "13:30" } }]);
  await chat.send("Move lunch on day one to 13:30.");
  await expect(chat.approve).toBeVisible();
  const peer = await browser.newPage();
  try {
    await peer.goto(page.url());
    const other = controls(peer);
    await other.open.click();
    disconnected = true;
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

test("a review leaves an existing Travelbot proposal available for approval", async ({ page }) => {
  const chat = await startChat(page, [
    { answer: "Here is a later start.", change: { ...base, time: "12:30" } },
  ], [tip]);
  const question = "Move lunch on the first day to 12:30.";
  await chat.send(question);
  await expect(chat.approve).toBeVisible();
  await chat.close.click();

  await chat.runReview();
  await expect(chat.review.getByText(tip.title)).toBeVisible();
  await expect(chat.review).not.toContainText(question);
  await expect(chat.review.getByRole("textbox")).toHaveCount(0);
  await chat.closeReview.click();

  await page.reload();
  await chat.open.click();
  await expect(chat.dialog).toContainText(question);
  await expect(chat.dialog).not.toContainText(tip.title);
  await expect(chat.approve).toBeVisible();
  expect(await storedTrip(page)).toEqual(trip);
  await saved(page, "PUT", () => chat.approve.click());
  expect((await storedTrip(page)).days[0].activities[1].time).toBe("12:30");
  expect(chat.chats).toHaveLength(1);
  expect(chat.reviews).toHaveLength(1);
});

test("Ask Travelbot carries a review finding into a draft without sending it", async ({ page }) => {
  const answer = "The south entrance is closer to your lunch stop.";
  const chat = await prepareTrip(page, [{ answer, change: null }], [tip]);
  await chat.runReview();
  const finding = chat.review.getByRole("article").filter({ hasText: tip.title });
  await finding.getByRole("button", { name: "Ask Travelbot" }).click();
  await expect(chat.review).toHaveCount(0);
  await expect(chat.composer).toHaveValue(/Check the gate/i);
  await expect(chat.dialog).toContainText("Garden");
  expect(chat.chats).toHaveLength(0);
  await chat.send();
  expect(chat.chats[0].context).toEqual({ day: 0, stop: 0 });
  await expect(chat.dialog).toContainText(answer);
  await chat.close.click();

  await chat.openReview.click();
  await expect(chat.review.getByText(tip.title)).toBeVisible();
  await expect(chat.review).not.toContainText(answer);
  expect(chat.reviews).toHaveLength(1);
});

test("card actions target the selected stop even when another day has the same name", async ({ page }) => {
  const chat = await prepareTrip(page, [{ answer: "Try the cafe beside the market.", change: null }]);
  const more = day(page, 2).getByRole("button", { name: "More options for Lunch", exact: true });
  await more.click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: "Ask Travelbot" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(more).toBeFocused();

  await more.click();
  await menu.getByRole("menuitem", { name: "Find alternatives" }).click();
  await expect(menu).toBeHidden();
  await expect(chat.composer).toHaveValue(/alternative/i);
  await expect(chat.dialog).toContainText("Lunch");
  expect(chat.chats).toHaveLength(0);
  await chat.send();
  expect(chat.chats[0].context).toEqual({ day: 1, stop: 0 });
  expect(chat.reviews).toHaveLength(0);
  expect(await storedTrip(page)).toEqual(trip);
});

for (const kind of ["screenshot", "booking text"] as const) {
  test(`pasting ${kind} proposes a slot and keeps the attachment out of the shared record`, async ({ page }) => {
    const chat = await startChat(page, [
      { answer: "After lunch.", rationale: "Booking ABC-4455", change: { ...base, kind: "add", name: "Boat tour", time: "13:00" } },
      { answer: "The tour starts at one.", change: null },
    ]);
    const booking = "Your booking is confirmed\nBoat tour, 2 April 2027 at 13:00\nConfirmation code: ABC-4455";
    await chat.composer.evaluate(async (element, text) => {
      // Dispatch a paste without using the system clipboard shared by parallel workers.
      const clipboardData = new DataTransfer();
      if (text) clipboardData.setData("text/plain", text);
      else {
        const canvas = document.createElement("canvas");
        canvas.getContext("2d")!.fillText("Boat tour at 13:00 on 2 April 2027", 5, 25);
        const png = await new Promise<Blob>(resolve => canvas.toBlob(image => resolve(image!)));
        clipboardData.items.add(new File([png], "booking.png", { type: "image/png" }));
      }
      // Firefox empties the supplied DataTransfer when constructing a ClipboardEvent.
      const paste = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(paste, "clipboardData", { value: clipboardData });
      element.dispatchEvent(paste);
    }, kind === "booking text" ? booking : "");
    const remove = chat.dialog.getByRole("button", { name: "Remove attachment" });
    await expect(remove).toBeVisible();
    expect(chat.chats).toHaveLength(0);
    await chat.send();
    await expect(chat.approve).toBeVisible();
    await expect(remove).toHaveCount(0);
    const request = chat.chats[0];
    if (kind === "screenshot") expect(request.image).toMatch(/^data:image\/jpeg;base64,\/9j\//);
    else expect(request.bookingText).toBe(booking);
    expect(request.message).not.toContain("ABC-4455");
    const before = await storedRecord(page);
    expect(before.trip).toEqual(trip);
    expect(JSON.stringify(before)).not.toMatch(/ABC-4455|data:image|bookingText|booking\.png/);
    await saved(page, "PUT", () => chat.approve.click());
    await expect(chat.approve).toHaveCount(0);
    const after = await storedRecord(page);
    expect(after.trip.days[0].activities[2]).toMatchObject({ name: "Boat tour", time: "13:00" });
    expect(JSON.stringify(after)).not.toMatch(/ABC-4455|data:image|bookingText|booking\.png/);
    await chat.send("What time is the tour?");
    expect(JSON.stringify(chat.chats[1])).not.toMatch(/ABC-4455|data:image|bookingText|booking\.png/);
    expect(chat.reviews).toHaveLength(0);
  });
}

test("trip memory is shared, survives reload and edits, and can be removed without replaying covered turns", async ({ page, browser }) => {
  const summary = { preferences: ["We like quiet gardens with paved paths and shaded seating."], constraints: [], avoid: [], decisions: [] };
  const chat = await prepareTrip(page, [
    { answer: "A garden fits.", change: null, memory: { summary, covered: 20 } },
    { answer: "A quiet garden.", change: null },
    { answer: "What would you like?", change: null },
    { answer: "Tell me about the new trip.", change: null },
  ]);
  const original = await storedRecord(page);
  const turns = Array.from({ length: 30 }, (_, i) => ({
    question: i ? "Question " + i : summary.preferences[0], answer: "Reply " + i,
  }));
  const seeded = await page.request.post("/api/trips/" + original.id + "/review", { data: {
    expected: original.updatedAt, thread: { turns, reviewed: false, dismissed: [], pending: null, suggestions: [] },
  } });
  expect(seeded.ok()).toBe(true);
  await page.reload();
  await chat.open.click();
  await chat.send("Any ideas?");
  await chat.close.click();
  expect((await storedRecord(page)).thread.memory).toEqual({ summary, covered: 20 });
  const edit = await editStop(stop(day(page, 1), "Lunch"));
  await edit.getByLabel(/^Time/).fill("13:30");
  await andSaved(page, () => edit.getByRole("button", { name: "Save changes" }).click());
  const peer = await browser.newPage();
  try {
    await chat.observe(peer);
    await peer.goto(page.url());
    const other = controls(peer);
    await other.open.click();
    await other.send("What do we like?");
    expect(chat.chats[1].threadContext.memory).toEqual({ summary, covered: 0 });
    expect(chat.chats[1].threadContext.turns[0].question).toBe("Question 20");
    await other.close.click();
  } finally {
    await peer.close();
  }
  await page.reload();
  await chat.open.click();
  await chat.dialog.getByText("Trip memory", { exact: true }).click();
  const forget = chat.dialog.getByRole("button", { name: "Forget " + summary.preferences[0] });
  await expect(forget).toBeVisible();
  expect(await forget.evaluate(button => {
    const text = document.createRange();
    text.selectNodeContents(button);
    return text.getClientRects().length;
  })).toBe(1);
  await saved(page, "POST", () => forget.click());
  await chat.send("What do we like now?");
  expect(chat.chats[2].threadContext.memory?.summary.preferences).toEqual([]);
  expect(JSON.stringify(chat.chats[2])).not.toContain(summary.preferences[0]);
  expect((await storedRecord(page)).thread.memory.covered).toBe(20);
  await chat.close.click();
  await importTrip(page, JSON.stringify(trip));
  expect((await storedRecord(page)).thread?.memory).toBeUndefined();
  await chat.open.click();
  await chat.send("What do we like on this trip?");
  expect(chat.chats[3].threadContext).toEqual({ turns: [] });
});
