import { expect, test as base, type Locator, type Page } from "@playwright/test";
import { andSaved, day, editStop, importTrip, saveStatus, stop, titleField, toggle, tripId } from "./helpers";

const itinerary = JSON.stringify({
  title: "Lisbon together",
  days: [
    { date: "2029-05-08", activities: [
      { name: "Coffee", time: "09:00", address: "Alfama" },
      { name: "Lunch", time: "12:30", address: "Baixa" },
    ] },
    { date: "2029-05-09", activities: [{ name: "Museum", time: "10:00", address: "Belém" }] },
  ],
});

const group = (page: Page) => page.getByRole("button", { name: "Trip chat", exact: true });
const coffee = (page: Page) => stop(day(page, 1), "Coffee");
const museum = (page: Page) => stop(day(page, 2), "Museum");
const submit = (dialog: Locator) => dialog.getByRole("button", { name: "Save changes" }).click();

async function openChat(page: Page) {
  await group(page).click();
  const chat = page.getByRole("dialog", { name: "Trip chat", exact: true });
  await expect(chat).toBeVisible();
  return chat;
}

async function rename(chat: Locator, name: string) {
  await chat.getByRole("button", { name: "Edit name" }).click();
  const input = chat.getByRole("textbox", { name: "Your name" });
  await input.fill(name);
  await input.press("Enter");
  await expect(input).toBeHidden();
}

async function stored(page: Page) {
  const response = await page.request.get("/api/trips/" + tripId(page));
  expect(response.ok()).toBe(true);
  return response.json();
}

// Observe actual browser traffic, excluding the test runner's database checks.
function apiCalls(...pages: Page[]) {
  const calls: string[] = [];
  for (const page of pages) page.on("request", req => {
    const path = new URL(req.url()).pathname;
    if (path.startsWith("/api/")) calls.push(req.method() + " " + path);
  });
  return calls;
}

// Separate browser contexts share only the itinerary link. The real sockets,
// HTTP services and database are used on both sides.
const test = base.extend<{ peer: Page }>({
  peer: async ({ page, browser }, use) => {
    await importTrip(page, itinerary);
    const peer = await browser.newPage({ viewport: page.viewportSize() });
    try {
      await peer.goto(page.url());
      await expect(group(peer)).toHaveAttribute("data-peer-count", "2");
      await expect(group(page)).toHaveAttribute("data-peer-count", "2");
      await use(peer);
    } finally {
      await peer.close();
    }
  },
});

test("the saved trip header shows sharing, review and live presence in order", async ({ page, peer }) => {
  const header = page.getByRole("banner");
  const copy = header.getByRole("button", { name: "Copy link", exact: true });
  const review = header.getByRole("button", { name: "Trip checks", exact: true });
  const chat = header.getByRole("button", { name: "Trip chat", exact: true });
  for (const button of [copy, review, chat]) await expect(button).toBeInViewport({ ratio: 1 });
  const [first, second, third] = await Promise.all([copy, review, chat].map(button =>
    button.evaluate(el => el.getBoundingClientRect().toJSON())));
  expect(first.right).toBeLessThanOrEqual(second.left);
  expect(second.right).toBeLessThanOrEqual(third.left);
  expect(Math.max(first.top, second.top, third.top)).toBeLessThan(Math.min(first.bottom, second.bottom, third.bottom));

  const saved = header.getByRole("status").filter({ hasText: "Saved" });
  await expect(saved).toHaveText("Saved");
  await expect(saved).toHaveCSS("clip-path", "inset(50%)");
  await expect(chat).toContainText("2 online", { useInnerText: true });
  const dot = chat.locator('[data-online="true"]');
  await expect(dot).toBeVisible();
  const [red, green, blue] = await dot.evaluate(el => getComputedStyle(el).backgroundColor.match(/\d+/g)!.map(Number));
  expect(green).toBeGreaterThan(Math.max(red, blue));
  await peer.close();
  await expect(chat).toContainText("1 online", { useInnerText: true });
});

