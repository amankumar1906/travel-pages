import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "../routes/plan.ts";
import { draftEvent, type DraftEvent } from "@itinerary/shared/draft";
import { checkedDay, normalizeDraftTime } from "./draft-verification.ts";
import { createVerifier } from "../maps/itinerary-verifier.ts";
import { resolvePlace } from "../maps/place-search.ts";
import { routeTravel } from "../maps/azure-maps.ts";

vi.mock("../maps/place-search.ts", () => ({ resolvePlace: vi.fn() }));
vi.mock("../maps/azure-maps.ts", () => ({ routeTravel: vi.fn() }));

const date = "2027-04-09";
const plan = {
  title: "London", cover: "coast" as const, start: date, end: date, headings: ["Soho"],
  preferences: "Private note", commitments: [{ name: "Lunch", time: "12:30", date, visitMinutes: 60 }],
};
const activity = { name: "Lunch", time: "12:15", visitMinutes: 30, address: "Soho, London", notes: "Private note",
  required: false, fixed: false, travel: null };
const museum = { ...activity, name: "Museum", time: "13:15", travel: { mode: "walk", minutes: 10, km: null } };
const raw = { date, reason: "Explore the area.", activities: [activity, museum] };
const maps = vi.mocked(resolvePlace);
const route = vi.mocked(routeTravel);
const fetchMock = vi.fn<typeof fetch>();
const reply = (data: object) => Response.json({ status: "completed",
  output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(data) }] }] });
const events: DraftEvent[] = [];
const signal = new AbortController().signal;
async function check(day: unknown = raw, active = signal, remaining = 30000, brief = plan) {
  const data = await checkedDay(day, 0, brief, createVerifier(active), active, Date.now() + remaining, e => events.push(e));
  if (data.type !== "day") throw new Error("Missing checked day");
  return data;
}

