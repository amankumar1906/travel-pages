import { expect, it, vi } from "vitest";
import { prepareBrief } from "../planning/draft-service.ts";
import { streamChat } from "../planning/chat-service.ts";
import { modelRequest, modelResponse, withWebAnswer } from "./model-excerpts.ts";

const ask = { role: "user", content: "Can we still make the pier by 13:30?" };
const call = {
  type: "function_call", name: "compare_detour", id: "item_private", call_id: "call_private",
  arguments: '{"mode":"drive","viaDay":0,"viaStop":1}',
};
const tool = {
  type: "function_call_output", call_id: "call_private",
  output: '{"status":"measured","directMinutes":13,"viaMinutes":37}',
};
const reasoning = { type: "reasoning", encrypted_content: "private-blob", summary: [{ text: "private-thought" }] };

it("shows the question, instructions, tool arguments and evidence without replay IDs or provider reasoning", () => {
  const definition = { name: "compare_detour", type: "function", description: "Compare two routes", strict: true,
    parameters: { type: "object", properties: { viaDay: { type: "integer" } } } };
  const context = { days: [{ date: "2027-04-02", stops: [{ name: "Pier", time: "13:30" }] }],
    history: [{ role: "user", text: "How far away is the pier?" }], memory: { avoid: ["No theme parks."] } };
  const excerpt = modelRequest({
    input: [{ role: "user", content: JSON.stringify(context) }, ask, reasoning, call, tool],
    tools: [definition], instructions: "Check the extra time.", headers: { "api-key": "private-key" },
    include: ["reasoning.encrypted_content"], max_output_tokens: 2048, store: false,
  });
  expect(excerpt.truncated).toBe(false);
  expect(JSON.parse(excerpt.text)).toMatchObject({
    input: [{ role: "user", content: context }, ask,
      { type: "function_call", name: "compare_detour", arguments: { mode: "drive", viaDay: 0, viaStop: 1 } },
      { type: "function_call_output", output: { status: "measured", directMinutes: 13, viaMinutes: 37 } }],
    tools: [definition], instructions: "Check the extra time.", max_output_tokens: 2048,
  });
  expect(excerpt.text).not.toMatch(/private|summary|encrypted|reasoning/);
});

it("shows structured outputs, streamed text and tool-only replies without echoing hidden provider fields", () => {
  const response = modelResponse({ status: "completed", id: "private-response",
    output: [reasoning, { type: "message", content: [
      { type: "reasoning_text", text: "private-thought" },
      { type: "output_text", text: '{"plan":null,"answer":"Which city?"}', annotations: ["private-link"] },
    ] }, call], instructions: "private-instruction", headers: { authorization: "private-key" },
  });
  expect(response.text).not.toMatch(/private|summary|encrypted|annotation/);
  expect(JSON.parse(response.text).output).toMatchObject([
    { type: "message", content: [{ type: "output_text", text: { plan: null, answer: "Which city?" } }] },
    { type: "function_call", name: "compare_detour", arguments: { viaStop: 1 } },
  ]);
  expect(modelResponse({ status: "completed", output: [call] }).text).toContain("compare_detour");
  expect(modelResponse({ status: "completed", output_text: "Yes, take the bus." }).text).toContain("Yes, take the bus.");
});

it("filters attachments, nested credentials, booking and contact details on both sides of a call", () => {
  const data = {
    answer: "The Getty", bookingText: "ticket-private", encrypted_content: "secret-private", id: "trip-private",
    image_url: "data:image/jpeg;base64,private", headers: { apiKey: "secret-private" },
    history: [{ role: "user", text: "Call +1 (555) 555-1111 or email traveler@example.org" }],
    messages: ["https://amy:pass@private.example/path?signed=private", "Bearer private-credential",
      "PNR ZD42K9", "passport # X23Y567", "My name is Some Person", "api_key=private-token",
      "Birthday 1994-04-01", "Credit card 4242 4242 4242 4242", "Meet at 17:30"],
  };
  const content = JSON.stringify(data);
  for (const { text } of [
    modelRequest({ input: content }),
    modelRequest({ input: [{ role: "user", content: [{ type: "input_text", text: content },
      { type: "input_image", image_url: "data:image/jpeg;base64,private" }] }] }),
    modelResponse({ status: "completed", output_text: content }),
    modelResponse({ status: "completed", output: [{ ...call, arguments: content }] }),
  ]) {
    expect(text).not.toMatch(/private|555|example\.org|ZD42K9|X23Y567|Some Person|1994|4242|image_url/i);
    expect(text).toContain("The Getty");
    expect(text).toContain("17:30");
  }
});

it("never forwards raw provider error details or malformed envelopes", () => {
  for (const payload of [null, "private stack trace", { error: { message: "private" } },
    { status: "failed", output_text: "private" }, { status: "private", output: [call] }]) {
    const { text } = modelResponse(payload);
    expect(text).not.toMatch(/private|compare_detour/);
    expect(JSON.parse(text).status).toMatch(/failed|unavailable/);
  }
});

