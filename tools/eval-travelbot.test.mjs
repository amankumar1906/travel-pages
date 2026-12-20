import test from "node:test";
import assert from "node:assert/strict";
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

const examples = {
  la_dates: [done({ result: { plan } })],
  clarification: [done({ result: { plan: null, answer: "What dates should I use?" } })],
  la_draft: [...days, done()],
  park_swap: [done({ change: proposal })],
  flight: [done({ change: arrival })],
  detour: [detour, done({ change: null })],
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

test("six independent requests and a single redacted report, including failed and unavailable checks", async t => {
  const calls = [];
  const logs = t.mock.method(console, "log", () => {});
  const token = "synthetic-test-secret-key";
  const base = "https://travel.example";
  const passed = await run(base, token, "abc1234", async (url, init) => {
    calls.push({ url, ...init });
    if (calls.length === 7) return new Response(null, { status: 204 });
    if (calls.length === 1) return Response.json({ message: token }, { status: 429 });
    if (calls.length === 2) return new Response(JSON.stringify(done({ result: { plan } })));
    if (calls.length === 3) return new Response('{"type":"error","message":"sensitive"}' + "\n" + JSON.stringify(done()));
    const events = Object.values(examples)[calls.length - 1];
    return new Response(events.map(e => JSON.stringify(e)).join("\n") + "\n");
  });
  assert.equal(passed, false);
  assert.equal(calls.length, 7);
  for (const [index, call] of calls.slice(0, 6).entries()) {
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
  assert.deepEqual(report.cases.map(c => c.result), ["unavailable", "mismatch", "unavailable", "passed", "passed", "passed"]);
  const logged = logs.mock.calls.map(call => call.arguments.join(" ")).join("\n");
  assert.doesNotMatch(logged + last.body, /synthetic-test-secret|sensitive|ZD42K9|Tongva Park|headings|preferences/);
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