beforeEach(() => {
  events.length = 0;
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("AZURE_OPENAI_ENDPOINT", "https://test.invalid/");
  vi.stubEnv("AZURE_OPENAI_DEPLOYMENT", "test");
  vi.stubEnv("AZURE_OPENAI_API_KEY", "test-key");
  vi.spyOn(console, "info").mockImplementation(() => {});
  maps.mockImplementation(async p => ({ lon: p.name === "Lunch" ? 1.2 : 1.4, lat: 51.56 }));
  route.mockResolvedValue({ source: "route", mode: "walk", minutes: 40, km: 3.2 });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it.each([
  [" 9:00 ", "09:00"], ["0:05", "00:05"], ["18:30:00", "18:30"],
  ["12:05 AM", "00:05"], ["12 pm", "12:00"], ["9:15 p.m.", "21:15"],
])("normalizes an unambiguous local time %s", (input, expected) => {
  expect(normalizeDraftTime(input)).toBe(expected);
});

it.each(["24:00", "09:60", "13 pm", "10:45:30", "9:5", "noon"])(
  "still rejects an invalid or imprecise clock time %s", async time => {
    await expect(check({ ...raw, activities: [activity, { ...museum, time }] })).rejects.toThrow();
    expect(maps).not.toHaveBeenCalled();
  },
);

it("accepts missing or long commentary and keeps user-confirmed spelling, time and duration", async () => {
  const brief = { ...plan, commitments: [{ ...plan.commitments[0], name: "St. Paul's Café", time: "09:00" }] };
  const visit = { ...activity, name: "ST.  PAUL’S Cafe\u0301", time: "9:15", notes: undefined };
  const result = await check({ activities: [visit], date }, signal, 30000, brief);
  expect(result.activities[0]).toMatchObject({ name: "St. Paul's Café", time: "09:00" });
  expect(result.activities[0]).not.toHaveProperty("notes");
  expect(result.reason.trim()).toBeTruthy();
  expect(maps.mock.calls[0][0].name).toBe("St. Paul's Café");
  const text = "a".repeat(298) + "📍" + "more";
  const verbose = await check({ date, reason: text, activities: [{ ...activity, notes: text }] });
  for (const value of [verbose.reason, verbose.activities[0].notes!]) {
    expect(value.length).toBeLessThanOrEqual(300);
    expect(value).toMatch(/^a+…$/);
  }
  const blank = await check({ date, reason: " ", activities: [{ ...activity, notes: " " }] });
  expect(blank.reason.trim()).toBeTruthy();
});

it("does not guess between similar bookings or treat a different venue as a match", async () => {
  const duplicate = { ...plan, commitments: [...plan.commitments, { ...plan.commitments[0], name: "LUNCH" }] };
  const visit = { ...activity, name: "lunch", time: "12:30" };
  await expect(check({ ...raw, activities: [visit, visit] }, signal, 30000, duplicate)).rejects.toThrow(/confirmed plan/);
  await expect(check({ ...raw, activities: [{ ...activity, name: "Lunch East" }] })).rejects.toThrow(/confirmed plan/);
  expect(maps).not.toHaveBeenCalled();
});

it("matches repeat bookings by time and preserves both", async () => {
  const repeat = { ...plan, commitments: [...plan.commitments, { ...plan.commitments[0], time: "19:00" }] };
  const day = await check({ ...raw, activities: [
    { ...activity, name: "Lunch", time: "12:30" },
    { ...museum, name: "lunch", time: "7 pm" },
  ] }, signal, 30000, repeat);
  expect(day.activities.map(s => [s.name, s.time])).toEqual([["Lunch", "12:30"], ["Lunch", "19:00"]]);
});

it.each([null, undefined, { mode: "walk", minutes: 0 }, { mode: "walk", minutes: null }, { mode: "walk" }])(
  "measures the journey when the draft omitted its duration (%#)", async travel => {
    maps.mockResolvedValueOnce({ lon: 1.2, lat: 51.56 }).mockResolvedValueOnce({ lon: 1.21, lat: 51.56 });
    const day = await check({ ...raw, activities: [activity, { ...museum, travel }] });
    expect(day.activities[1]).toMatchObject({ time: "14:10", travel: { mode: "walk", minutes: 40, source: "route" } });
    expect(route).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  },
);

it.each([null, { mode: "walk", minutes: 0 }, { mode: "train", minutes: null }])(
  "keeps the visit and flags an unknown travel time without inventing a journey (%#)", async travel => {
    route.mockResolvedValue(null);
    const day = await check({ ...raw, activities: [activity, { ...museum, travel }] });
    expect(day.activities[1]).not.toHaveProperty("travel");
    expect(day.activities[1].time).toBe("13:15");
    expect(day.reason).toMatch(/missing travel time/i);
    expect(day.reason).not.toMatch(/estimate/i);
    expect(route).toHaveBeenCalledTimes(travel?.mode === "train" ? 0 : 1);
    expect(day.checks?.conflicts).toBe(1);
  },
);

it.each([{ mode: "walk", minutes: -1 }, { mode: "walk", minutes: 1441 }, { mode: "magic", minutes: 15 }])(
  "rejects impossible journey data (%#)", async travel => {
    await expect(check({ ...raw, activities: [activity, { ...museum, travel }] })).rejects.toThrow();
    expect(maps).not.toHaveBeenCalled();
  },
);

it("streams real progress before one corrected day, preserving the confirmed time and visit duration", async () => {
  const sse = (event: object) => "data: " + JSON.stringify(event) + "\n\n";
  fetchMock.mockResolvedValueOnce(new Response(
    sse({ type: "response.output_text.delta", delta: JSON.stringify({ days: [raw] }) }) +
    sse({ type: "response.completed", response: { status: "completed" } })));
  const response = await POST(new Request("https://test.invalid/api/plan", {
    method: "POST", headers: { "Content-Type": "application/json", "X-Verify-Draft": "1", "X-Trip-Pins": "1" },
    body: JSON.stringify({ task: "draft", plan, previous: [], from: 0 }),
  }));
  const output = (await response.text()).trim().split("\n").map(line => draftEvent.parse(JSON.parse(line)));
  expect(output).toMatchObject([
    { type: "progress", index: 0, stage: "checking" },
    { type: "day", checks: { adjusted: 1, conflicts: 0 }, activities: [
      { name: "Lunch", time: "12:30" },
      { time: "14:10", travel: { minutes: 40, source: "route" } },
    ] },
    { type: "done" },
  ]);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(console.info).toHaveBeenCalledWith("draft.verify", expect.objectContaining({
    before: expect.objectContaining({ travelMinutes: 10 }), after: expect.objectContaining({ travelMinutes: 40 }),
  }));
  expect(JSON.stringify(vi.mocked(console.info).mock.calls)).not.toMatch(/Private|Lunch|Museum|51\.56|London/);
});

it("only edits an unresolved address after a second precise match, then measures the connected journey", async () => {
  maps.mockResolvedValueOnce({ lon: 1, lat: 51.56 }).mockResolvedValueOnce(null);
  fetchMock.mockResolvedValueOnce(reply({ changes: [{ index: 1, address: "Greek Street, London", replacement: null,
    backup: { name: "Other gallery", address: "Soho, London" } }] }));
  const result = await check();
  expect(result.activities[1]).toMatchObject({ name: "Museum", pin: { source: "auto" },
    address: "Greek Street, London", time: "14:10", travel: { source: "route" } });
  expect(events.map(e => e.type === "progress" && e.stage)).toEqual(["checking", "repairing", "rechecking"]);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(maps).toHaveBeenCalledTimes(3);
  expect(fetchMock.mock.calls[0][1]?.body).not.toContain("51.56");
});

it("checks repairs against the original time window and keeps the route when a conflict surfaces", async () => {
  maps.mockResolvedValueOnce({ lon: 1, lat: 51.56 }).mockResolvedValueOnce(null);
  fetchMock.mockResolvedValueOnce(reply({ changes: [{ index: 1, address: "Greek Street, London", replacement: null, backup: null }] }));
  route.mockResolvedValueOnce({ source: "route", mode: "walk", minutes: 95 });
  const result = await check();
  // 13:15 would first shift to 13:40. A second 90-minute allowance would
  // incorrectly accept 15:05, which is 110 minutes after the original slot.
  expect(result.activities[1]).toMatchObject({ time: "13:15", travel: { source: "route", minutes: 95 } });
  expect(result.checks?.conflicts).toBe(1);
  expect(result.reason).toContain("13:15");
});

it.each([
  { index: 0, replacement: "Fake", address: "Bad" },
  { index: 1, replacement: "Other", address: "Other address" },
  { index: 1, replacement: null, address: "Also unknown" },
  { index: 1, replacement: null, address: "Invented", pin: { lat: 12, lon: 20 } },
])("discards a failed or out-of-scope repair without a retry loop (%#)", async patch => {
  maps.mockResolvedValue(null);
  fetchMock.mockResolvedValueOnce(reply({ changes: [{ ...patch, backup: null }] }));
  const day = await check();
  expect(day.activities).toMatchObject([
    { name: "Lunch", address: activity.address, time: "12:30" }, { name: "Museum", address: museum.address },
  ]);
  expect(day.activities.every(a => !a.pin)).toBe(true);
  expect(day.reason).toContain("Trip checks");
  expect(events.every(e => e.type === "progress")).toBe(true);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("only replaces an optional visit if its new route is measured and resolves the conflict", async () => {
  route.mockResolvedValueOnce({ source: "route", mode: "walk", minutes: 250 });
  const changes = [{ index: 1, replacement: "Near gallery", address: "Soho Square, London", backup: null }];
  maps.mockResolvedValueOnce({ lon: 1, lat: 51 }).mockResolvedValueOnce({ lon: 4, lat: 51 });
  fetchMock.mockResolvedValueOnce(reply({ changes }));
  const result = await check();
  expect(result.activities[1]).toMatchObject({ name: "Near gallery", time: "14:10", travel: { minutes: 40 } });
  expect(result.activities[1].notes).toBeUndefined();
  expect(result.checks).toMatchObject({ adjusted: 1, conflicts: 0 });
  expect(route).toHaveBeenCalledTimes(2);
});

it("surfaces an impossible booking without moving it, and refuses to drop a commitment", async () => {
  const result = await check({ ...raw, activities: [activity, { ...museum, fixed: true }] });
  expect(result.activities.map(s => s.time)).toEqual(["12:30", "13:15"]);
  expect(result.checks?.conflicts).toBe(1);
  expect(result.reason).toContain("13:15");
  await expect(check({ ...raw, activities: [museum] })).rejects.toThrow(/confirmed plan/);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("keeps addresses and estimated times when Azure is down or the repair budget runs out", async () => {
  maps.mockResolvedValue(null);
  fetchMock.mockRejectedValueOnce(new Error("service down"));
  for (const remaining of [30000, 500]) {
    const day = await check(raw, signal, remaining);
    expect(day.activities.every(stop => !stop.pin)).toBe(true);
    expect(day.activities[1].travel).toMatchObject({ source: "estimate", minutes: 10 });
    expect(day.reason).toContain("Trip checks");
    expect(events.every(event => event.type === "progress")).toBe(true);
  }
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

const backup = { name: "Neighbouring gallery", address: "Greek Street, London" };
function withMiss(lon: number) {
  maps.mockImplementation(async ({ name }) => name === "Lunch" ? { lat: 51.55, lon: 1.25 } :
    name === backup.name ? { lat: 51.55, lon } : null);
  fetchMock.mockResolvedValueOnce(reply({ changes: [
    { index: 1, address: "Soho Square, London", replacement: null, backup },
  ] }));
}

it("uses a mapped nearby optional visit only after the address still misses and the walk fits", async () => {
  withMiss(1.26);
  const result = await check();
  expect(result.activities[1]).toMatchObject({ ...backup, pin: { source: "auto" }, travel: { source: "route" } });
  expect(result.activities[1].notes).toBeUndefined();
  expect(result.reason).toContain("nearby alternative");
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it.each([
  { fixed: true, required: false, lon: 1.26 },
  { fixed: false, required: true, lon: 1.26 },
  { fixed: false, required: false, lon: 1.25 },
  { fixed: false, required: false, lon: -118.3 },
])("rejects a backup for a protected visit or a duplicate or distant pin (%#)", async ({ fixed, required, lon }) => {
  withMiss(lon);
  const day = await check({ ...raw, activities: [activity, { ...museum, fixed, required }] });
  expect(day.activities[1]).toMatchObject({ name: "Museum", address: museum.address });
  expect(day.activities[1].pin).toBeUndefined();
});

it("never uses the old stop’s travel time to approve an unmeasurable replacement", async () => {
  withMiss(1.26);
  route.mockResolvedValue(null);
  const day = await check();
  expect(day.activities[1]).toMatchObject({ name: "Museum", travel: { source: "estimate" } });
  expect(day.activities[1].pin).toBeUndefined();
});

const walkDay = { ...raw, activities: [activity, museum, { ...museum, name: "Garden", time: "16:00" }] };
function optionalMiss() {
  maps.mockImplementation(async ({ name }) => name === "Museum" ? null : { lat: 51.55, lon: name === "Lunch" ? 1 : 1.02 });
  fetchMock.mockResolvedValueOnce(reply({ changes: [] }));
}

it("leaves an unresolved optional stop open only after checking the new direct walk", async () => {
  optionalMiss();
  const day = await check(walkDay);
  expect(day.activities.map(s => s.name)).toEqual(["Lunch", "Garden"]);
  expect(day.activities.every(s => s.pin)).toBe(true);
  expect(day.activities[1].travel).toMatchObject({ minutes: 40, source: "route" });
  expect(day.checks?.adjusted).toBe(1);
  expect(day.reason).toContain("couldn’t locate Museum");
  expect(route).toHaveBeenCalledTimes(1);
});

it("keeps confirmed destinations and refuses to create new unmeasured connections", async () => {
  optionalMiss();
  const required = await check({ ...raw, activities: [activity, { ...museum, required: true }, walkDay.activities[2]] });
  expect(required.activities[1].name).toBe("Museum");
  expect(required.activities[1].pin).toBeUndefined();
  optionalMiss();
  route.mockResolvedValue(null);
  const original = await check(walkDay);
  expect(original.activities.map(a => a.name)).toEqual(["Lunch", "Museum", "Garden"]);
  expect(original.activities.slice(1).every(a => a.travel?.source === "estimate")).toBe(true);
});

it("never finishes a day cancelled inside a repair", async () => {
  const active = new AbortController();
  maps.mockResolvedValue(null);
  fetchMock.mockImplementationOnce(async () => { active.abort(); throw new Error("cancelled"); });
  await expect(check(raw, active.signal)).rejects.toMatchObject({ name: "AbortError" });
});

it("requests concrete backups when two optional stops miss and keeps one verified backup beside a booking", async () => {
  withMiss(1.26);
  const result = await check(walkDay);
  expect(result.activities).toMatchObject([
    { name: "Lunch", time: "12:30", pin: { source: "auto" } },
    { ...backup, pin: { source: "auto" }, travel: { source: "route" } },
  ]);
  expect(result.reason).toContain("Garden");
  expect(result.reason).toContain(backup.name);
  expect(result.checks?.conflicts).toBe(0);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const request = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
  const item = request.text.format.schema.properties.changes.items;
  expect(item.properties.backup.type).toBe("object");
  expect(item.required).toContain("backup");
});

it("only keeps a partial repair when the remaining stops still have measured journeys", async () => {
  withMiss(1.26);
  route.mockResolvedValue(null);
  const original = await check(walkDay);
  expect(original.activities.map(a => a.name)).toEqual(["Lunch", "Museum", "Garden"]);
  expect(original.activities.slice(1).every(a => !a.pin && a.travel?.source === "estimate")).toBe(true);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("does not drop the remaining stop if it was a must-see", async () => {
  withMiss(1.26);
  const day = await check({ ...raw, activities: [activity, museum, { ...walkDay.activities[2], required: true }] });
  expect(day.activities.map(a => a.name)).toEqual(["Lunch", "Museum", "Garden"]);
  expect(day.activities[2].pin).toBeUndefined();
  const request = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
  expect(request.text.format.schema.properties.changes.items.properties.backup.anyOf).toContainEqual({ type: "null" });
});

it("keeps the original address for an unresolved change when a separate correction succeeds", async () => {
  maps.mockImplementation(async p => p.address === "10 Soho Square, London" ? { lat: 51.51, lon: -0.13 } : null);
  fetchMock.mockResolvedValueOnce(reply({ changes: [
    { index: 0, address: "10 Soho Square, London", replacement: null, backup: null },
    { index: 1, address: "Unconfirmed correction", replacement: null, backup: null },
  ] }));
  const day = await check();
  expect(day.activities[0].pin).toMatchObject({ source: "auto" });
  expect(day.activities[1].address).toBe(museum.address);
  expect(day.activities[1].pin).toBeUndefined();
  expect(day.reason).toContain("Museum");
});
