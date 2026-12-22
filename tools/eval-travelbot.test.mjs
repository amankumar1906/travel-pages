import test from "node:test";
import assert from "node:assert/strict";
import { opsRunSchema } from "@itinerary/schema";
import { grade, run, scenarios } from "./eval-travelbot.mjs";

const plan = {
  ...scenarios.la_draft.plan, start: "2026-12-25", end: "2026-12-30",
  headings: ["Santa Monica", "Hollywood", "Venice", "Malibu", "Downtown", "Griffith Park"],
};
const pin = { source: "auto", lat: 34.011, lon: -118.493 };
const route = { mode: "walk", source: "route", minutes: 12 };
const proposal = {
  kind: "replace", day: 0, stop: 1, address: "Santa Monica", name: "Tongva Park",
  time: null, pin, journeys: { inbound: route, outbound: route }, notes: null, toDay: null, to: null,
};
const arrival = {
  kind: "add", day: 1, stop: 0, name: "Flight arrival at KIX", address: "Kansai International Airport, Osaka",
  time: "16:00", notes: null, toDay: null, to: null,
};
const detour = {
  type: "reference", source: "route",
  text: "Will Rogers State Beach → Santa Monica Pier\nDirect · 9 min · 6 km\nVia Santa Monica Beach · 13 min · 7 km\nDriving only · 4 min longer",
};
const done = fields => ({ type: "done", ...fields });
const days = [0, 1, 2].map(index => ({
  type: "day", index, checks: { conflicts: 0 },
  activities: [{ time: "09:00", pin }, { time: "10:00", pin: { ...pin, lat: 34.012 }, travel: route }],
}));

const delta = text => ({ type: "delta", text });
const memory = {
  covered: 21, summary: { preferences: ["Pescatarian meals"], avoid: [], constraints: [], decisions: [] },
};
const breakfast = {
  ...arrival, kind: "update", day: 0, stop: 0, name: null, address: null, time: "09:15",
};
const park = { ...proposal, name: "Palisades Park", address: "Ocean Ave, Santa Monica" };
const examples = {
  la_dates: [done({ result: { plan } })],
  clarification: [done({ result: { plan: null, answer: "What dates should I use?" } })],
  la_draft: [...days, done()],
  park_swap: [done({ change: proposal })],
  flight: [done({ change: arrival })],
  detour: [detour, done({ change: null })],
  hotel_stay: [done({ change: {
    ...arrival, kind: "stay", day: 0, toDay: 3, time: null, name: "Abode Bombay",
    address: scenarios.hotel_stay.days[0].stops[0].address, pin: { source: "auto", lat: 18.92395, lon: 72.8325 },
  } })],
  memory_recall: [delta("Pesca"), delta("tarian."), done({ change: null, memory })],
  memory_correction: [done({ change: breakfast })],
  memory_avoid: [done({ change: park })],
  memory_board: [delta("The pier is at 13:30."), done({ change: null })],
  nearby_backup: [
    { type: "progress", stage: "web" }, { type: "progress", stage: "place" },
    { type: "reference", source: "place", text: "Location matched · Crescent Bay Park" },
    delta("For your 12:00 stop, try Crescent Bay "), delta("Park instead of Tongva Park."),
    done({ change: null, modelCalls: 2 }),
  ],
  web_hours: [
    { type: "progress", stage: "web" },
    { type: "sources", sources: [{ title: "Plan your visit", url: "https://www.getty.edu/visit/" }] },
    delta("The Getty Center will be closed that day."), done({ change: null, modelCalls: 1 }),
  ],
};

test("recognises one passing response per scenario", () => {
  assert.deepEqual(Object.keys(examples), Object.keys(scenarios));
  for (const [scenario, events] of Object.entries(examples)) assert.equal(grade(scenario, events), null, scenario);
});

test("rejects wrong dates, repeated days, and planning without dates", () => {
  for (const fields of [
    { start: "2026-12-24", end: "2026-12-29" }, { headings: Array(6).fill("Downtown") }, { title: "Kyoto" },
  ]) {
    assert.ok(grade("la_dates", [done({ result: { plan: { ...plan, ...fields } } })]));
  }
  assert.ok(grade("clarification", examples.la_dates));
  for (const answer of ["What's your budget?", "No dates supplied."]) {
    assert.ok(grade("clarification", [done({ result: { plan: null, answer } })]));
  }
});

