import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "../routes/plan.ts";
import { draftEvent, type DraftInput } from "@itinerary/shared/draft";
import { streamDraft } from "./draft-service.ts";
import { resolvePlace } from "../maps/place-search.ts";

vi.mock("../maps/place-search.ts", () => ({ resolvePlace: vi.fn() }));

const plan = {
  title: "Kyoto", cover: "kiyomizu" as const, preferences: "Go slowly.",
  start: "2027-04-01", end: "2027-04-04", headings: ["Gardens", "Market", "Bamboo", "River"],
};
const brief = { task: "brief", today: "2026-12-19", turns: [], message: "Kyoto, April 1–4, 2027" };
const draft: DraftInput = { task: "draft", plan, from: 0, previous: [] };
function day(number: number) {
  return {
    date: "2027-04-0" + number,
    reason: 'Use the path labeled "East }" to save time. 日本',
    activities: [
      { name: "Garden", time: "08:00", address: "Kyoto", notes: "", travel: null },
      { name: "Tea", time: "11:00", address: "Kyoto", notes: "Open {path} \\ 飲む",
        travel: { mode: "walk", minutes: 8, km: 0.6 } },
    ],
  };
}

const mock = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.mocked(resolvePlace).mockResolvedValue(null);
  vi.stubEnv("AZURE_OPENAI_ENDPOINT", "https://test.invalid/");
  vi.stubEnv("AZURE_OPENAI_DEPLOYMENT", "test");
  vi.stubEnv("AZURE_OPENAI_API_KEY", "test-key");
  vi.stubGlobal("fetch", mock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

function request(input: unknown) {
  return POST(new Request("https://test.invalid/api/plan", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
  }));
}

const encode = (event: object) => new TextEncoder().encode("data: " + JSON.stringify(event) + "\r\n\r\n");
const chunk = (delta: string) => encode({ type: "response.output_text.delta", delta });
const complete = encode({ type: "response.completed", response: { status: "completed" } });
function parse(text: string) {
  return text.trim().split("\n").map(line => draftEvent.parse(JSON.parse(line)));
}

function verifiedBatch() {
  const days = [1, 2, 3].map(n => {
    const item = day(n);
    return { ...item, activities: [{ ...item.activities[0], name: "Garden " + n,
      visitMinutes: 45, fixed: false, required: false }] };
  });
  mock.mockResolvedValueOnce(new Response(new Blob([chunk(JSON.stringify({ days })), complete])));
}

it("checks three days in parallel but holds finished days until every earlier day is ready", async () => {
  verifiedBatch();
  const point = { lat: 35, lon: 135 };
  let release!: () => void;
  const slow = new Promise<typeof point>(resolve => { release = () => resolve(point); });
  vi.mocked(resolvePlace).mockImplementation(async p => p.name === "Garden 1" ? slow : point);
  const response = await POST(new Request("https://test.invalid/api/plan", {
    method: "POST", headers: {
      "Content-Type": "application/json", "X-Verify-Draft": "1", "X-Trip-Pins": "1", "X-Draft-Progress": "parallel",
    }, body: JSON.stringify(draft),
  }));
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  const next = async () => parse((await reader.read()).value!)[0];
  try {
    const pending = await Promise.all(Array.from({ length: 5 }, next));
    expect(pending).toEqual(expect.arrayContaining([
      ...[0, 1, 2].map(index => ({ type: "progress", index, stage: "checking" })),
      ...[1, 2].map(index => ({ type: "progress", index, stage: "ready" })),
    ]));
    expect(mock).toHaveBeenCalledTimes(1);
  } finally {
    release();
  }
  for (const index of [0, 1, 2]) expect(await next()).toMatchObject({ type: "day", index });
  expect(await next()).toEqual({ type: "done" });
});