test("a title arrives while typing, before the writer has committed it", async ({ page, peer }) => {
  const title = "Lisbon with friends";
  // Hold the write so a reload or a refetch could only return the old title.
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/trips/" + tripId(page), async route => {
    if (route.request().method() === "PUT") await gate;
    await route.continue();
  });
  await andSaved(page, async () => {
    try {
      await titleField(page).fill(title);
      await expect(titleField(peer)).toHaveValue(title);
      expect((await stored(peer)).trip.title).toBe("Lisbon together");
    } finally {
      release();
    }
  });
  expect((await stored(peer)).trip.title).toBe(title);
  await peer.reload();
  await expect(titleField(peer)).toHaveValue(title);
});

test("a named visitor highlights a card, saves a change and moves it to another day", async ({
  page, peer, isMobile,
}) => {
  const requests = apiCalls(page, peer);
  const chat = await openChat(page);
  await rename(chat, "Mira");
  await chat.getByRole("button", { name: "Close trip chat" }).click();
  if (!isMobile) {
    await toggle(coffee(page)).hover();
    await expect(peer.locator("[data-peer-cursor]")).toContainText("Mira");
  }
  const edit = await editStop(coffee(page));
  const marker = peer.locator('[data-peer-editing="stop-0-0"]');
  await expect(marker).toContainText("Mira");
  expect(requests).toEqual([]);
  await edit.getByLabel(/^Time/).fill("09:30");
  await andSaved(page, () => submit(edit));
  await expect(marker).toHaveCount(0);
  await expect(toggle(coffee(peer))).toContainText("09:30");

  await page.getByRole("button", { name: "Drag Coffee", exact: true }).press("Space");
  await page.keyboard.press("ArrowRight");
  await andSaved(page, () => page.keyboard.press("Enter"));
  await expect(coffee(peer)).toHaveCount(0);
  await expect(toggle(stop(day(peer, 2), "Coffee"))).toContainText("09:30");
});

