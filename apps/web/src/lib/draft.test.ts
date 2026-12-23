import { afterEach, expect, it, vi } from "vitest";
import { eachDate, matchesProgress, threadSchema, type StoredTrip } from "@itinerary/schema";
import { batchInput, checkpoint, draftBatch, type DraftDay } from "./draft";

const headings = ["Gardens", "Market", "Bamboo", "River"];
const conversation = [{ question: "Four days in Kyoto.", answer: "Let's start with gardens." }];
function emptyDraft(): StoredTrip {
  return {
    id: "195d6888-473c-4cdf-a6ca-7c316faf1925",
    updatedAt: "2027-01-01T00:00:00.000Z",
    trip: {
      title: "Kyoto", cover: "kiyomizu",
      days: eachDate("2027-04-01", "2027-04-04").map(date => ({ date, activities: [] })),
    },
    thread: {
      turns: conversation, preferences: "Go slowly.", reviewed: false,
      pending: null, suggestions: [], dismissed: [],
      planning: { headings, reasons: [], nextDay: 0 },
    },
  };
}

function day(index: number): DraftDay {
  return {
    type: "day", index, reason: "A morning at the " + headings[index],
    activities: [{ name: headings[index], time: "09:00", address: "京都", notes: "Arrive early." }],
  };
}

const done = { type: "done" };
const encode = (...events: object[]) => events.map(event => JSON.stringify(event)).join("\n");
function stream(body: BodyInit, stored = emptyDraft(), signal = new AbortController().signal) {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(body));
  vi.stubGlobal("fetch", fetch);
  return { batch: draftBatch(batchInput(stored), signal), fetch };
}
afterEach(() => { vi.unstubAllGlobals(); });

it("checkpoints each complete day and resumes from the first missing date after an interrupted stream", async () => {
  const initial = emptyDraft();
  const interrupted = stream(encode(day(0)) + '\n{"type":"day","index":1,');
  const first = await interrupted.batch.next();
  if (first.done) throw new Error("Missing first day");
  expect(first.value).toEqual(day(0));
  const saved = { ...initial, ...checkpoint(initial, first.value) };
  await expect(interrupted.batch.next()).rejects.toThrow(/Resume/);
  expect(initial).toEqual(emptyDraft());
  expect(saved.thread.planning).toEqual({ headings, reasons: [day(0).reason], nextDay: 1 });
  expect(matchesProgress(saved.trip, saved.thread.planning!)).toBe(true);
  expect(saved.thread.turns).toEqual(conversation);

  // A multi-byte address can span chunks. The last event need not end with a newline.
  const bytes = new TextEncoder().encode(encode(day(1), day(2), day(3), done));
  const split = bytes.indexOf(new TextEncoder().encode("京")[0]) + 1;
  const resumed = stream(new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, split));
      controller.enqueue(bytes.slice(split));
      controller.close();
    },
  }), saved);
  let current = saved;
  for await (const event of resumed.batch) current = { ...current, ...checkpoint(current, event) };
  expect(JSON.parse(resumed.fetch.mock.calls[0][1]!.body as string)).toEqual({
    task: "draft", from: 1, previous: [["Gardens"]], plan: batchInput(initial).plan,
  });
  expect(current.trip.days.map(d => d.activities)).toEqual(headings.map((_, i) => day(i).activities));
  expect(current.thread.planning).toBeUndefined();
  expect(threadSchema.parse(current.thread).turns).toHaveLength(2);
  for (let i = 0; i < headings.length; i++) expect(current.thread.turns[1].answer).toContain(day(i).reason);
  expect(() => batchInput(current)).toThrow(/already complete/);
});

it("saves checked days with missing pins and counts only real pins across batches", async () => {
  const checks = { adjusted: 0, conflicts: 0, savedMinutes: 0 };
  const pin = { lat: 35.01, lon: 135.76, source: "auto" };
  const mapped = (index: number) => ({ ...day(index), checks, activities: [{ ...day(index).activities[0], pin }] });
  const mixed = mapped(1);
  const first = stream(encode({ ...day(0), checks }, { ...mixed, activities: [
    ...mixed.activities, { name: "Lunch", address: "Kyoto", time: "12:00",
      travel: { mode: "walk", minutes: 10, source: "estimate" } },
  ] }, mapped(2), done));
  let saved = emptyDraft();
  for await (const event of first.batch) saved = { ...saved, ...checkpoint(saved, event) };
  expect(first.fetch.mock.calls[0][1]?.headers).toMatchObject({ "X-Draft-Partial-Pins": "1" });
  expect(matchesProgress(saved.trip, saved.thread!.planning!)).toBe(true);
  expect(saved.thread!.planning!.nextDay).toBe(3);
  const last = stream(encode(mapped(3), done), saved);
  for await (const event of last.batch) saved = { ...saved, ...checkpoint(saved, event) };
  const thread = threadSchema.parse(saved.thread);
  expect(thread.planning).toBeUndefined();
  expect(thread.turns.at(-1)?.answer).toContain("3 of 5 places mapped");
  expect(thread.turns.at(-1)?.answer).toContain("2 stops need a map pin");
  expect(saved.trip.days[0].activities[0].pin).toBeUndefined();
  expect(saved.trip.days[1].activities[0].pin).toEqual(pin);
  expect(saved.trip.days[1].activities[1].pin).toBeUndefined();
});