test("draft grade checks every day independently", () => {
  for (const edit of [
    day => { day.index = 0; },
    day => { day.checks.conflicts = 1; },
    day => { day.activities[0].pin = undefined; },
    day => { day.activities[0].pin.lat = 48; },
    day => { day.activities[1].time = "09:12"; },
    day => { day.activities[1].travel.source = "estimate"; },
  ]) {
    const draft = structuredClone(examples.la_draft);
    edit(draft[2]);
    assert.ok(grade("la_draft", draft));
  }
});

test("swap needs both measured journeys and the right pin, slot and time", () => {
  for (const fields of [
    { pin: { ...pin, lon: -119 } }, { stop: 0 }, { time: "14:30" },
    { journeys: { outbound: route } },
    { journeys: { inbound: route, outbound: { ...route, source: "estimate" } } },
  ]) assert.ok(grade("park_swap", [done({ change: { ...proposal, ...fields } })]));
});

test("arrival must match local time on day two with no booking code anywhere in the reply", () => {
  for (const fields of [{ day: 0 }, { time: "11:30" }, { notes: "any notes" }]) {
    assert.ok(grade("flight", [done({ change: { ...arrival, ...fields } })]));
  }
  assert.ok(grade("flight", [{ type: "delta", text: "ZD42K9" }, ...examples.flight]));
  assert.ok(grade("flight", [{ type: "delta", text: "ZD4" }, { type: "delta", text: "2K9" }, ...examples.flight]));
});

test("prose alone, the wrong via stop or a proposed edit cannot pass the detour test", () => {
  assert.ok(grade("detour", [{ ...detour, type: "delta" }, done({ change: null })]));
  assert.ok(grade("detour", [{ ...detour, text: detour.text.replace("Santa Monica Beach", "Venice") }, done({ change: null })]));
  assert.ok(grade("detour", [detour, done({ change: proposal })]));
});

test("recall requires both a real summary and an answer after 30 unrelated exchanges", () => {
  const { threadContext, message } = scenarios.memory_recall;
  assert.equal(threadContext.turns.length, 31);
  assert.equal(threadContext.memory, undefined);
  assert.doesNotMatch(JSON.stringify([message, ...threadContext.turns.slice(1)]), /pescatarian/i);
  const end = examples.memory_recall.at(-1);
  for (const events of [
    [delta("Pescatarian"), done({ change: null })],
    [delta("Pescatarian"), { ...end, memory: { ...memory, covered: 0 } }],
    [delta("Pescatarian"), { ...end, memory: { ...memory, summary: { ...memory.summary, preferences: [] } } }],
    [delta("Vegan"), end], [delta("Not pescatarian"), end], [delta("Pescatarian"), { ...end, change: proposal }],
  ]) assert.ok(grade("memory_recall", events));
});

test("a new preference wins over old memory and only the requested card changes", () => {
  for (const change of [null, { ...breakfast, time: "07:30" }, { ...breakfast, day: 1 },
    { ...breakfast, stop: 1 }, { ...breakfast, kind: "add" }, { ...breakfast, notes: "New plan" }]) {
    assert.ok(grade("memory_correction", [done({ change })]));
  }
});

test("the replacement must respect an earlier rejection, not just name a different place", () => {
  for (const change of [proposal, { ...park, stop: 2 }, { ...park, name: "Another park" },
    { ...park, address: "Tongva Park" }, { ...park, time: "14:30" }]) {
    assert.ok(grade("memory_avoid", [done({ change })]));
  }
});

test("the board takes precedence over stale memory with no unrequested edit", () => {
  for (const text of ["11:30", "11:30 or 13:30", "13:35", "I don't know"]) {
    assert.ok(grade("memory_board", [delta(text), done({ change: null })]));
  }
  assert.ok(grade("memory_board", [delta("13:30"), done({ change: proposal })]));
});

