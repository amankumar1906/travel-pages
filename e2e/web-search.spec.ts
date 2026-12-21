import { expect, test, type Page } from "@playwright/test";
import { importTrip, tripId } from "./helpers";

const trip = {
  title: "Los Angeles",
  days: [{ date: "2027-04-03", activities: [{ name: "Getty Center", time: "11:00" }] }],
};
const question = "Check the Getty Center’s current Saturday opening time.";
const source = { title: "Plan your visit", url: "https://www.getty.edu/visit/center/plan/hours.html" };
const answer = "The museum opens at 10:00 on Saturdays.";
const done = { type: "done", change: null };

async function openChat(page: Page) {
  await page.getByRole("button", { name: "Travelbot", exact: true }).click();
  const chat = page.getByRole("dialog", { name: "Travelbot", exact: true });
  const input = chat.getByRole("textbox", { name: "Ask about your trip" });
  const send = async (message: string) => {
    await input.fill(message);
    await chat.getByRole("button", { name: "Send message" }).click();
  };
  return { chat, input, send };
}

test("a live search shows progress, saves clickable sources and keeps them out of follow-up prompts", async ({ page }) => {
  await importTrip(page, JSON.stringify(trip));
  const { chat, send } = await openChat(page);

  // Pause just the planner stream. The trip and conversation use real Fastify writes.
  const finish = await page.evaluateHandle(() => {
    const original = window.fetch;
    const stream = new TransformStream();
    const writer = stream.writable.getWriter();
    const write = (event: object) => writer.write(new TextEncoder().encode(JSON.stringify(event) + "\n"));
    window.fetch = (path, options) => {
      if (path !== "/api/plan") return original(path, options);
      void write({ type: "progress", stage: "web" });
      return Promise.resolve(new Response(stream.readable));
    };
    return async (events: object[]) => {
      for (const event of events) await write(event);
      await writer.close();
    };
  });
  await send(question);
  await expect(chat.getByRole("status")).toHaveText("Searching the web…");
  await expect(chat.getByRole("status")).toBeInViewport();

  const path = "/api/trips/" + tripId(page) + "/review";
  const saved = page.waitForResponse(r => r.request().method() === "POST" && new URL(r.url()).pathname === path);
  await finish.evaluate((flush, events) => flush(events), [
    { type: "sources", sources: [source] }, { type: "delta", text: answer }, done,
  ]);
  expect((await saved).ok()).toBe(true);
  const links = chat.getByRole("list", { name: "Web sources" });
  const link = links.getByRole("link", { name: /Plan your visit/ });
  await expect(chat).toContainText(answer);
  await expect(link).toContainText("www.getty.edu");
  await expect(link).toHaveAttribute("href", source.url);
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", /\bnoopener\b/);
  await expect(link).toHaveAttribute("rel", /\bnoreferrer\b/);

  await page.reload();
  const next = await openChat(page);
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute("href", source.url);
  await page.route("**/api/plan", route => route.fulfill({
    contentType: "application/x-ndjson",
    body: [{ type: "delta", text: "Your visit starts at 11:00." }, done].map(e => JSON.stringify(e)).join("\n"),
  }));
  const request = page.waitForRequest("**/api/plan");
  await next.send("What time is this stop in the itinerary?");
  const followUp = await request;
  expect(followUp.headers()["x-travelbot-agent"]).toBe("1");
  expect(followUp.headers()["x-travelbot-web"]).toBe("1");
  expect(followUp.postDataJSON().threadContext.turns).toEqual([{ question, answer }]);
  expect(followUp.postData()).not.toContain(source.url);
  await expect(chat).toContainText("Your visit starts at 11:00.");
  await expect(links).toHaveCount(1);
});

test("an invalid source cannot become a link or a saved answer", async ({ page }) => {
  await importTrip(page, JSON.stringify(trip));
  const { chat, input, send } = await openChat(page);
  await page.route("**/api/plan", route => route.fulfill({
    contentType: "application/x-ndjson",
    body: [
      { type: "delta", text: answer },
      { type: "sources", sources: [{ title: source.title, url: "https://www.getty.edu@invalid.example/hours" }] },
      done,
    ].map(e => JSON.stringify(e)).join("\n"),
  }));
  await send(question);
  await expect(chat.getByRole("alert")).toContainText("The reply was interrupted");
  await expect(chat.getByRole("link")).toHaveCount(0);
  await expect(input).toHaveValue(question);
  const stored = await page.request.get("/api/trips/" + tripId(page));
  expect((await stored.json()).thread?.turns ?? []).toEqual([]);
});