test("switching tabs clears the pointer but keeps an open stop marked until the editor closes", async ({ page, peer }) => {
  const marker = peer.locator('[data-peer-editing="stop-0-0"]');
  const cursor = peer.locator("[data-peer-cursor]");
  const edit = await editStop(coffee(page));
  await edit.getByLabel(/^Time/).fill("09:30");
  await expect(marker).toBeVisible();

  // Give the viewer a separate pointer. Its removal confirms that the
  // visibility update reached the viewer before we check the badge.
  await page.locator('[data-live="stop-0-1"]').dispatchEvent("pointermove", { pointerType: "mouse" });
  await expect(cursor).toHaveCount(1);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(cursor).toHaveCount(0);
  await expect(marker).toBeVisible();
  await expect(toggle(coffee(peer))).toContainText("09:00");

  await page.evaluate(() => {
    Reflect.deleteProperty(document, "hidden");
    Reflect.deleteProperty(document, "visibilityState");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(edit.getByLabel(/^Time/)).toHaveValue("09:30");
  await edit.getByRole("button", { name: "Cancel" }).click();
  await expect(marker).toHaveCount(0);
  await expect(toggle(coffee(peer))).toContainText("09:00");
});

test("reconnecting fetches the edit missed while the socket was down", async ({ page, peer }) => {
  // Only interrupt the peer's socket. The browser stays online, so any HTTP
  // polling or speculative refetch before reconnection would still be visible.
  let disconnect: (() => Promise<unknown>) | undefined;
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  await peer.routeWebSocket(/\/live\//, async socket => {
    if (disconnect) await wait;
    const server = socket.connectToServer();
    disconnect = () => Promise.all([socket.close(), server.close()]);
  });
  await peer.reload();
  await expect(group(peer)).toHaveAttribute("data-peer-count", "2");
  const requests = apiCalls(peer);
  try {
    await disconnect!();
    await expect(group(peer)).toHaveAttribute("data-peer-count", "0");
    await expect(group(page)).toHaveAttribute("data-peer-count", "1");
    const edit = await editStop(coffee(page));
    await edit.getByLabel(/^Time/).fill("08:15");
    await andSaved(page, () => submit(edit));
    await expect(toggle(coffee(peer))).toContainText("09:00");
    expect(requests).toEqual([]);
  } finally {
    release();
  }
  await expect(group(peer)).toHaveAttribute("data-peer-count", "2");
  await expect(toggle(coffee(peer))).toContainText("08:15");
  expect(requests).toEqual(["GET /api/trips/" + tripId(page)]);
});

test("different cards can be edited concurrently without losing either draft", async ({ page, peer }) => {
  const [first, second] = await Promise.all([editStop(coffee(page)), editStop(museum(peer))]);
  await first.getByLabel(/^Time/).fill("09:20");
  await second.getByLabel(/^Address/).fill("West entrance");
  await andSaved(page, () => submit(first));
  await expect(second.getByLabel(/^Address/)).toHaveValue("West entrance");
  await andSaved(peer, () => submit(second));
  for (const tab of [page, peer]) {
    await expect(toggle(coffee(tab))).toContainText("09:20");
    await expect(toggle(museum(tab))).toContainText("West entrance");
  }
  const { trip } = await stored(page);
  expect(trip.days[0].activities[0].time).toBe("09:20");
  expect(trip.days[1].activities[0].address).toBe("West entrance");
});

for (const choice of ["Use latest", "Save mine"]) {
  test("conflicting edits wait for an explicit choice of " + choice, async ({ page, peer }) => {
    // Both visitors begin writing against 09:00 before the first one saves.
    const [first, second] = await Promise.all([editStop(coffee(page)), editStop(coffee(peer))]);
    await first.getByLabel(/^Time/).fill("09:15");
    await second.getByLabel(/^Time/).fill("09:45");
    await andSaved(page, () => submit(first));
    await expect(second.getByLabel(/^Time/)).toHaveValue("09:45");
    await submit(second);
    const alert = peer.getByRole("alert").filter({ hasText: "Conflicting edits" });
    await expect(alert).toBeVisible();
    expect((await stored(peer)).trip.days[0].activities[0].time).toBe("09:15");
    await peer.getByRole("button", { name: choice, exact: true }).click();
    await expect(alert).toHaveCount(0);
    await expect(saveStatus(peer)).toHaveText("Saved");
    const time = choice === "Use latest" ? "09:15" : "09:45";
    await expect(toggle(coffee(peer))).toContainText(time);
    await expect(toggle(coffee(page))).toContainText(time);
    expect((await stored(page)).trip.days[0].activities[0].time).toBe(time);
  });
}

test("group messages persist per trip and stay separate from Travelbot", async ({ page, peer }) => {
  const before = await stored(page);
  const requests = apiCalls(page, peer);
  const chat = await openChat(page);
  const other = await openChat(peer);
  // Acknowledged text may briefly appear in both the composer and the log.
  // Only a committed message in the log counts as delivery.
  const messages = chat.getByRole("log");
  const otherMessages = other.getByRole("log");
  await expect(chat).toContainText("2 here");
  await rename(chat, "Mira");
  await expect(other).toContainText("Mira");
  await rename(other, "Rui");
  await expect(chat).toContainText("Rui");
  const message = "I can meet everyone in Alfama at 9.";
  const input = chat.getByRole("textbox", { name: "Message your group" });
  await input.fill(message);
  await input.press("Enter");
  await expect(otherMessages.getByText(message, { exact: true })).toBeVisible();
  await expect(messages.getByText(message, { exact: true })).toBeVisible();
  await other.getByRole("textbox", { name: "Message your group" }).fill("See you there!");
  await other.getByRole("button", { name: "Send to trip" }).click();
  await expect(messages.getByText("See you there!", { exact: true })).toBeVisible();
  expect(requests).toEqual([]);
  await peer.reload();
  await openChat(peer);
  await expect(other.getByRole("button", { name: "Edit name" })).toContainText("Rui");
  await expect(chat.getByRole("button", { name: "Edit name" })).toContainText("Mira");
  await expect(otherMessages.getByText(message, { exact: true })).toBeVisible();
  await expect(otherMessages.getByText("See you there!", { exact: true })).toBeVisible();
  const after = await stored(page);
  expect(after.trip).toEqual(before.trip);
  expect(after.thread).toEqual(before.thread);

  await chat.getByRole("button", { name: "Close trip chat" }).click();
  await importTrip(peer, itinerary);
  expect(tripId(peer)).not.toBe(before.id);
  await expect(group(peer)).toHaveAttribute("data-peer-count", "1");
  await expect(group(page)).toHaveAttribute("data-peer-count", "1");
  await openChat(peer);
  await expect(otherMessages.getByText(message, { exact: true })).toHaveCount(0);
  await other.getByRole("textbox", { name: "Message your group" }).fill("Other trip only");
  await other.getByRole("button", { name: "Send to trip" }).click();
  await expect(otherMessages.getByText("Other trip only", { exact: true })).toBeVisible();
  await expect(other.getByRole("textbox", { name: "Message your group" })).toHaveValue("");
  await openChat(page);
  await expect(messages.getByText(message, { exact: true })).toBeVisible();
  await expect(messages.getByText("Other trip only", { exact: true })).toHaveCount(0);
});

test("a fresh socket retries a failed catch-up even if the revision did not change again", async ({ page, peer }) => {
  let disconnect!: () => Promise<unknown>;
  await peer.routeWebSocket(/\/live\//, socket => {
    const server = socket.connectToServer();
    disconnect = () => Promise.all([socket.close(), server.close()]);
  });
  await peer.reload();
  await expect(group(peer)).toHaveAttribute("data-peer-count", "2");
  const requests = apiCalls(peer);
  await peer.route("**/api/trips/" + tripId(peer), route => route.abort("connectionreset"), { times: 1 });
  const edit = await editStop(coffee(page));
  await edit.getByLabel(/^Time/).fill("08:25");
  await andSaved(page, () => submit(edit));
  const failure = peer.getByText(/Couldn’t load changes from your group/);
  await expect(failure).toBeVisible();
  await disconnect();
  await expect(group(peer)).toHaveAttribute("data-peer-count", "0");
  await expect(group(peer)).toHaveAttribute("data-peer-count", "2");
  await expect(toggle(coffee(peer))).toContainText("08:25");
  await expect(failure).toBeHidden();
  expect(requests).toEqual(Array(2).fill("GET /api/trips/" + tripId(page)));
});