it("keeps a verified prefix when a later day failed first, and cancels the tail", async () => {
  verifiedBatch();
  const point = { lat: 35, lon: 135 };
  let release!: () => void;
  const slow = new Promise<typeof point>(resolve => { release = () => resolve(point); });
  let third: AbortSignal | undefined;
  vi.mocked(resolvePlace).mockImplementation(async (p, signal) => {
    if (p.name === "Garden 1") return slow;
    third = signal;
    return new Promise(resolve => signal.addEventListener("abort", () => resolve(null), { once: true }));
  });
  // A missing commitment still blocks the day if the retry also omits it.
  mock.mockResolvedValueOnce(batchResponse(generatedDay(2)));
  const commitments = [{ date: "2027-04-02", time: "11:30", name: "Reserved tour", visitMinutes: 60 }];
  const response = await streamDraft({ ...draft, plan: { ...plan, commitments } }, new AbortController().signal, true, true, true);
  const output = response.text();
  try {
    await vi.waitFor(() => expect(third).toBeDefined(), { timeout: 500 });
    expect(third!.aborted).toBe(false);
  } finally {
    release();
  }
  expect(parse(await output).filter(e => e.type !== "progress")).toMatchObject([
    { type: "day", index: 0 }, { type: "error", message: expect.stringContaining("confirmed plan was missing") },
  ]);
  expect(third!.aborted).toBe(true);
  expect(mock).toHaveBeenCalledTimes(2);
});

it("cancels pending map lookups when a user pauses a batch", async () => {
  verifiedBatch();
  const signals: AbortSignal[] = [];
  vi.mocked(resolvePlace).mockImplementation(async (_, signal) => {
    signals.push(signal);
    return new Promise(resolve => signal.addEventListener("abort", () => resolve(null), { once: true }));
  });
  const response = await streamDraft(draft, new AbortController().signal, true, true, true);
  const reader = response.body!.getReader();
  for (let i = 0; i < 3; i++) await reader.read();
  await reader.cancel();
  expect(signals).toHaveLength(3);
  expect(signals.every(s => s.aborted)).toBe(true);
  expect(mock).toHaveBeenCalledTimes(1);
});

it("keeps progress strictly ordered for an older client", async () => {
  verifiedBatch();
  vi.mocked(resolvePlace).mockResolvedValue({ lat: 35, lon: 135 });
  const response = await streamDraft(draft, new AbortController().signal, true, true);
  expect(parse(await response.text())).toMatchObject([
    ...[0, 1, 2].flatMap(index => [{ type: "progress", index, stage: "checking" }, { type: "day", index }]),
    { type: "done" },
  ]);
});

it("pins only matched stops in a new draft, even when another lookup fails", async () => {
  vi.mocked(resolvePlace).mockResolvedValueOnce({ lat: 35.01, lon: 135.72 })
    .mockRejectedValueOnce(new Error("Search unavailable"));
  const input = { ...draft, from: 3, previous: [["Temple"], ["River"], ["Shrine"]] };
  const body = new Blob([chunk(JSON.stringify({ days: [day(4)] })), complete]);
  mock.mockResolvedValueOnce(new Response(body));
  const response = await streamDraft(input, new AbortController().signal);
  const [result, done] = parse(await response.text());
  if (result.type !== "day") throw new Error("Missing day");
  expect(result.activities[0].pin).toEqual({ lat: 35.01, lon: 135.72, source: "auto" });
  expect(result.activities[1]).not.toHaveProperty("pin");
  expect(vi.mocked(resolvePlace).mock.calls[1][0]).toEqual({ name: "Tea", address: "Kyoto" });
  expect(done.type).toBe("done");
  // Legacy tabs validate a strict event shape and cannot consume coordinates.
  mock.mockResolvedValueOnce(new Response(body));
  const legacy = await streamDraft(input, new AbortController().signal, false);
  expect(await legacy.text()).not.toContain('"pin"');
  expect(resolvePlace).toHaveBeenCalledTimes(2);
});

it("rejects coordinates invented by the model before trying a map lookup", async () => {
  const input = { ...draft, from: 3, previous: [["Temple"], ["River"], ["Shrine"]] };
  const fake = day(4);
  Object.assign(fake.activities[0], { pin: { lat: 35, lon: 135, source: "auto" } });
  mock.mockResolvedValueOnce(new Response(new Blob([chunk(JSON.stringify({ days: [fake] })), complete])));
  const response = await streamDraft(input, new AbortController().signal);
  expect(parse(await response.text())).toEqual([{ type: "error", message: expect.any(String) }]);
  expect(resolvePlace).not.toHaveBeenCalled();
});

