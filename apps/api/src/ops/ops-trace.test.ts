import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { opsDetailsSchema, opsEventSchema, type OpsDetails, type OpsEvent } from "@itinerary/schema";
import { POST } from "../routes/plan.ts";
import { requestAzure } from "../planning/plan-service.ts";
import { modelJson, startMapCall, startWebLookup, traceOutput, traceRequest, traceStep } from "./ops-trace.ts";

const pending: Array<() => Promise<void>> = [];
const records: OpsEvent[] = [];
const samples: OpsDetails[] = [];
vi.mock("./ops-sink.ts", () => ({
  afterResponse(fn: (sink: { event: (e: OpsEvent) => void; details: (d: OpsDetails) => void }) => Promise<void>) {
    pending.push(() => fn({
      event(value) { records.push(opsEventSchema.parse(value)); },
      details(value) { samples.push(opsDetailsSchema.parse(value)); },
    }));
  },
}));

const azure = vi.fn<typeof fetch>();
const token = "secret-ops-key-never-include";
let client = 1;
const brief = { task: "brief", today: "2026-12-20", turns: [], message: "Private trip to LA" };
const plan = {
  title: "Private weekend", start: "2026-12-25", end: "2026-12-26", cover: "coast",
  preferences: "Private plans", headings: ["Private A", "Private B"],
};
const chat = {
  task: "chat", message: "Private question", history: [],
  days: [{ date: "2026-12-25", stops: [
    { name: "Private starting point", pin: { lat: 34.036, lon: -118.54, source: "auto" } },
    { name: "Private ending point", pin: { lat: 34.01, lon: -118.497, source: "auto" } },
  ] }],
};
const sse = (...events: object[]) => new Response(events.map(e => "data: " + JSON.stringify(e) + "\n\n").join(""));
const completed = (...output: object[]) => ({ type: "response.completed", response: { status: "completed", output } });
const delta = (delta: string) => ({ type: "response.output_text.delta", delta });
const post = (body: object, extra: Record<string, string> = {}) => POST(new Request("https://test.invalid/api/plan", {
  method: "POST", body: JSON.stringify(body),
  headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113." + client++,
    accept: "application/x-ndjson", "x-travelbot-agent": "1", ...extra },
}));

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("OPS_TOKEN", token);
  vi.stubEnv("AZURE_OPENAI_ENDPOINT", "https://private.invalid");
  vi.stubEnv("AZURE_OPENAI_DEPLOYMENT", "test");
  vi.stubEnv("AZURE_OPENAI_API_KEY", "secret-model-key");
  vi.stubEnv("AZURE_MAPS_KEY", "secret-map-key");
  vi.stubGlobal("fetch", azure.mockReset());
});

afterEach(() => {
  pending.length = records.length = samples.length = 0;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("grades streamed and JSON outlines once, after delivery, with no payload in the trace", async () => {
  const outline = JSON.stringify({ plan, answer: "Private response" });
  azure.mockResolvedValueOnce(sse(delta(outline), completed())).mockResolvedValueOnce(Response.json({
    status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: outline }] }],
  }));
  const stream = await post(brief);
  const json = await post(brief, { accept: "application/json" });
  expect(await json.json()).toEqual({ answer: "Private response", plan });
  expect(await stream.text()).toContain("Private response");
  expect(records).toHaveLength(0);
  await Promise.all(pending.map(cb => cb()));
  expect(records).toHaveLength(2);
  expect(records[0].id).toBe(stream.headers.get("x-trace-id"));
  expect(records[1].id).toBe(json.headers.get("x-trace-id"));
  expect(records[0].id).not.toBe(records[1].id);
  for (const event of records) {
    expect(event).toMatchObject({ task: "brief", outcome: "ok", issue: "none", modelCalls: 1, days: 2,
      spans: [{ kind: "model", ok: true }],
      evaluations: expect.arrayContaining([{ check: "dates", pass: true }, { check: "outline", pass: true }]),
    });
  }
  expect(JSON.stringify(records)).not.toMatch(/Private|secret|203\.0\.113|invalid/i);
});