test("saving my conflicting time retires a Travelbot proposal made on the other version", async ({ page, peer }) => {
  const [first, second] = await Promise.all([editStop(coffee(page)), editStop(coffee(peer))]);
  await first.getByLabel(/^Time/).fill("09:15");
  await second.getByLabel(/^Time/).fill("09:45");
  await andSaved(page, () => submit(first));
  const { id, updatedAt } = await stored(page);
  const pending = {
    question: "Move coffee earlier?", answer: "Try 8am.",
    change: { kind: "update", day: 0, stop: 0, time: "08:00", toDay: null, to: null,
      name: null, address: null, notes: null },
  };
  const response = await page.request.post("/api/trips/" + id + "/review", { data: {
    expected: updatedAt, thread: { turns: [], reviewed: false, dismissed: [], suggestions: [], pending },
  } });
  expect(response.ok()).toBe(true);
  await submit(second);
  await andSaved(peer, () => peer.getByRole("button", { name: "Save mine", exact: true }).click());
  const saved = await stored(peer);
  expect(saved.trip.days[0].activities[0].time).toBe("09:45");
  expect(saved.thread.pending).toBeNull();
  const fetched = peer.waitForResponse(r => r.request().method() === "GET" && r.url().endsWith(id));
  await peer.getByRole("button", { name: "Travelbot", exact: true }).click();
  await fetched;
  const chat = peer.getByRole("dialog", { name: "Travelbot" });
  await expect(chat.getByRole("textbox")).toBeEnabled();
  await expect(chat.getByRole("button", { name: "Approve" })).toHaveCount(0);
});

test("navigating back to a cached itinerary discards editors who left", async ({ page, peer }) => {
  const url = page.url();
  await page.getByRole("link", { name: "Travel Pages", exact: true }).click();
  await expect(group(peer)).toHaveAttribute("data-peer-count", "1");
  await peer.close();
  await page.goBack();
  await page.waitForURL(url);
  await expect(group(page)).toHaveAttribute("data-peer-count", "1");
});

test("unsent card question survives a collaborator changing the title", async ({ page, peer }) => {
  await day(peer, 1).getByRole("button", { name: "More options for Coffee", exact: true }).click();
  await peer.getByRole("menuitem", { name: "Ask Travelbot" }).click();
  const input = peer.getByRole("textbox", { name: "Ask about your trip" });
  await input.fill("Do they have food for a vegetarian group?");
  await andSaved(page, async () => {
    await titleField(page).fill("Lisbon this spring");
    await titleField(page).blur();
  });
  await expect(peer).toHaveTitle(/Lisbon this spring/);
  await expect(input).toHaveValue("Do they have food for a vegetarian group?");
  await expect(peer.getByRole("dialog", { name: "Travelbot" })).toContainText("Day 1 · Coffee");
});