it.each([
  ["skipped day", encode(day(2), done)],
  ["duplicate day", encode(day(0), done)],
  ["stale progress event", encode({ type: "progress", index: 0, stage: "checking" })],
  ["progress event outside the batch", encode({ type: "progress", index: 3, stage: "checking" })],
  ["premature completion", encode(done)],
  ["unknown event", encode({ type: "ready" })],
  ["malformed JSON", "{bad}\n"],
  ["invalid day", encode({ ...day(1), activities: [] })],
  ["invalid time", encode({ ...day(1), activities: [{ ...day(1).activities[0], time: "25:00" }] })],
])("rejects a %s without yielding it or any later days", async (_, bad) => {
  const { batch } = stream([encode(day(0)), bad, encode(day(1), day(2), done)].join("\n"));
  expect(await batch.next()).toEqual({ done: false, value: day(0) });
  await expect(batch.next()).rejects.toThrow(/Resume/);
  expect((await batch.next()).done).toBe(true);
});

it.each([
  ["a missing completion", ""],
  ["an extra day", "\n" + encode(day(3), done)],
])("rejects %s after the three-day batch", async (_, tail) => {
  const { batch } = stream(encode(day(0), day(1), day(2)) + tail);
  for (let i = 0; i < 3; i++) expect((await batch.next()).value).toEqual(day(i));
  await expect(batch.next()).rejects.toThrow(/Resume/);
});

it("propagates planner errors and stops yielding buffered events on cancellation", async () => {
  const failed = stream(encode({ type: "error", message: "Please try later." }));
  await expect(failed.batch.next()).rejects.toThrow("Please try later.");
  const controller = new AbortController();
  const { batch } = stream(encode(day(0), day(1), day(2), done), emptyDraft(), controller.signal);
  await batch.next();
  controller.abort();
  await expect(batch.next()).rejects.toMatchObject({ name: "AbortError" });
});

it("rejects stale checkpoints and never overwrites an existing stop", () => {
  const initial = emptyDraft();
  const saved = { ...initial, ...checkpoint(initial, day(0)) };
  expect(() => checkpoint(saved, day(0))).toThrow(/Resume/);
  expect(() => checkpoint(saved, day(2))).toThrow(/Resume/);
  saved.trip.days[1].activities = [{ name: "Lunch with friends" }];
  expect(() => checkpoint(saved, day(1))).toThrow(/Resume/);
  expect(saved.trip.days[1].activities).toEqual([{ name: "Lunch with friends" }]);
});

it("keeps partial work as an editable trip, preserving blank dates and closing the draft", () => {
  const initial = emptyDraft();
  const saved = { ...initial, ...checkpoint(initial, day(0)) };
  const kept = { ...saved, ...checkpoint(saved) };
  expect(kept.trip).toEqual(saved.trip);
  expect(kept.trip.days.map(d => d.activities)).toEqual([day(0).activities, [], [], []]);
  expect(kept.thread.planning).toBeUndefined();
  expect(kept.thread.preferences).toBe(initial.thread!.preferences);
  const turns = threadSchema.parse(kept.thread).turns;
  expect(turns[0]).toEqual(conversation[0]);
  expect(turns[1].answer).toContain(day(0).reason);
  expect(turns[1].answer).not.toContain(day(1).reason);
  expect(() => batchInput(kept)).toThrow(/already complete/);
  expect(() => checkpoint(kept, day(1))).toThrow(/already complete/);
});

it("checkpoints free days explicitly without accepting an unmarked gap or dropping a booking", async () => {
  const free = { ...day(0), activities: [], freeDay: true as const, reason: "Free morning and afternoon." };
  const { batch } = stream(encode(free, day(1), day(2), done));
  expect((await batch.next()).value).toEqual(free);
  const initial = emptyDraft();
  const saved = { ...initial, ...checkpoint(initial, free) };
  const progress = saved.thread.planning!;
  expect(threadSchema.safeParse(saved.thread).success).toBe(true);
  expect(matchesProgress(saved.trip, progress)).toBe(true);
  expect(matchesProgress(saved.trip, { ...progress, freeDays: undefined })).toBe(false);
  expect(matchesProgress(saved.trip, { ...progress, commitments: [
    { date: saved.trip.days[0].date, name: "Lunch", time: "12:00", visitMinutes: null },
  ] })).toBe(false);
  expect(batchInput(saved).previous).toEqual([[]]);
});

it("accepts a complete day with a missing journey, without counting it as a measured route", async () => {
  const checked = { ...day(0), checks: { adjusted: 0, conflicts: 0, savedMinutes: 0 },
    activities: [...day(0).activities, { ...day(1).activities[0], time: "11:00" }] };
  const { batch } = stream(encode(checked, day(1), day(2), done));
  expect((await batch.next()).value).toEqual(checked);
});