it("clarifies an incomplete request and validates exact dates before handing the plan to the browser", async () => {
  for (const candidate of [null, plan, { ...plan, end: "2027-04-05" }]) {
    const result = { answer: "Reply", plan: candidate };
    mock.mockResolvedValueOnce(Response.json({
      status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(result) }] }],
    }));
    const response = await request(brief);
    if (candidate === null || candidate === plan) expect(await response.json()).toEqual(result);
    else expect(response.status).toBe(422);
  }
  expect(JSON.parse(mock.mock.calls[0][1]!.body as string)).toMatchObject({
    store: false, text: { format: { strict: true, type: "json_schema" } },
  });
});

it("bounds new plans, rejects extra fields and only resumes from a continuous set of saved days", async () => {
  for (const body of [
    { ...brief, message: " " }, { ...brief, today: "2027-02-30" }, { ...brief, notes: "private" },
    { ...draft, from: 1 }, { ...draft, previous: [["Garden"]] }, { ...draft, from: 4, previous: Array(4).fill(["X"]) },
    { ...draft, plan: { ...plan, end: "2027-04-15", headings: Array(15).fill("X") } },
  ]) expect((await request(body)).status).toBe(400);
  expect(mock).not.toHaveBeenCalled();
});

it("streams validated days ahead of completion across byte, JSON, and escaped string boundaries", async () => {
  let feed!: ReadableStreamDefaultController<Uint8Array>;
  mock.mockResolvedValueOnce(new Response(new ReadableStream({ start(controller) { feed = controller; } })));
  const response = await request(draft);
  expect(response.headers.get("content-type")).toContain("application/x-ndjson");
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  for (const char of '{"days":[' + JSON.stringify(day(1))) {
    const bytes = chunk(char);
    for (let i = 0; i < bytes.length; i += 8) feed.enqueue(bytes.slice(i, i + 8));
  }
  const first = parse((await reader.read()).value!)[0];
  expect(first).toMatchObject({ type: "day", index: 0, reason: day(1).reason });
  if (first.type === "day") {
    expect(first.activities[0]).not.toHaveProperty("travel");
    expect(first.activities[1].travel).toEqual({ source: "estimate", mode: "walk", minutes: 8, km: 0.6 });
  }
  feed.enqueue(chunk("," + JSON.stringify(day(2)) + "," + JSON.stringify(day(3)) + "]}"));
  feed.enqueue(complete);
  feed.close();
  expect(parse((await reader.read()).value!)[0]).toMatchObject({ type: "day", index: 1 });
  expect(parse((await reader.read()).value!)[0]).toMatchObject({ type: "day", index: 2 });
  expect(parse((await reader.read()).value!)).toEqual([{ type: "done" }]);
  expect((await reader.read()).done).toBe(true);
  const payload = JSON.parse(mock.mock.calls[0][1]!.body as string);
  expect(payload.max_output_tokens).toBeGreaterThan(4500);
  expect(JSON.parse(payload.input).requested).toEqual(["2027-04-01", "2027-04-02", "2027-04-03"]);
});

it("sends only dates remaining on resume and keeps absolute day indices", async () => {
  mock.mockResolvedValueOnce(new Response(new Blob([chunk(JSON.stringify({ days: [day(4)] })), complete])));
  const response = await request({ ...draft, from: 3, previous: [["Temple"], ["River"], ["Shrine"]] });
  expect(parse(await response.text())).toMatchObject([{ type: "day", index: 3 }, { type: "done" }]);
  expect(JSON.parse(JSON.parse(mock.mock.calls[0][1]!.body as string).input).requested).toEqual(["2027-04-04"]);
});

it("keeps earlier days on interruption and refuses malformed dates, impossible travel and excess days", async () => {
  const overlap = day(2);
  overlap.activities[1].time = "08:04";
  const valid = JSON.stringify({ days: [day(1), day(2), day(3)] });
  for (const [text, finish, types] of [
    [valid, false, ["day", "day", "error"]],
    [valid.slice(0, -2), true, ["day", "day", "error"]],
    [JSON.stringify({ days: [day(1), day(3)] }), true, ["day", "error"]],
    [JSON.stringify({ days: [day(1), overlap] }), true, ["day", "error"]],
    [JSON.stringify({ days: [day(1), day(2), day(3), day(4)] }), true, ["day", "day", "error"]],
    [JSON.stringify({ unrelated: [day(1)] }), true, ["error"]],
  ] as const) {
    mock.mockResolvedValueOnce(new Response(new Blob([chunk(text), ...(finish ? [complete] : [])])));
    const response = await streamDraft(draft, new AbortController().signal);
    expect(parse(await response.text()).map(e => e.type)).toEqual(types);
  }
});

