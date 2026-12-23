import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { andSaved, day, editStop, openLanding, stop, titleField, toggle, tripId } from "./helpers";

const request = "Plan four relaxed days in Lisbon for two vegetarian travellers.";
const followUp = "Which dates should I use?";
const dates = "From 8 through 11 May 2029.";
const ready = "A gentle start in Alfama, followed by three days exploring nearby neighbourhoods.";
const plan = {
  title: "A spring break in Lisbon", start: "2029-05-08", end: "2029-05-11", cover: "coast",
  preferences: "Two vegetarian travellers in Lisbon. Prioritize unhurried mornings.",
  headings: ["Alfama", "Baixa", "Belém", "Estrela"],
};

const days = [
  {
    type: "day", index: 0, reason: "The first two stops are both in Alfama.",
    activities: [
      { name: "Portas do Sol", time: "10:00", address: "Alfama, Lisbon", notes: "Enjoy the view.",
        pin: { lat: 38.712, lon: -9.13, source: "auto" } },
      { name: "Fado Museum", time: "11:30", address: "Largo do Chafariz, Lisbon",
        travel: { mode: "walk", minutes: 12, km: 0.7, source: "estimate" } },
    ],
  },
  {
    type: "day", index: 1, reason: "Leave the afternoon free for exploring.",
    activities: [{ name: "Commerce Square", time: "11:00", address: "Baixa, Lisbon" }],
  },
  {
    type: "day", index: 2, reason: "Avoid doubling back across the city.",
    activities: [{ name: "Jerónimos Monastery", time: "10:30", address: "Belém, Lisbon" }],
  },
  {
    type: "day", index: 3, reason: "A short park visit leaves time for departure.",
    activities: [{ name: "Estrela Garden", time: "10:00", address: "Estrela, Lisbon" }],
  },
];

const done = { type: "done" };
const interrupted = { type: "error", message: "The connection was interrupted." };
const names = days.map(day => day.activities.map(stop => stop.name));

function stream(route: Route, ...events: object[]) {
  return route.fulfill({
    contentType: "application/x-ndjson",
    body: events.map(event => JSON.stringify(event) + "\n").join(""),
  });
}

async function stored(page: Page) {
  const response = await page.request.get("/api/trips/" + tripId(page));
  expect(response.ok()).toBe(true);
  return response.json();
}

type DraftRequest = { from: number; previous: string[][]; plan: typeof plan };
type BriefRequest = { message: string; turns: { question: string; answer: string }[] };
type ChatRequest = { message: string; history: { role: string; text: string }[] };