it("isolates overlapping requests and accounts for a failed Maps lookup followed by a useful answer", async () => {
  const route = { type: "function_call", name: "calculate_route", call_id: "private-call", status: "completed",
    arguments: JSON.stringify({ fromDay: 0, fromStop: 0, toDay: 0, toStop: 1, mode: "drive" }) };
  azure.mockResolvedValueOnce(sse(completed(route))).mockResolvedValueOnce(sse({ type: "response.failed" }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(sse(delta("Private fallback answer"), completed()));
  const [response, failed] = await Promise.all([post(chat), post(brief)]);
  expect(await response.text()).toContain("Private fallback");
  expect(await failed.text()).toContain('"type":"error"');
  await Promise.all(pending.map(cb => cb()));
  expect(records.find(e => e.task === "chat")).toMatchObject({
    status: 200, issue: "none", outcome: "ok", tools: 1, modelCalls: 2, mapsCalls: 1,
    spans: [{ kind: "model", ok: true }, { kind: "route", ok: false }, { kind: "model", ok: true }],
  });
  expect(records.find(e => e.task === "brief")).toMatchObject({
    status: 200, outcome: "failed", issue: "upstream", tools: 0, modelCalls: 1, mapsCalls: 0,
    spans: [{ kind: "model", ok: false }],
  });
  expect(JSON.stringify(records)).not.toMatch(/private|34\.036|118\.54|secret/i);
});

it("counts terminal stream errors as failures even when a client cancels after receiving them", async () => {
  azure.mockResolvedValueOnce(sse(delta("Private malformed outline"), completed()))
    .mockResolvedValueOnce(sse(delta("Private malformed retry"), completed()));
  const stream = await post(brief);
  const reader = stream.body!.getReader();
  await reader.read();
  const terminal = await reader.read();
  expect(new TextDecoder().decode(terminal.value)).toContain('"type":"error"');
  await reader.cancel();
  await pending[0]();
  expect(records[0]).toMatchObject({ status: 200, outcome: "failed", issue: "incomplete", modelCalls: 2, repairs: 1 });
});

it("preserves cancellation and labels a stopped brief separately from errors", async () => {
  azure.mockResolvedValueOnce(new Response(new ReadableStream()));
  const stream = await post(brief);
  const reader = stream.body!.getReader();
  await reader.read();
  await reader.cancel();
  expect(azure.mock.calls[0][1]?.signal?.aborted).toBe(true);
  await pending[0]();
  expect(records[0]).toMatchObject({ status: 200, outcome: "cancelled", issue: "cancelled" });
});

it("keeps a client disconnect distinct from an upstream failure caused by the disconnect", async () => {
  const controller = new AbortController();
  const request = new Request("https://test.invalid/api/plan", { signal: controller.signal });
  await traceRequest(request, "brief", brief, async () => {
    controller.abort();
    traceOutput({ type: "error", message: "Private detail" });
    return new Response(null, { headers: { "content-type": "application/x-ndjson" } });
  });
  await pending[0]();
  expect(records[0]).toMatchObject({ outcome: "cancelled", issue: "cancelled" });
});

it("identifies a throttled booking without retaining ticket text or a provider error", async () => {
  azure.mockResolvedValueOnce(new Response("Private provider message", { status: 429 }));
  const response = await post({ ...chat, bookingText: "PNR 123ABC" });
  await response.text();
  await pending[0]();
  expect(records[0]).toMatchObject({ task: "booking", status: 422, outcome: "limited", issue: "quota",
    modelCalls: 1, tools: 0, spans: [{ kind: "model", ok: false }] });
  expect(JSON.stringify(records[0])).not.toMatch(/private|secret|123ABC/i);
});

it("bounds spans but retains exact call counts and allows only authenticated synthetic requests to opt out", async () => {
  const run = (value: string) => {
    const request = new Request("https://test.invalid/api/places", { headers: { "X-Ops-Synthetic": value } });
    return traceRequest(request, "places", {}, async () => {
      await traceStep("verify", async () => {
        for (let i = 0; i < 100; i++) startMapCall("geocode", request.signal)(true);
      });
      return Response.json({});
    });
  };
  await run(token);
  await run("wrong-key");
  expect(pending).toHaveLength(1);
  await pending[0]();
  expect(records[0].mapsCalls).toBe(100);
  expect(records[0].spans).toHaveLength(64);
  expect(records[0].spans[0]).toMatchObject({ kind: "verify", ok: true });
});

const recall = {
  ...chat, message: "What are my food preferences?",
  threadContext: { turns: Array.from({ length: 30 }, (_, i) => ({
    question: i ? "Public question " + i : "Our group is vegetarian.",
    answer: "Private assistant text " + i,
  })) },
};
it("condenses a trip before answering, passes only the recap and recent pairs to chat, and redacts the trace", async () => {
  const summary = { preferences: ["Our group is vegetarian."], decisions: [], avoid: [], constraints: [] };
  azure.mockResolvedValueOnce(Response.json({ status: "completed", output: [
    { type: "message", content: [{ type: "output_text", text: JSON.stringify({ ...summary, remove: [] }) }] },
  ] })).mockResolvedValueOnce(sse(delta("Vegetarian"), completed()));
  const result = await post(recall);
  const events = (await result.text()).trim().split("\n").map(line => JSON.parse(line));
  expect(events.at(-1)).toMatchObject({ type: "done", change: null, memory: { summary, covered: 20 } });
  const inputs = azure.mock.calls.map(([, options]) => JSON.parse(String(options?.body)).input);
  expect(inputs[0]).not.toMatch(/Private assistant|203\.0|Public question 20/);
  const packed = JSON.parse(inputs[1][0].content);
  expect(packed.memory).toEqual(summary);
  expect(packed.history).toHaveLength(20);
  expect(packed.history[0].text).toBe("Public question 20");
  expect(inputs[1].at(-1).content).toBe(recall.message);
  await pending[0]();
  expect(records[0]).toMatchObject({ outcome: "ok", modelCalls: 2, historyEntries: 20,
    memoryUsed: true, foldedTurns: 20, evaluations: expect.arrayContaining([{ check: "memory", pass: true }]) });
  expect(records[0].historyTokens).toBeGreaterThan(0);
  expect(JSON.stringify(records[0])).not.toMatch(/vegetarian|assistant|question|203\.0/i);
});

it("keeps recent context, skips the checkpoint and records a failed memory check on a bad summary", async () => {
  azure.mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(sse(delta("Hello"), completed()));
  const reply = await post(recall);
  expect(await reply.text()).toContain('"type":"done","change":null}');
  await pending[0]();
  expect(records[0]).toMatchObject({ outcome: "ok", memoryUsed: false, historyEntries: 30,
    foldedTurns: 0, evaluations: expect.arrayContaining([{ check: "memory", pass: false }]) });
});

it.each([true, false])("records the source check separately from HTTP success, citations = %s", async cited => {
  const query = "Getty Center visiting hours";
  const source = { type: "url_citation", url: "https://www.getty.edu/visit/", title: "Untrusted title" };
  const result = { type: "web_search_call", status: "completed", id: "search-id", action: { type: "search", query } };
  const answer = "Visit between 10:00 and 16:00.";
  azure.mockResolvedValueOnce(sse(
    { type: "response.web_search_call.in_progress", item_id: result.id },
    { type: "response.web_search_call.completed", item_id: result.id },
    { type: "response.web_search_call.in_progress", item_id: "second-action" },
    delta(answer),
    completed(result, { ...result, id: "second-action", action: { type: "open_page", url: source.url } },
      { type: "message", content: [{ type: "output_text", text: answer, annotations: cited ? [source] : [] }] }),
  ));
  const response = await post(chat, { "x-travelbot-web": "1" });
  const body = await response.text();
  expect(body.includes(source.url)).toBe(cited);
  await pending[0]();
  expect(records[0]).toMatchObject({
    status: 200, outcome: "ok", tools: 1, modelCalls: 1, mapsCalls: 0,
    webOutcome: cited ? "cited" : "uncited",
    spans: [{ kind: "model", ok: true }, { kind: "web", ok: true }],
    evaluations: expect.arrayContaining([{ check: "sources", pass: cited }, { check: "budget", pass: true }]),
  });
  expect(records[0].webSources).toBe(Number(cited));
  expect(samples[0].calls).toHaveLength(1);
  const first = samples[0].calls[0];
  expect(first.request).toContain(chat.message);
  expect(first.response).toContain("web_search_call");
  expect(first.response).toContain("open_page");
  const shown = body.trim().split("\n").map(line => JSON.parse(line))
    .filter(item => item.type === "delta").map(item => item.text).join("");
  expect(shown).toContain(answer);
  if (!cited) expect(shown).not.toBe(answer);
  expect(JSON.parse(first.response).answer).toBe(shown);
  expect(JSON.stringify(records)).not.toContain(answer);
  expect(JSON.stringify([samples, records])).not.toMatch(/getty|untrusted title|external text|search-id/i);
});

it("marks a skipped required lookup as a failed source check and suppresses its unverified text", async () => {
  azure.mockResolvedValueOnce(sse(delta("Unverified guess"), completed()));
  const response = await post({ ...chat, message: "What are the opening hours?" },
    { "x-travelbot-web": "1" });
  expect(await response.text()).not.toContain("Unverified guess");
  await pending[0]();
  expect(records[0]).toMatchObject({
    status: 200, modelCalls: 1, webSources: 0, webOutcome: "skipped",
    evaluations: expect.arrayContaining([{ check: "sources", pass: false }]),
  });
  expect(samples[0].calls[0].response).not.toContain("Unverified guess");
});

it.each(["failed", "invalid", "empty", "placeholder"] as const)("records a %s web outcome without storing rejected text", async outcome => {
  const request = new Request("https://test.invalid/api/plan");
  const rejected = "Rejected provider answer";
  azure.mockResolvedValueOnce(Response.json({ status: "completed", output: [
    { type: "web_search_call", status: outcome === "failed" ? "failed" : "completed" },
    { type: "message", content: [{ type: "output_text", text: rejected }] },
  ] }));
  await traceRequest(request, "chat", chat, async () => {
    const response = await requestAzure({ input: "Check hours" }, request.signal);
    const finish = startWebLookup();
    await modelJson(response);
    finish(outcome, rejected);
    return Response.json({});
  });
  await pending[0]();
  expect(records[0]).toMatchObject({
    webOutcome: outcome, webSources: 0,
    evaluations: expect.arrayContaining([{ check: "sources", pass: false }]),
  });
  expect(samples[0].calls[0].response).toContain("web_search_call");
  expect(JSON.stringify([records, samples])).not.toContain(rejected);
});

it("tracks a completed search followed by a place lookup without treating it as a web answer", async () => {
  const request = new Request("https://test.invalid/api/plan");
  azure.mockResolvedValueOnce(Response.json({ status: "completed", output: [
    { type: "web_search_call", status: "completed", action: { type: "search", query: "Private query" } },
    { type: "function_call", name: "locate_place", arguments: "{}", call_id: "private-call" },
  ] }));
  await traceRequest(request, "chat", chat, async () => {
    const response = await requestAzure({ input: "Suggest a nearby stop" }, request.signal);
    const finish = startWebLookup();
    await modelJson(response);
    finish("continued", "Unpublished answer");
    return Response.json({});
  });
  await pending[0]();
  expect(records[0]).toMatchObject({
    webOutcome: "continued", webSources: 0,
    spans: [{ kind: "model", ok: true }, { kind: "web", ok: true }],
    evaluations: [{ check: "budget", pass: true }],
  });
  expect(samples[0].calls[0].response).toContain("locate_place");
  expect(JSON.stringify([records, samples])).not.toMatch(/Private query|private-call|Unpublished answer/);
});

it("captures tool and answer calls on the first signed-out chat while keeping text out of the snapshot", async () => {
  const route = { type: "function_call", name: "calculate_route", call_id: "opaque-call", status: "completed",
    arguments: JSON.stringify({ fromDay: 0, fromStop: 0, toDay: 0, toStop: 1, mode: "drive" }) };
  azure.mockResolvedValueOnce(sse(completed(route)))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(sse(delta("We could"), delta(" walk."), { type: "response.completed",
      response: { status: "completed", model: "example-123", output: [],
        usage: { input_tokens: 445, output_tokens: 82, input_tokens_details: { cached_tokens: 123 } } } }));
  const response = await post(chat, { "x-travelbot-web": "1" });
  expect(await response.text()).toContain("walk");
  await pending[0]();
  expect(samples).toHaveLength(1);
  expect(samples[0]).toMatchObject({ source: "operator", id: records[0].id, calls: [
    { index: 1, status: "completed", request: expect.stringContaining(chat.message),
      response: expect.stringContaining("calculate_route") },
    { index: 2, status: "completed", model: "example-123", request: expect.stringContaining("function_call_output"),
      response: expect.stringContaining("We could walk."), inputTokens: 445, outputTokens: 82, cachedTokens: 123 },
  ] });
  expect(JSON.stringify(samples)).not.toMatch(/never-include|secret-model-key|opaque-call/);
  expect(records[0].spans.filter(s => s.kind === "model").map(s => s.call)).toEqual([1, 2]);
  expect(records[0].capture).toBe("operator");
  expect(JSON.stringify(records)).not.toMatch(/walk|Private|calculate_route/);
});

it("reports the final model count in authenticated evaluation chat only", async () => {
  for (const synthetic of [false, true]) {
    azure.mockResolvedValueOnce(sse(delta("Hello"), completed()));
    const response = await post(chat, { "x-ops-synthetic": synthetic ? token : "wrong" });
    const last = JSON.parse((await response.text()).trim().split("\n").at(-1)!);
    expect(last.type).toBe("done");
    expect(last.modelCalls).toBe(synthetic ? 1 : undefined);
  }
});

it("keeps bookings and opted-out requests out of the detail store", async () => {
  for (const [body, headers] of [
    [{ ...chat, bookingText: "PNR demo-ticket" }, {}],
    [{ ...chat, image: "data:image/jpeg;base64,/9j//9k=" }, {}],
    [chat, { cookie: "tp-capture=off" }], [chat, { cookie: "other=1; tp-capture=off; more=1" }],
  ] as [object, Record<string,string>][]) {
    azure.mockResolvedValueOnce(sse(delta("Sample answer"), completed()));
    await (await post(body, headers)).text();
  }
  await Promise.all(pending.map(fn => fn()));
  expect(records).toHaveLength(4);
  expect(records.every(e => !e.capture)).toBe(true);
  expect(samples).toHaveLength(0);
});

it("keeps evaluation payloads accessible by trace ID but separate from production counters", async () => {
  const output = JSON.stringify({ plan, answer: "Weekend plan" });
  azure.mockResolvedValueOnce(Response.json({ status: "completed",
    output: [{ type: "message", content: [{ type: "output_text", text: output }] }] }));
  const result = await post(brief, { "x-ops-synthetic": token, accept: "application/json" });
  await result.json();
  await Promise.all(pending.map(fn => fn()));
  expect(records).toHaveLength(0);
  expect(samples).toHaveLength(1);
  expect(samples[0]).toMatchObject({ id: result.headers.get("x-trace-id"), source: "evaluation",
    calls: [{ request: expect.stringContaining("Private trip to LA"), response: expect.stringContaining("Weekend plan") }] });
});

it("preserves start order for concurrent calls and hides error bodies when a retry fails", async () => {
  const request = new Request("https://test.invalid/api/plan");
  const reply = (text: string) => Response.json({ status: "completed", output_text: text });
  azure.mockResolvedValueOnce(reply("First day")).mockResolvedValueOnce(reply("Second day"))
    .mockResolvedValueOnce(new Response("secret provider details", { status: 429 }));
  await traceRequest(request, "draft", { plan, from: 0 }, async () => {
    const first = await requestAzure({ input: "Morning", instructions: "Draft" }, request.signal);
    const second = await requestAzure({ input: "Afternoon", instructions: "Draft" }, request.signal);
    await modelJson(second);
    await modelJson(first);
    await expect(requestAzure({ input: "Evening" }, request.signal)).rejects.toThrow();
    return Response.json({});
  });
  await pending[0]();
  expect(samples[0]?.calls).toMatchObject([
    { index: 1, request: expect.stringContaining("Morning"), response: expect.stringContaining("First day") },
    { index: 2, request: expect.stringContaining("Afternoon"), response: expect.stringContaining("Second day") },
    { index: 3, request: expect.stringContaining("Evening"), status: "failed" },
  ]);
  expect(JSON.stringify(samples)).not.toContain("secret provider details");
});

it("counts a corrected single-night proposal in the same trace without logging the hotel", async () => {
  vi.stubEnv("AZURE_MAPS_KEY", "");
  const place = { name: "Example hotel", address: "Colaba, Mumbai" };
  const stay = (id: string, checkOut: string) => sse(completed({
    type: "function_call", name: "set_stay", call_id: id, status: "completed",
    arguments: JSON.stringify({ ...place, checkIn: "2026-12-27", checkOut }),
  }));
  azure.mockResolvedValueOnce(stay("one", "2026-12-28")).mockResolvedValueOnce(stay("both", "2026-12-29"));
  const response = await post({
    ...chat, message: "Add the hotel for all days",
    days: [27, 28, 29].map(d => ({ date: "2026-12-" + d, stops: [] })),
  }, { "x-travelbot-stays": "1" });
  expect(await response.text()).toContain('"toDay":2');
  await Promise.all(pending.map(cb => cb()));
  expect(records).toHaveLength(1);
  expect(records[0]).toMatchObject({
    modelCalls: 2, repairs: 1, proposal: true,
    evaluations: expect.arrayContaining([{ check: "target", pass: true }, { check: "grounding", pass: false }]),
  });
  expect(JSON.stringify(records)).not.toMatch(/Example hotel|Colaba|Mumbai/);
});