it.each([false, true])("continues past the unpinned Ferry Building with partial pin support %s", async modern => {
  const dates = ["2026-12-27", "2026-12-28", "2026-12-29"];
  const headings = ["Ferry Building Marketplace", "Golden Gate Bridge", "Chinatown"];
  const days = headings.map((name, i) => ({
    date: dates[i], reason: "A short walk.", activities: [{
      name, time: "11:00", address: i ? "San Francisco, CA" : "1 Ferry Building, San Francisco, CA 94111",
      travel: null, notes: "", visitMinutes: 45, fixed: false, required: false,
    }],
  }));
  mock.mockResolvedValueOnce(new Response(new Blob([chunk(JSON.stringify({ days })), complete])))
    .mockResolvedValueOnce(Response.json({ status: "completed", output: [{ type: "message",
      content: [{ type: "output_text", text: '{"changes":[]}' }] }] }));
  vi.mocked(resolvePlace).mockImplementation(async p => p.name === headings[0] ? null : { lat: 37.8, lon: -122.4 });
  const response = await POST(new Request("https://test.invalid/api/plan", {
    method: "POST", headers: {
      "Content-Type": "application/json", "X-Verify-Draft": "1", "X-Trip-Pins": "1", "X-Draft-Progress": "parallel",
      ...(modern && { "X-Draft-Partial-Pins": "1" }),
    }, body: JSON.stringify({ ...draft, plan: { ...plan, title: "San Francisco", start: dates[0], end: dates[2], headings } }),
  }));
  const events = parse(await response.text()).filter(e => e.type !== "progress");
  expect(events).toMatchObject([
    { type: "day", index: 0, activities: [{ name: headings[0], address: days[0].activities[0].address }],
      reason: expect.stringContaining("Ferry Building Marketplace") },
    { type: "day", index: 1, checks: { conflicts: 0 }, activities: [{ pin: { source: "auto" } }] },
    { type: "day", index: 2, activities: [{ pin: { source: "auto" } }] },
    { type: "done" },
  ]);
  if (events[0].type !== "day") throw new Error("Missing arrival day");
  expect(events[0].activities[0]).not.toHaveProperty("pin");
  expect("checks" in events[0]).toBe(modern);
  expect(mock).toHaveBeenCalledTimes(2);
});

function generatedDay(n: number) {
  const base = day(n);
  return { ...base, activities: base.activities.map(a => ({ ...a, visitMinutes: 45, fixed: false, required: false })) };
}
function batchResponse(...days: unknown[]) {
  return new Response(new Blob([chunk(JSON.stringify({ days })), complete]));
}
function verifiedStream() {
  vi.mocked(resolvePlace).mockResolvedValue({ lat: 35, lon: 135 });
  return streamDraft(draft, new AbortController().signal, true, true, true);
}

it("retries only a malformed day once and publishes the other days in order", async () => {
  const broken = generatedDay(2);
  broken.activities[0].time = "25:00";
  mock.mockResolvedValueOnce(batchResponse(generatedDay(1), broken, generatedDay(3)))
    .mockResolvedValueOnce(batchResponse(generatedDay(2)));
  const events = parse(await (await verifiedStream()).text());
  expect(events.filter(e => e.type !== "progress")).toMatchObject([
    { type: "day", index: 0 }, { type: "day", index: 1 }, { type: "day", index: 2 }, { type: "done" },
  ]);
  expect(mock).toHaveBeenCalledTimes(2);
  const retry = JSON.parse(JSON.parse(String(mock.mock.calls[1][1]?.body)).input);
  expect(retry.requested).toEqual(["2027-04-02"]);
  expect(retry.previous).toEqual([["Garden", "Tea"]]);
  expect(events).toContainEqual({ type: "progress", index: 1, stage: "repairing" });
});

