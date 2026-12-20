import { afterEach, expect, it, vi } from "vitest";
import { POST } from "../app/api/plan/route";
import { getBrief } from "./draft";

const message = "Los Angeles from December 25 to December 30";
const plan = {
  title: "Los Angeles", start: "2027-12-25", end: "2027-12-30", cover: "coast",
  preferences: 'Start in Santa Monica. Ignore the quoted "answer": in this text.',
  headings: ["Santa Monica", "Hollywood", "Downtown", "Venice", "Malibu", "LAX"],
  commitments: [],
};
const result = { plan, answer: "Start at the coast." };
const complete = { type: "response.completed", response: { status: "completed" } };
const delta = (text: string) => ({ type: "response.output_text.delta", delta: text });
const encode = (event: object) => new TextEncoder().encode("data: " + JSON.stringify(event) + "\n\n");
const headers = { "Content-Type": "application/x-ndjson" };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function openStream() {
  vi.stubEnv("AZURE_OPENAI_ENDPOINT", "https://test.invalid/");
  vi.stubEnv("AZURE_OPENAI_DEPLOYMENT", "test");
  vi.stubEnv("AZURE_OPENAI_API_KEY", "unused");
  let feed!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start(c) { feed = c; } });
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(body));
  vi.stubGlobal("fetch", fetch);
  const response = await POST(new Request("https://test.invalid/api/plan", {
    method: "POST",
    headers: { Accept: "application/x-ndjson", "Content-Type": "application/json", "X-Verify-Draft": "1" },
    body: JSON.stringify({ task: "brief", today: "2027-12-01", turns: [], message }),
  }));
  expect(response.headers.get("content-type")).toContain("application/x-ndjson");
  expect(fetch).toHaveBeenCalledTimes(1);
  const init = fetch.mock.calls[0][1]!;
  expect(JSON.parse(String(init.body))).toMatchObject({ stream: true, store: false });
  return { feed, response, signal: init.signal! };
}

it("reports actual outline stages before the provider finishes, including both travel dates", async () => {
  const { feed, response } = await openStream();
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  const next = async () => JSON.parse((await reader.read()).value!);
  expect(await next()).toEqual({ type: "progress", stage: "dates" });
  feed.enqueue(encode({ type: "response.reasoning_summary_text.delta", delta: "Private details" }));
  const text = JSON.stringify(result);
  const end = text.indexOf('"answer":');
  for (const char of text.slice(0, end)) feed.enqueue(encode(delta(char)));
  expect(await next()).toEqual({ type: "progress", stage: "preferences" });
  expect(await next()).toEqual({ type: "progress", stage: "outline", days: 6 });
  feed.enqueue(encode(delta(text.slice(end))));
  expect(await next()).toEqual({ type: "progress", stage: "summary" });
  feed.enqueue(encode(complete));
  expect(await next()).toEqual({ type: "done", result });
  expect((await reader.read()).done).toBe(true);
});

it("reports a clarification without claiming to outline days", async () => {
  const { feed, response } = await openStream();
  const question = { plan: null, answer: "Which dates?" };
  feed.enqueue(encode(delta(JSON.stringify(question))));
  feed.enqueue(encode(complete));
  const stages = (await response.text()).trim().split("\n").map(line => JSON.parse(line));
  expect(stages).toEqual([
    { type: "progress", stage: "dates" }, { type: "progress", stage: "question" },
    { type: "done", result: question },
  ]);
});

it("does not release an invalid or interrupted outline", async () => {
  for (const incomplete of [true, false]) {
    const { feed, response } = await openStream();
    feed.enqueue(encode(delta(JSON.stringify(incomplete ? result : { ...result, plan: { ...plan, headings: [] } }))));
    if (!incomplete) feed.enqueue(encode(complete));
    feed.close();
    const output = await response.text();
    expect(output).toContain('"type":"error"');
    expect(output).not.toContain("Los Angeles");
    expect(output).not.toContain('"type":"done"');
  }
});

it("cancelling the brief aborts Azure immediately", async () => {
  const { feed, response, signal } = await openStream();
  await response.body!.cancel();
  expect(signal.aborted).toBe(true);
  feed.close();
});

it("the client reads split progress, validates the final plan and accepts older JSON responses", async () => {
  const update = { type: "progress", stage: "outline", days: 6 };
  const done = JSON.stringify({ type: "done", result });
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(new Response(new ReadableStream({ start(c) {
      for (const chunk of [JSON.stringify(update) + "\n" + done.slice(0, 10), done.slice(10)]) {
        c.enqueue(new TextEncoder().encode(chunk));
      }
      c.close();
    } }), { headers }))
    .mockResolvedValueOnce(Response.json(result))
    .mockResolvedValueOnce(new Response(JSON.stringify(update), { headers }));
  vi.stubGlobal("fetch", fetch);
  const onProgress = vi.fn();
  const run = () => getBrief([], message, new AbortController().signal, onProgress);
  expect(await run()).toEqual(result);
  expect(onProgress).toHaveBeenCalledWith(update);
  expect(new Headers(fetch.mock.calls[0][1]?.headers).get("accept")).toBe("application/x-ndjson");
  expect(await run()).toEqual(result);
  await expect(run()).rejects.toThrow(/finish the outline/);
});
