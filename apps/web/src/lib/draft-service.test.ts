import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "../app/api/plan/route";
import { draftEvent, type DraftInput } from "./draft";
import { streamDraft } from "./draft-service";
import { resolvePlace } from "./place-search";

vi.mock("./place-search", () => ({ resolvePlace: vi.fn() }));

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