async function holdTravelbotReply(peer: Page) {
  const question = "How long do I have after coffee?";
  const answer = "Lunch starts three and a half hours after coffee.";
  const release = await peer.evaluateHandle(text => {
    const original = window.fetch;
    let finish!: () => boolean;
    window.fetch = (input, options) => {
      if (input !== "/api/plan") return original(input, options);
      return new Promise<Response>(resolve => {
        finish = () => {
          const events = [{ type: "delta", text }, { type: "done", change: null }];
          resolve(new Response(events.map(event => JSON.stringify(event)).join("\n")));
          return !!options?.signal?.aborted;
        };
      });
    };
    return () => finish();
  }, answer);
  await peer.getByRole("button", { name: "Travelbot", exact: true }).click();
  const chat = peer.getByRole("dialog", { name: "Travelbot" });
  const input = chat.getByRole("textbox", { name: "Ask about your trip" });
  await input.fill(question);
  await chat.getByRole("button", { name: "Send message" }).click();
  await expect(chat.getByRole("button", { name: "Stop reply" })).toBeVisible();
  return { chat, input, question, answer, finish: () => release.evaluate(send => send()) };
}

test("a collaborator can rename the trip while Travelbot answers without losing either update", async ({ page, peer }) => {
  const { chat, question, answer, finish } = await holdTravelbotReply(peer);
  await andSaved(page, async () => {
    await titleField(page).fill("Lisbon in May");
    await titleField(page).blur();
  });
  await expect(peer).toHaveTitle(/Lisbon in May/);
  expect(await finish()).toBe(false);
  await expect(chat.getByRole("button", { name: "Send message" })).toBeVisible();
  const latest = await stored(peer);
  expect(latest.trip.title).toBe("Lisbon in May");
  expect(latest.thread.turns).toEqual([{ question, answer }]);
});

test("a collaborator changing a stop interrupts a stale reply and keeps the question", async ({ page, peer }) => {
  const { chat, input, question, finish } = await holdTravelbotReply(peer);
  const form = await editStop(coffee(page));
  await form.getByLabel(/^Time/).fill("09:45");
  await andSaved(page, () => submit(form));
  await expect(chat.getByRole("alert")).toContainText("Send your question again");
  expect(await finish()).toBe(true);
  await expect(input).toHaveValue(question);
  expect((await stored(peer)).thread?.turns ?? []).toEqual([]);
});

test("an incoming Travelbot exchange interrupts a stale reply even when the days are identical", async ({ page, peer }) => {
  const { chat, input, question, finish } = await holdTravelbotReply(peer);
  const { id, updatedAt } = await stored(page);
  const turns = [{ question: "What happens next?", answer: "Lunch in Baixa." }];
  const saved = await page.request.post("/api/trips/" + id + "/review", { data: {
    expected: updatedAt, thread: { turns, reviewed: false, dismissed: [], suggestions: [], pending: null },
  } });
  expect(saved.ok()).toBe(true);
  await expect(chat.getByRole("alert")).toContainText("Send your question again");
  expect(await finish()).toBe(true);
  await expect(input).toHaveValue(question);
  expect((await stored(peer)).thread.turns).toEqual(turns);
});

test("an editing marker never points at the wrong card when an earlier stop moves", async ({ page, peer }) => {
  await editStop(stop(day(peer, 1), "Lunch"));
  await expect(page.locator('[data-peer-editing="stop-0-1"]')).toBeVisible();
  const handle = page.getByRole("button", { name: "Drag Coffee", exact: true });
  await handle.press("Space");
  await page.keyboard.press("ArrowDown");
  await andSaved(page, () => page.keyboard.press("Enter"));
  await expect(day(page, 1).getByRole("listitem").nth(1)).toContainText("Coffee");
  await expect(page.locator('[data-peer-editing="stop-0-1"]')).toBeHidden();
});