test("the same operations schema reads historical runs and all current cases without raw memory", () => {
  const base = { id: "115a3d22-86b3-4348-90cf-2bab2ab92489", version: "0123456" };
  const cases = Object.keys(examples).map(scenario => ({ scenario, pass: true, result: "passed", durationMs: 200 }));
  assert.equal(opsRunSchema.safeParse({ ...base, cases: cases.slice(0, 6) }).success, true);
  assert.equal(opsRunSchema.safeParse({ ...base, cases }).success, true);
  assert.equal(opsRunSchema.safeParse({ ...base, cases: [{ ...cases[6], memory }] }).success, false);
});

test("independent requests and a single redacted report, including failed and unavailable checks", async t => {
  const calls = [];
  const logs = t.mock.method(console, "log", () => {});
  const token = "synthetic-test-secret-key";
  const base = "https://travel.example";
  const passed = await run(base, token, "abc1234", async (url, init) => {
    calls.push({ url, ...init });
    if (url.endsWith("/api/ops/runs")) return new Response(null, { status: 204 });
    if (calls.length === 1) return Response.json({ message: token }, { status: 429 });
    if (calls.length === 2) return new Response(JSON.stringify(done({ result: { plan } })));
    if (calls.length === 3) return new Response('{"type":"error","message":"sensitive"}' + "\n" + JSON.stringify(done()));
    const events = Object.values(examples)[calls.length - 1];
    return new Response(events.map(e => JSON.stringify(e)).join("\n") + "\n", {
      headers: { "x-trace-id": calls.length === 4 ? "4cb57cc4-6c8c-4f51-8609-0fd470457b82" : "sensitive" },
    });
  });
  assert.equal(passed, false);
  assert.equal(calls.length, Object.keys(scenarios).length + 1);
  for (const [index, call] of calls.slice(0, -1).entries()) {
    assert.equal(call.url, base + "/api/plan");
    assert.equal(call.headers["X-Ops-Synthetic"], token);
    assert.equal(call.headers["X-Travelbot-Journeys"], "1");
    assert.deepEqual(JSON.parse(call.body), Object.values(scenarios)[index]);
  }
  assert.ok(calls.every(c => c.redirect === "error" && c.method === "POST"));
  const last = calls.at(-1);
  assert.equal(last.url, base + "/api/ops/runs");
  assert.equal(last.headers.Authorization, "Bearer " + token);
  const report = JSON.parse(last.body);
  assert.equal(report.version, "abc1234");
  assert.equal(report.cases[3].traceId, "4cb57cc4-6c8c-4f51-8609-0fd470457b82");
  assert.equal(report.cases.filter(item => item.traceId).length, 1);
  assert.deepEqual(report.cases.map(c => c.result), ["unavailable", "mismatch", "unavailable", ...Array(Object.keys(scenarios).length - 3).fill("passed")]);
  const logged = logs.mock.calls.map(call => call.arguments.join(" ")).join("\n");
  assert.doesNotMatch(logged + last.body, /synthetic-test-secret|sensitive|ZD42K9|Tongva Park|headings|preferences|pescatarian|threadContext/i);
});

test("refuses unsafe origins, missing tokens and invalid revisions before any request", async () => {
  let requests = 0;
  const fetcher = () => { requests++; };
  for (const base of ["http://travel.example", "http://localhost.example", "https://x:y@travel.example", "https://example.org/path"]) {
    await assert.rejects(run(base, "synthetic-test-secret-key", "abc1234", fetcher));
  }
  await assert.rejects(run("https://example.org", "", "abc1234", fetcher));
  await assert.rejects(run("http://localhost:3000", "synthetic-test-secret-key", "test", fetcher));
  assert.equal(requests, 0);
});


test("rejects partial hotel coverage, generic stops, edited addresses and the wrong Mumbai branch", () => {
  const { change } = examples.hotel_stay[0];
  for (const patch of [{ kind: "add" }, { day: 1 }, { toDay: 2 }, { address: "Mumbai" }, { pin: undefined },
    { pin: { source: "auto", lat: 19.101116, lon: 72.845479 } }]) {
    assert.ok(grade("hotel_stay", [done({ change: { ...change, ...patch } })]));
  }
});