it("keeps the current question and route evidence legible for a large non-ASCII itinerary", () => {
  const long = "京都の散歩".repeat(8_000);
  const input = [{ role: "user", content: JSON.stringify({ days: [{ stops: [{ name: long }] }] }) },
    ask, reasoning, call, tool];
  const request = modelRequest({ input, instructions: "Plan a trip" });
  const response = modelResponse({ status: "completed", output_text: long });
  for (const excerpt of [request, response]) {
    expect(excerpt.truncated).toBe(true);
    expect(Buffer.byteLength(excerpt.text)).toBeLessThanOrEqual(45_000);
    expect(() => JSON.parse(excerpt.text)).not.toThrow();
    expect(excerpt.text).toContain("京都");
  }
  expect(request.text).toContain(ask.content);
  expect(request.text).toContain("viaMinutes");
});

it("retains Travelbot’s actual brief and chat instructions and all tool parameter definitions", async () => {
  vi.stubEnv("AZURE_OPENAI_ENDPOINT", "https://test.invalid");
  vi.stubEnv("AZURE_OPENAI_DEPLOYMENT", "test-model");
  vi.stubEnv("AZURE_OPENAI_API_KEY", "private-key");
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (_url: URL, init: RequestInit) => {
    requests.push(String(init.body));
    const message = { type: "output_text", text: '{"plan":null,"answer":"Which dates?"}' };
    if (requests.length === 1) return Response.json({
      status: "completed", output: [{ type: "message", content: [message] }],
    });
    return new Response('data: {"type":"response.output_text.delta","delta":"Hello"}\n\n' +
      'data: {"type":"response.completed","response":{"status":"completed","output":[]}}\n\n');
  });
  try {
    const signal = new AbortController().signal;
    await prepareBrief({ task: "brief", turns: [], today: "2027-04-01", message: "LA trip" }, signal, true);
    const chat = await streamChat({
      task: "chat", days: [{ date: "2027-04-02", stops: [] }, { date: "2027-04-03", stops: [] }], message: ask.content,
      history: [], threadContext: { turns: [] },
    }, signal, true, true, true, true);
    await chat.text();
    expect(requests).toHaveLength(2);
    const [brief, sent] = requests.map(request => JSON.parse(request));
    const briefView = JSON.parse(modelRequest(brief).text);
    const chatView = JSON.parse(modelRequest(sent).text);
    expect(briefView.instructions).toEqual(brief.instructions);
    expect(briefView.text.format.name).toBe("trip_brief");
    expect(chatView.instructions).toEqual(sent.instructions);
    expect(chatView.tools).toHaveLength(11);
    for (const { name, parameters } of sent.tools) {
      expect(chatView.tools).toContainEqual(expect.objectContaining({
        name, parameters: expect.objectContaining({
          properties: parameters.properties, required: parameters.required,
        }),
      }));
    }
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it("fails closed on invalid settings and error envelopes, and uses streamed text when the message is empty", () => {
  const malformed = { headers: "private-header", token: "private-token" };
  expect(modelRequest({ input: [ask], stream: malformed, max_output_tokens: malformed,
    store: malformed, parallel_tool_calls: malformed }).text).not.toContain("private");
  expect(modelResponse({ error: { message: "private" }, output_text: "private error" }).text).not.toContain("private");
  expect(modelResponse({ status: "completed", output: [{ type: "message", content: [] }],
    output_text: "Visible answer" }).text).toContain("Visible answer");
});

it("omits likely booking references, IDs and embedded credentials even inside a nested chat string", () => {
  const input = { history: [
    "Ticket no: ZD42K9", "confirmation reference XPZC67", "Token=abc123demo", "Private code sk-test-very-secret",
    "Cookie: session=unexpected", "5e57ea39-abcd-1234-abcd-44caa1234567", "https://host.invalid/alice",
    "Plan at 13:30 on 2027-04-02", "Find a short detour.",
  ].map(text => ({ role: "user", text })) };
  const result = modelRequest({ input: JSON.stringify(input) });
  expect(result.text).not.toMatch(/ZD42K9|XPZC67|abc123demo|sk-test|unexpected|44caa|host\.invalid/);
  expect(result.text).toContain("13:30 on 2027-04-02");
  expect(result.text).toContain("Find a short detour");
});

it("keeps the question and tool names on a dense trip after several lookups", () => {
  const stop = { name: "博物館".repeat(40), address: "東京駅".repeat(40), time: "10:20" };
  const context = {
    days: Array(6).fill({ date: "2027-04-02", stops: Array(6).fill(stop) }),
    history: Array(30).fill({ role: "user", text: "Previous exchange ".repeat(60) }),
  };
  const request = modelRequest({
    input: [{ role: "user", content: JSON.stringify(context) }, ask, call, tool, call, tool, call, tool],
    tools: Array.from({ length: 10 }, (_, n) => ({ name: "lookup_" + n, description: "Check the route".repeat(15) })),
    instructions: "Check the detour. ".repeat(300),
  });
  expect(request.text.includes(ask.content)).toBe(true);
  expect(request.text.includes("viaMinutes")).toBe(true);
  expect(request.text.includes("lookup_4")).toBe(true);
  expect(Buffer.byteLength(request.text)).toBeLessThanOrEqual(45_000);
});

it("redacts searches and their replayed output even when their fields look harmless", () => {
  const call = { type: "function_call", name: "search_web", call_id: "private-id",
    arguments: JSON.stringify({ name: "Private place", query: "Private query" }) };
  const tool = { type: "function_call_output", call_id: call.call_id,
    output: JSON.stringify({ answer: "Private summary", publishers: ["example.com"] }) };
  const request = modelRequest({ input: [call, tool] });
  expect(JSON.parse(request.text).input).toEqual([
    { type: call.type, name: "search_web", arguments: "[redacted]" },
    { type: tool.type, output: "[redacted]" },
  ]);
  expect(modelResponse({ output: [call] }).text).not.toMatch(/private/i);
  expect(modelResponse({ output_text: "Private fallback" }, true).text).not.toMatch(/private/i);
});

it("shows when Travelbot was required to request a web lookup", () => {
  const choice = { type: "function", name: "search_web" };
  const tools = [{ ...choice, parameters: { properties: { query: { type: "string" } } } }];
  const request = modelRequest({ input: { query: "Private" }, tools, tool_choice: { ...choice, id: "Private" } });
  expect(JSON.parse(request.text)).toMatchObject({ tools, tool_choice: choice });
  expect(request.text).not.toContain("Private");
});

it("shows hosted search activity without retaining provider queries, action details or URLs", () => {
  const request = modelRequest({
    input: "Private rewritten query", tools: [{ type: "web_search" }], tool_choice: "required", max_tool_calls: 2,
  });
  expect(JSON.parse(request.text)).toMatchObject({
    tools: [{ type: "web_search" }], tool_choice: "required", max_tool_calls: 2,
  });
  expect(request.text).not.toContain("Private");
  const response = modelResponse({ status: "completed", output: [
    { type: "web_search_call", status: "completed", id: "private-call",
      action: { type: "search", query: "Private search", sources: [{ url: "https://private.example/path" }] } },
    { type: "web_search_call", status: "completed", action: { type: "open_page", url: "https://private.example" } },
    { type: "web_search_call", status: "private-status", action: { type: "private-action" } },
    { type: "message", content: [{ type: "output_text", text: "Private web excerpt",
      annotations: [{ type: "url_citation", url: "https://private.example", title: "Private title" }] }] },
  ] });
  expect(response.text).not.toMatch(/private|https|query|annotation/i);
  expect(JSON.parse(response.text).output.slice(0, 2)).toEqual([
    { type: "web_search_call", status: "completed", action: { type: "search" } },
    { type: "web_search_call", status: "completed", action: { type: "open_page" } },
  ]);
});

it("keeps ordinary messages and functions visible while offering native web search", () => {
  const native = { type: "web_search" };
  const fn = { type: "function", name: "compare_detour" };
  const request = modelRequest({ input: [ask], tools: [fn, { ...native, user_location: { city: "Private city" } }],
    tool_choice: { ...native, extra: "Private" }, max_tool_calls: 2 });
  expect(JSON.parse(request.text)).toMatchObject({ input: [ask], tools: [fn, native], tool_choice: native, max_tool_calls: 2 });
  expect(request.text).not.toContain("Private");
});

it("hides search arguments and web snippets on a later custom tool step", () => {
  const search = { type: "web_search_call", status: "completed", id: "Private",
    action: { type: "search", query: "Private query", sources: [{ url: "https://private.invalid/" }] } };
  const message = { type: "message", role: "assistant", content: [{ type: "output_text", text: "Private excerpt" }] };
  const request = modelRequest({ input: [ask, search, message, call, tool] });
  const response = modelResponse({ status: "completed", output: [search, message, call] });
  for (const excerpt of [request, response]) {
    expect(excerpt.text).toContain("compare_detour");
    expect(excerpt.text).toContain("web_search_call");
    expect(excerpt.text).not.toMatch(/private|https:|query/i);
  }
});

it("keeps only the displayed web answer and masks any unsafe content in it", () => {
  const call = modelResponse({ status: "completed", output: [
    { type: "web_search_call", status: "completed", action: { type: "search", query: "private-query" } },
    { type: "message", role: "user", content: "private-spoof" },
    { type: "message", role: "assistant", content: "private-excerpt" },
  ] });
  const reply = withWebAnswer(call.text, "The museum closes at 18:00.");
  expect(JSON.parse(reply.text).answer).toBe("The museum closes at 18:00.");
  expect(reply.text).not.toContain("private");
  for (const value of ["See https://private.invalid", "Email jane@private.invalid", "PNR ABC123"]) {
    const redacted = withWebAnswer(call.text, value);
    expect(JSON.parse(redacted.text).answer).toBe("[redacted]");
    expect(redacted.text).not.toContain("private");
  }
});
