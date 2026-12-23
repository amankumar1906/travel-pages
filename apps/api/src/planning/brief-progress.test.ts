import { afterEach, expect, it, vi } from "vitest";
import { POST } from "../routes/plan.ts";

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

it("normalizes cosmetic brief issues before returning the plan", async () => {
  const { feed, response } = await openStream();
  const commitments = [{ name: "Breakfast", time: "9:00", date: plan.start, visitMinutes: 30 }];
  feed.enqueue(encode(delta(JSON.stringify({ plan: { ...plan, preferences: " ", commitments }, answer: "" }))));
  feed.enqueue(encode(complete));
  const last = JSON.parse((await response.text()).trim().split("\n").at(-1)!);
  expect(last).toMatchObject({ type: "done", result: { plan: { preferences: plan.title, commitments: [{ time: "09:00" }] } } });
  expect(last.result.answer.trim()).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("retries one invalid outline using the original inputs, never the broken answer", async () => {
  const { feed, response } = await openStream();
  vi.mocked(fetch).mockResolvedValueOnce(new Response(new Blob([encode(delta(JSON.stringify(result))), encode(complete)])));
  feed.enqueue(encode(delta(JSON.stringify({ ...result, plan: { ...plan, headings: ["BROKEN"] } }))));
  feed.enqueue(encode(complete));
  const last = JSON.parse((await response.text()).trim().split("\n").at(-1)!);
  expect(last).toEqual({ type: "done", result });
  expect(fetch).toHaveBeenCalledTimes(2);
  const second = JSON.parse(String(vi.mocked(fetch).mock.calls[1][1]?.body));
  expect(JSON.parse(second.input).message).toBe(message);
  expect(second.input).not.toContain("BROKEN");
});

it("recovers from a temporary server error while streaming the brief", async () => {
  const { feed, response } = await openStream();
  vi.mocked(fetch).mockResolvedValueOnce(new Response(new Blob([encode(delta(JSON.stringify(result))), encode(complete)])));
  feed.enqueue(encode({ type: "response.failed", response: { error: { code: "server_error" } } }));
  const output = (await response.text()).trim().split("\n").map(line => JSON.parse(line));
  expect(output.at(-1)).toEqual({ type: "done", result });
  expect(fetch).toHaveBeenCalledTimes(2);
});