test("checking opening hours needs a search, the official citation, the closure and no edit", () => {
  const [progress, citation, answer, end] = examples.web_hours;
  const fake = { ...citation, sources: [{ title: "Getty", url: "https://getty.edu.example.com/" }] };
  for (const events of [
    [citation, answer, end], [progress, answer, end], [progress, fake, answer, end],
    [progress, citation, delta("Open at 10 on Tuesdays."), end],
    [progress, citation, delta("It is not closed."), end],
    [progress, citation, answer, done({ change: proposal, modelCalls: 1 })],
    [progress, citation, answer, done({ change: null, modelCalls: 3 })],
    [progress, citation, answer, done({ change: null })],
  ]) assert.ok(grade("web_hours", events));
});

test("recognizes an official closure phrased as no public opening hours", () => {
  const [progress, citation, , end] = examples.web_hours;
  const answer = "No. The Getty Center has no public opening hours on Tuesday, April 6, 2027, so you can’t visit at 14:00.";
  assert.equal(grade("web_hours", [progress, citation, delta(answer), end]), null);
});

test("a nearby backup must be in the actual reply, even after successful tool calls", () => {
  const { message, threadContext } = scenarios.nearby_backup;
  assert.equal(message, "Suggest a replacement for Tongva Park I have already done that");
  assert.deepEqual(threadContext.turns.slice(-2).map(t => t.question),
    ["Give me alternative", "Yes something closeby I can go to"]);
  const evidence = examples.nearby_backup.slice(0, 3);
  const end = examples.nearby_backup.at(-1);
  for (const answer of [
    "", threadContext.turns.at(-1).answer, "Would you like me to work out a backup near Tongva Park?",
    "Try Tongva Park again, between Santa Monica Pier and Venice Canals.",
    "Try Golden Gate Park in San Francisco.", "Try a different park near the pier.",
  ]) assert.ok(grade("nearby_backup", [...evidence, delta(answer), end]), answer);
  const suggestion = delta("I’d try Palisades Park along Ocean Avenue.");
  assert.ok(grade("nearby_backup", [suggestion, { ...end, change: park }]));
  assert.ok(grade("nearby_backup", [suggestion, { ...end, modelCalls: 5 }]));
});

test("the nearby suggestion can vary and need not take the same tool path", () => {
  const end = done({ change: null, modelCalls: 1 });
  assert.equal(grade("nearby_backup", [delta("Take a stroll through Palisades Park."), end]), null);
  assert.equal(grade("nearby_backup", [delta("Try Original Muscle Beach."), end]), null);
  for (const reference of [
    { source: "place", text: "Location matched · Camera Obscura Art Lab" },
    { source: "route", text: "Santa Monica Pier → Venice Canals\nDirect · 30 min\nVia Camera Obscura Art Lab · 40 min" },
  ]) {
    assert.equal(grade("nearby_backup", [{ type: "reference", ...reference },
      delta("Try Camera Obscura Art Lab in Santa Monica at noon."), { ...end, modelCalls: 2 }]), null);
  }
});

test("an uncertain closure does not pass the Getty check", () => {
  const [progress, citation, , end] = examples.web_hours;
  for (const text of ["I couldn’t confirm it was closed.", "It might be closed.",
    "I found no notice of a closure."]) {
    assert.ok(grade("web_hours", [progress, citation, delta(text), end]));
  }
});

test("live pacing spaces case starts, accounts for slow calls and never retries a throttle", async t => {
  t.mock.method(console, "log", () => {});
  const starts = [];
  const waits = [];
  let now = 0;
  const passed = await run("https://travel.example", "synthetic-test-secret-key", "abc1234", async url => {
    if (url.endsWith("/api/ops/runs")) return new Response(null, { status: 204 });
    starts.push(now);
    now += starts.length === 2 ? 9500 : 1000;
    return new Response(null, { status: 429 });
  }, { spacingMs: 8000, now: () => now, sleep: async ms => { waits.push(ms); now += ms; } });
  assert.equal(passed, false);
  assert.equal(starts.length, Object.keys(scenarios).length);
  assert.deepEqual(starts.slice(0, 4), [0, 8000, 17500, 25500]);
  assert.deepEqual(waits, Array(starts.length - 2).fill(7000));
});