// Only the model endpoint is intercepted. Creation, each checkpoint, reload and
// the follow-up conversation all use the real Fastify server and database.
async function start(page: Page, respond: (route: Route, from: number) => Promise<void>, {
  clarify = false, brief = plan, beforeBuild, prompt = request, intro = ready,
}: { clarify?: boolean; brief?: typeof plan; beforeBuild?: (dialog: Locator) => Promise<void>; prompt?: string; intro?: string } = {}) {
  const briefs: BriefRequest[] = [];
  const drafts: DraftRequest[] = [];
  const chats: ChatRequest[] = [];
  const creates: string[] = [];
  page.on("request", req => {
    if (req.method() === "POST" && new URL(req.url()).pathname === "/api/trips/draft") creates.push(req.url());
  });
  await page.route("**/api/plan", route => {
    const body = route.request().postDataJSON();
    if (body.task === "brief") {
      briefs.push(body);
      return route.fulfill({ json: clarify && briefs.length === 1
        ? { answer: followUp, plan: null }
        : { answer: intro, plan: brief } });
    }
    if (body.task === "draft") {
      drafts.push(body);
      return respond(route, body.from);
    }
    expect(body.task).toBe("chat");
    chats.push(body);
    return stream(route, { type: "done", change: {
      kind: "update", day: 0, stop: 0, time: "10:30", toDay: null, to: null,
      name: null, address: null, notes: null,
    } });
  });

  await openLanding(page);
  await page.getByRole("button", { name: "Create itinerary", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Create itinerary" });
  await dialog.getByRole("button", { name: /^Plan with Travelbot\b/ }).click();
  const input = dialog.getByRole("textbox", { name: "Describe your trip" });
  const build = dialog.getByRole("button", { name: "Build itinerary" });
  const send = async (text: string) => {
    await input.fill(text);
    await dialog.getByRole("button", { name: "Send message" }).click();
  };
  if (clarify) {
    await send(prompt);
    await expect(dialog.getByText(followUp, { exact: true })).toBeVisible();
    await expect(build).toBeHidden();
    await send(dates);
  } else {
    await send(prompt + " " + dates);
  }
  await expect(build).toBeEnabled();
  await expect(dialog).toContainText(brief.title);
  await beforeBuild?.(dialog);
  expect(creates).toHaveLength(0);
  expect(drafts).toHaveLength(0);
  await build.click();
  await page.waitForURL(/\/i\/[0-9a-f-]{36}$/);
  return { briefs, drafts, chats, creates };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

/** Hold the final response to inspect or pause the actual intermediate board. */
function staged() {
  const last = deferred(), hold = deferred();
  const respond = async (route: Route, from: number) => {
    if (from === 3) {
      last.resolve();
      await hold.promise;
    }
    await stream(route, ...days.slice(from, from + 3), done);
  };
  return { respond, lastRequested: last.promise, release: hold.resolve };
}

test("confirms a multi-turn brief, saves days in order and continues in Travelbot", async ({ page }) => {
  const { respond, lastRequested, release } = staged();
  const { briefs, drafts, chats, creates } = await start(page, respond, { clarify: true });
  try {
    expect(briefs).toHaveLength(2);
    expect(briefs[1]).toMatchObject({ message: dates, turns: [{ question: request, answer: followUp }] });
    await lastRequested;
    expect(drafts).toHaveLength(2);
    expect(drafts[0]).toMatchObject({ plan, from: 0, previous: [] });
    expect(drafts[1]).toMatchObject({ plan, from: 3, previous: names.slice(0, 3) });
    await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
    await expect(page.getByText("Jerónimos Monastery", { exact: true })).toBeVisible();
    await expect(page.getByText("Estrela Garden", { exact: true })).toHaveCount(0);
    const saved = await stored(page);
    expect(saved.thread.planning.nextDay).toBe(3);
    expect(saved.trip.days[0].activities).toEqual(days[0].activities);
    expect(saved.trip.days[3].activities).toEqual([]);
  } finally {
    release();
  }

  const open = page.getByRole("button", { name: "Travelbot", exact: true });
  await expect(open).toBeEnabled();
  await expect(stop(day(page, 4), "Estrela Garden")).toBeVisible();
  expect(creates).toHaveLength(1);
  const saved = await stored(page);
  expect(saved.trip).toMatchObject({ title: plan.title, cover: plan.cover });
  expect(saved.thread.planning).toBeUndefined();
  expect(saved.thread.preferences).toBe(plan.preferences);
  expect(saved.thread.turns).toEqual(expect.arrayContaining([
    expect.objectContaining({ question: request, answer: followUp }),
    expect.objectContaining({ question: dates, answer: ready }),
  ]));
  expect(JSON.stringify(saved.thread.turns)).toContain(days[3].reason);
  expect(JSON.stringify(saved.thread.turns)).toContain("4 stops need a map pin");
  expect(saved.trip.days[0].activities).toEqual(days[0].activities);

  await page.reload();
  await expect(titleField(page)).toHaveValue(plan.title);
  await open.click();
  const bot = page.getByRole("dialog", { name: "Travelbot" });
  await expect(bot).toContainText(request);
  await expect(bot.getByText("Day-by-day checks")).toHaveCount(0);
  await bot.getByRole("textbox", { name: "Ask about your trip" }).fill("Start the first morning at 10:30 instead.");
  await bot.getByRole("button", { name: "Send message" }).click();
  const approve = bot.getByRole("button", { name: "Approve", exact: true });
  await expect(approve).toBeVisible();
  expect(chats).toHaveLength(1);
  expect(chats[0].history.some(line => line.text.includes(plan.preferences))).toBe(true);
  expect((await stored(page)).trip).toEqual(saved.trip);
  await approve.click();
  await expect(bot.getByRole("button", { name: "Undo", exact: true })).toBeVisible();
  await bot.getByRole("button", { name: "Close Travelbot" }).click();
  await expect(toggle(stop(day(page, 1), "Portas do Sol"))).toContainText("10:30");
  expect(drafts).toHaveLength(2);
});

test("an unpinned Ferry Building stays editable while Travelbot finishes the remaining days", async ({ page }) => {
  const brief = {
    ...plan, title: "San Francisco by the bay", preferences: "One highlight each day in San Francisco.",
    headings: ["Embarcadero", "Presidio", "Golden Gate Park", "Mission District"],
  };
  const ferry = { name: "Ferry Building", time: "10:00", address: "1 Ferry Building, San Francisco, CA 94111" };
  const stops = [
    ferry,
    { name: "Presidio Tunnel Tops", time: "10:30", address: "210 Lincoln Blvd, San Francisco, CA",
      pin: { lat: 37.8023, lon: -122.4559, source: "auto" } },
    { name: "de Young Museum", time: "11:00", address: "50 Hagiwara Tea Garden Dr, San Francisco, CA",
      pin: { lat: 37.7715, lon: -122.4687, source: "auto" } },
    { name: "Mission Dolores Park", time: "14:00", address: "Dolores St & 19th St, San Francisco, CA",
      pin: { lat: 37.7596, lon: -122.4269, source: "auto" } },
  ];
  const events = stops.map((activity, index) => ({
    type: "day", index, activities: [activity], reason: "Explore " + brief.headings[index] + " at your own pace.",
    checks: { adjusted: 0, conflicts: 0, savedMinutes: 0 },
  }));
  const { drafts } = await start(page, (route, from) => {
    expect(route.request().headers()["x-draft-partial-pins"]).toBe("1");
    return stream(route, ...events.slice(from, from + 3), done);
  }, {
    brief, prompt: "Plan four days in San Francisco starting at the Ferry Building.",
    intro: "Start on the waterfront and explore a different neighborhood each day.",
  });
  await expect(stop(day(page, 4), "Mission Dolores Park")).toBeVisible();
  await expect(page.getByRole("button", { name: "Resume planning" })).toHaveCount(0);
  expect(drafts.map(batch => batch.from)).toEqual([0, 3]);
  expect(drafts[1].previous[0]).toEqual([ferry.name]);
  const saved = await stored(page);
  expect(saved.trip.days.map((item: { activities: object[] }) => item.activities)).toEqual(stops.map(stop => [stop]));
  expect(saved.thread.planning).toBeUndefined();
  expect(saved.thread.turns.at(-1).answer).toContain("3 of 4 places mapped");
  expect(saved.thread.turns.at(-1).answer).toContain("1 stop needs a map pin");
  await page.reload();
  await expect(stop(day(page, 1), ferry.name)).toBeVisible();
  await page.getByRole("button", { name: "Trip checks", exact: true }).click();
  const review = page.getByRole("dialog", { name: "Trip checks" });
  await review.locator("summary").filter({ hasText: "Check locations" }).click();
  await expect(review.getByRole("checkbox", { name: "Find pin for Day 1 Ferry Building" })).toBeChecked();
  await expect(review.getByRole("button", { name: "Find and add pins (1)" })).toBeEnabled();
});

test("verified drafts keep commitments and measured routes through a restart and reveal day checks on demand", async ({ page }) => {
  const commitments = [{ date: plan.start, name: "Fado Museum", time: "11:30", visitMinutes: 60 }];
  const brief = { ...plan, commitments };
  const checks = { adjusted: 1, conflicts: 0, savedMinutes: 25 };
  const museum = {
    ...days[0].activities[1], pin: { lat: 38.711, lon: -9.127, source: "auto" },
    travel: { mode: "walk", minutes: 9, km: 0.6, source: "route" },
  };
  const first = { ...days[0], checks, activities: [days[0].activities[0], museum] };
  const rest = days.slice(1).map((day, i) => ({ ...day, checks: { adjusted: 0, conflicts: 0, savedMinutes: 0 },
    activities: day.activities.map(s => ({ ...s, pin: { lat: 38.71, lon: -9.14 - i / 100, source: "auto" } })),
  }));
  const stages = [
    ["checking", "Checking places and routes"], ["repairing", "Adjusting stops"], ["rechecking", "Checking changes"],
  ];
  const progress = stages.map(([stage]) => ({ type: "progress", index: 0, stage }));
  const overlapping = [
    { type: "progress", index: 1, stage: "checking" },
    { type: "progress", index: 2, stage: "checking" },
    { type: "progress", index: 2, stage: "ready" },
  ];
  const { drafts, creates } = await start(page, (route, from) => {
    expect(route.request().headers()["x-verify-draft"]).toBe("1");
    expect(route.request().headers()["x-draft-progress"]).toBe("parallel");
    // An absent pin is allowed. An invalid coordinate is still rejected.
    const invalid = { ...days[1], checks, activities: [
      { ...days[1].activities[0], pin: { lat: 120, lon: -9.14, source: "auto" } },
    ] };
    return from === 0 ? stream(route, ...progress, ...overlapping, first, invalid, done) : stream(route, ...rest, done);
  }, {
    brief,
    beforeBuild: async dialog => {
      await dialog.getByText("Plans to keep (1)").click();
      await expect(dialog.getByText("11:30 · Fado Museum (60 min)")).toBeInViewport({ ratio: 0.95 });
      // Playwright fulfills all lines together. Hold each progress line until
      // its label has rendered, then let the regular draft reader continue.
      await page.evaluate(() => {
        const original = window.fetch;
        window.fetch = async (input, options) => {
          const response = await original(input, options);
          if (input !== "/api/plan") return response;
          const lines = (await response.text()).trim().split("\n");
          return new Response(new ReadableStream({
            async start(controller) {
              for (const line of lines) {
                controller.enqueue(new TextEncoder().encode(line + "\n"));
                if (JSON.parse(line).type === "progress") {
                  await new Promise<void>(resolve => window.addEventListener("continue-check", () => resolve(), { once: true }));
                }
              }
              controller.close();
            },
          }));
        };
      });
    },
  });
  for (const [, label] of stages) {
    await expect(page.getByText(label + " · Day 1", { exact: true })).toBeVisible();
    await page.evaluate(() => { window.dispatchEvent(new Event("continue-check")); });
  }
  await expect(page.getByText("Planning days 1–3 of 4")).toBeVisible();
  await expect(day(page, 1)).toContainText("Checking changes");
  await expect(day(page, 2)).toContainText("Checking places and routes");
  await page.evaluate(() => { window.dispatchEvent(new Event("continue-check")); });
  await expect(day(page, 3)).toContainText("Checking places and routes");
  await page.evaluate(() => { window.dispatchEvent(new Event("continue-check")); });
  await expect(day(page, 3)).toContainText("Ready to save");
  await expect(day(page, 4)).not.toContainText(/Checking|Ready/);
  expect((await stored(page)).thread.planning.nextDay).toBe(0);
  await page.evaluate(() => { window.dispatchEvent(new Event("continue-check")); });
  const resume = page.getByRole("button", { name: "Resume planning" });
  await expect(resume).toBeEnabled();
  await expect(page.getByText(/Planning stopped before the next day was ready/)).toBeVisible();
  const paused = await stored(page);
  expect(paused.trip.days[1].activities).toEqual([]);
  expect(paused.thread.planning).toMatchObject({ nextDay: 1, commitments, checks });
  expect(paused.trip.days[0].activities[1]).toEqual(museum);
  await page.reload();
  await resume.click();
  const open = page.getByRole("button", { name: "Travelbot", exact: true });
  await expect(open).toBeEnabled();
  expect(drafts).toMatchObject([{ from: 0, plan: brief }, { from: 1, plan: brief, previous: [names[0]] }]);
  expect(creates).toHaveLength(1);
  const saved = await stored(page);
  expect(saved.thread.planning).toBeUndefined();
  expect(saved.trip.days[0]).toEqual(paused.trip.days[0]);
  expect(saved.thread.turns.at(-1)).toMatchObject({ question: "Build this itinerary.", answer: expect.stringContaining("25 min saved") });

  await page.reload();
  await expect(toggle(stop(day(page, 1), "Fado Museum"))).toContainText("11:30");
  await open.click();
  const bot = page.getByRole("dialog", { name: "Travelbot" });
  const summary = bot.locator("p").filter({ hasText: /^Trip checked/ });
  await expect(summary).toBeVisible();
  await expect(summary).toContainText("5 of 5 places mapped · 1 of 1 routes measured · 1 day adjusted · 25 min saved");
  const details = bot.locator("details").filter({ hasText: "Day-by-day checks" });
  await expect(details.getByText(days[0].reason)).toBeHidden();
  await details.locator("summary").click();
  await expect(details.getByText(days[0].reason)).toBeInViewport();
  await expect(details.getByText(days[3].reason)).toBeVisible();
  expect(drafts).toHaveLength(2);
});

test("a second tab watches a draft fill in without starting another model request", async ({ page }) => {
  const { respond, release } = staged();
  const first = deferred(), hold = deferred();
  const { drafts } = await start(page, async (route, from) => {
    if (from === 0) {
      first.resolve();
      await hold.promise;
    }
    await respond(route, from);
  });
  const viewer = await page.context().newPage();
  const requests: string[] = [];
  await viewer.route("**/api/plan", route => {
    requests.push(route.request().postDataJSON().task);
    return route.abort();
  });
  try {
    await first.promise;
    expect(drafts).toHaveLength(1);
    await viewer.goto(page.url());
    const planning = viewer.getByText(/Travelbot is planning/i);
    await expect(planning).toBeVisible();
    await expect(viewer.getByRole("button", { name: "Resume planning" })).toHaveCount(0);
    await expect(viewer.getByRole("button", { name: "Keep this itinerary" })).toHaveCount(0);
    expect(requests).toEqual([]);
    hold.resolve();
    await expect(viewer.getByText("Jerónimos Monastery", { exact: true })).toBeVisible();
    await expect(planning).toBeVisible();
    await expect(viewer.getByText("Estrela Garden", { exact: true })).toHaveCount(0);
    release();
    await expect(titleField(viewer)).toHaveValue(plan.title);
    await expect(toggle(stop(day(viewer, 4), "Estrela Garden"))).toBeVisible();
    await expect(planning).toHaveCount(0);
    expect(tripId(viewer)).toBe(tripId(page));
    expect(drafts.map(d => d.from)).toEqual([0, 3]);
    expect(requests).toEqual([]);
  } finally {
    hold.resolve();
    release();
    await viewer.close();
  }
});

test("an interrupted stream resumes after reload without repeating the saved day", async ({ page }) => {
  const { drafts, creates } = await start(page, (route, from) =>
    from === 0 ? stream(route, days[0], interrupted) : stream(route, ...days.slice(from), done));
  const resume = page.getByRole("button", { name: "Resume planning" });
  await expect(resume).toBeEnabled();
  const first = await stored(page);
  expect(first.thread.planning.nextDay).toBe(1);
  expect(first.trip.days[0].activities).toEqual(days[0].activities);
  await page.reload();
  await expect(resume).toBeEnabled();
  expect(drafts).toHaveLength(1);
  await resume.click();
  await expect(stop(day(page, 4), "Estrela Garden")).toBeVisible();
  expect(drafts).toHaveLength(2);
  expect(drafts[1]).toMatchObject({ plan, from: 1, previous: [names[0]] });
  const complete = await stored(page);
  expect(complete.id).toBe(first.id);
  expect(complete.thread.planning).toBeUndefined();
  expect(complete.trip.days[0]).toEqual(first.trip.days[0]);
  expect(complete.trip.days[3].activities).toEqual(days[3].activities);
  expect(creates).toHaveLength(1);
});

test("pause and keep allow manual edits without a late response filling the last day", async ({ page }) => {
  const { respond, lastRequested, release } = staged();
  const { drafts } = await start(page, respond);
  try {
    await lastRequested;
    expect(drafts).toHaveLength(2);
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    await page.getByRole("button", { name: "Keep this itinerary" }).click();
  } finally {
    release();
  }
  const row = stop(day(page, 1), "Portas do Sol");
  const editor = await editStop(row);
  await editor.getByLabel(/^Time/).fill("10:15");
  await andSaved(page, () => editor.getByRole("button", { name: "Save changes" }).click());
  await page.reload();
  await expect(toggle(row)).toContainText("10:15");
  await expect(page.getByRole("button", { name: "Resume planning" })).toHaveCount(0);
  const saved = await stored(page);
  expect(saved.thread.planning).toBeUndefined();
  expect(saved.trip.days[2].activities).toEqual(days[2].activities);
  expect(saved.trip.days[3].activities).toEqual([]);
  expect(drafts).toHaveLength(2);
});

test("a free day and an unknown journey survive checkpoints and a second batch", async ({ page }) => {
  const checks = { adjusted: 0, conflicts: 0, savedMinutes: 0 };
  const free = { type: "day", index: 1, activities: [], freeDay: true, reason: "Leave this day open.", checks };
  const first = { ...days[0], checks, activities: days[0].activities.map(a => ({ ...a, travel: undefined })) };
  const events = [first, free, { ...days[2], checks }, { ...days[3], checks }];
  const { drafts } = await start(page, (route, from) => stream(route, ...events.slice(from, from + 3), done), {
    prompt: "Four days in Lisbon. Keep Day 2 completely free.",
  });
  await expect(page.getByRole("button", { name: "Travelbot", exact: true })).toBeEnabled();
  expect(drafts.map(batch => batch.from)).toEqual([0, 3]);
  expect(drafts[1].previous).toEqual([names[0], [], names[2]]);
  await page.reload();
  await expect(stop(day(page, 1), "Fado Museum")).toBeVisible();
  await expect(stop(day(page, 4), "Estrela Garden")).toBeVisible();
  const saved = await stored(page);
  expect(saved.trip.days[1].activities).toEqual([]);
  expect(saved.trip.days[0].activities[1]).not.toHaveProperty("travel");
  expect(saved.thread.turns.at(-1).answer).toContain("missing travel times");
  expect(saved.thread.planning).toBeUndefined();
});