it("recovers the unfinished suffix of a truncated response without rewriting the saved day", async () => {
  const partial = '{"days":[' + JSON.stringify(generatedDay(1)) + ',{"date":';
  const truncated = encode({ type: "response.incomplete", response: { incomplete_details: { reason: "max_output_tokens" } } });
  mock.mockResolvedValueOnce(new Response(new Blob([chunk(partial), truncated])))
    .mockResolvedValueOnce(batchResponse(generatedDay(2), generatedDay(3)));
  const events = parse(await (await verifiedStream()).text());
  expect(events.filter(e => e.type === "day").map(e => e.index)).toEqual([0, 1, 2]);
  expect(events.at(-1)).toEqual({ type: "done" });
  expect(mock).toHaveBeenCalledTimes(2);
  expect(JSON.parse(JSON.parse(String(mock.mock.calls[1][1]?.body)).input).requested)
    .toEqual(["2027-04-02", "2027-04-03"]);
});

it("preserves completed days and stops after one bad retry", async () => {
  const wrong = { ...generatedDay(2), date: "2027-04-08" };
  mock.mockResolvedValueOnce(batchResponse(generatedDay(1), wrong, generatedDay(3))).mockResolvedValueOnce(batchResponse(wrong));
  const events = parse(await (await verifiedStream()).text());
  expect(events.filter(e => e.type !== "progress")).toMatchObject([{ type: "day", index: 0 }, { type: "error" }]);
  expect(mock).toHaveBeenCalledTimes(2);
});

it("keeps a deliberate free day and rejects an empty day that would lose a booking", async () => {
  const free = { date: plan.end, activities: [], reason: "Leave the day free." };
  const input = { ...draft, from: 3, previous: [["Garden"], [], ["Tea"]] };
  mock.mockResolvedValueOnce(batchResponse(free));
  const response = await streamDraft(input, new AbortController().signal, true, true);
  expect(parse(await response.text())).toMatchObject([{ type: "day", index: 3, activities: [], freeDay: true }, { type: "done" }]);
  const commitments = [{ name: "Lunch", time: "12:00", visitMinutes: null, date: plan.end }];
  mock.mockResolvedValueOnce(batchResponse(free)).mockResolvedValueOnce(batchResponse(free));
  const protectedDay = await streamDraft({ ...input, plan: { ...plan, commitments } }, new AbortController().signal, true, true);
  expect(parse(await protectedDay.text()).filter(e => e.type !== "progress")).toMatchObject([{ type: "error" }]);
  expect(mock).toHaveBeenCalledTimes(3);
});

it("never retries a refused generation", async () => {
  mock.mockResolvedValueOnce(new Response(new Blob([encode({ type: "response.refusal.delta", delta: "No" })])));
  const events = parse(await (await verifiedStream()).text());
  expect(events.at(-1)).toMatchObject({ type: "error" });
  expect(mock).toHaveBeenCalledTimes(1);
});

it("recovers after a dropped Azure connection without repeating the published day", async () => {
  let sent = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent) return controller.error(new TypeError("terminated", { cause: { code: "UND_ERR_SOCKET" } }));
      sent = true;
      controller.enqueue(chunk('{"days":[' + JSON.stringify(generatedDay(1)) + ','));
    },
  });
  mock.mockResolvedValueOnce(new Response(stream)).mockResolvedValueOnce(batchResponse(generatedDay(2), generatedDay(3)));
  const events = parse(await (await verifiedStream()).text());
  expect(events.filter(e => e.type === "day").map(e => e.index)).toEqual([0, 1, 2]);
  expect(events.at(-1)).toEqual({ type: "done" });
  expect(JSON.parse(JSON.parse(String(mock.mock.calls[1][1]?.body)).input).requested).toEqual(["2027-04-02", "2027-04-03"]);
});

it("shares one recovery attempt between a temporary outage and a malformed response", async () => {
  mock.mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(batchResponse(generatedDay(1), { ...generatedDay(2), date: "2027-04-09" }, generatedDay(3)));
  const events = parse(await (await verifiedStream()).text());
  expect(events.filter(e => e.type !== "progress")).toMatchObject([{ type: "day", index: 0 }, { type: "error" }]);
  expect(mock).toHaveBeenCalledTimes(2);
});

it.each([401, 403, 429])("does not regenerate after an HTTP %i rejection", async status => {
  mock.mockResolvedValueOnce(new Response(null, { status }));
  await expect(verifiedStream()).rejects.toThrow();
  expect(mock).toHaveBeenCalledTimes(1);
});
