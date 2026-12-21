import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { chatEventSchema } from "@itinerary/shared/chat";
import { publicQuery } from "./web-search.ts";
import { POST } from "../routes/plan.ts";

const provider = vi.fn<typeof fetch>();
const query = "Getty Center Los Angeles official hours Tuesday";
const citation = { title: "Getty Center hours", url: "https://www.getty.edu/visit/center/plan/hours.html" };
const finding = "Open 10:00 to 18:30 on Tuesday.";
const result = {
  status: "completed",
  output: [
    { type: "web_search_call", status: "completed", action: { type: "search", query } },
    { type: "message", content: [{ type: "output_text", text: finding,
      annotations: [{ type: "url_citation", ...citation }] }] },
  ],
};
const event = (item: object) => "data: " + JSON.stringify(item) + "\n\n";
function step(text: string, ...output: object[]) {
  return new Response((text ? event({ type: "response.output_text.delta", delta: text }) : "")
    + event({ type: "response.completed", response: { status: "completed", output } }));
}
function lookup(value: string | null = query) {
  return step("", { type: "function_call", status: "completed", name: "search_web",
    call_id: "web-1", arguments: JSON.stringify({ query: value }) });
}
let client = 0;
const payload = (n: number) => JSON.parse(String(provider.mock.calls[n][1]?.body));
async function chat(message = "What are the Getty Center's opening hours on Tuesday?", extra = {}, web = true) {
  const response = await POST(new Request("https://example.com/api/plan", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Travelbot-Agent": "1", "X-Travelbot-Progress": "1",
      "X-Forwarded-For": "client-" + ++client, ...(web && { "X-Travelbot-Web": "1" }) },
    body: JSON.stringify({ task: "chat", message, history: [{ role: "user", text: "Private history marker" }],
      days: [{ date: "2027-04-06", stops: [{ name: "Getty Center", address: "Los Angeles, CA" },
        { name: "Private meetup", address: "12 Secret St" }] }], ...extra }),
  }));
  expect(response.status).toBe(200);
  return (await response.text()).trim().split("\n").map(line => chatEventSchema.parse(JSON.parse(line)));
}

beforeEach(() => {
  vi.stubEnv("AZURE_OPENAI_ENDPOINT", "https://provider.invalid/");
  vi.stubEnv("AZURE_OPENAI_DEPLOYMENT", "test");
  vi.stubEnv("AZURE_OPENAI_API_KEY", "secret-key");
  vi.stubGlobal("fetch", provider);
});
afterEach(() => {
  provider.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("checks hours with Azure web search, cites the result and keeps private trip context out of search", async () => {
  provider.mockResolvedValueOnce(lookup()).mockResolvedValueOnce(Response.json(result))
    .mockResolvedValueOnce(step("Visit on Tuesday between 10:00 and 18:30."));
  const events = await chat();
  expect(events.map(item => item.type)).toEqual(["progress", "sources", "delta", "done"]);
  expect(events[0]).toEqual({ type: "progress", stage: "web" });
  expect(events[1]).toEqual({ type: "sources", sources: [citation] });
  expect(payload(0).tools).toContainEqual(expect.objectContaining({ name: "search_web" }));
  expect(payload(1)).toMatchObject({ store: false, tools: [{ type: "web_search" }], tool_choice: "required", max_tool_calls: 2 });
  expect(JSON.stringify(payload(1))).toContain(query);
  expect(JSON.stringify(payload(1))).not.toMatch(/Private history marker|Private meetup|Secret St|secret-key/);
  expect(JSON.parse(payload(2).input.at(-1).output)).toMatchObject({ status: "available", findings: finding });
  expect(payload(2).tools).not.toContainEqual(expect.objectContaining({ name: "search_web" }));
});

it("does not stream a guess if the model skips a required search for current hours", async () => {
  provider.mockResolvedValueOnce(new Response(
    event({ type: "response.output_item.added", item: { type: "message", phase: "final_answer" } }) +
    event({ type: "response.output_text.delta", delta: "Open until midnight." }) +
    event({ type: "response.completed", response: { status: "completed", output: [] } }),
  ));
  const events = await chat();
  expect(payload(0).tool_choice).toEqual({ type: "function", name: "search_web" });
  expect(JSON.stringify(events)).not.toContain("midnight");
  expect(events).toContainEqual({ type: "delta", text: expect.stringMatching(/couldn’t verify/) });
  expect(events.at(-1)).toEqual({ type: "done", change: null });
});

it.each(["failed", "no web call", "no citation", "unsafe link", "unverified", "network"])(
  "won’t pass an unsupported answer back to the agent (%s)", async cause => {
    const data = structuredClone(result);
    if (cause === "failed") data.output[0].status = "failed";
    if (cause === "no web call") data.output.shift();
    if (cause === "no citation") data.output[1].content![0].annotations = [];
    if (cause === "unsafe link") data.output[1].content![0].annotations[0].url = "javascript:alert(1)";
    if (cause === "unverified") data.output[1].content![0].text = "UNVERIFIED";
    provider.mockResolvedValueOnce(lookup()).mockResolvedValueOnce(cause === "network"
      ? new Response("internal error", { status: 503 }) : Response.json(data));
    const events = await chat();
    expect(provider).toHaveBeenCalledTimes(2);
    expect(events.map(e => e.type)).toEqual(["progress", "delta", "done"]);
    expect(events[1]).toMatchObject({ text: expect.stringMatching(/couldn’t verify/) });
    expect(events[2]).toEqual({ type: "done", change: null });
  },
);

it.each(["hotel contact jane@example.com", "guest PNR AB5C8X", "reservation code ABC123",
  "booking ID ZD42K9", "record locator ABC123", "confirmation #ZD42K9", "my phone +1 (310) 555-0100",
  "look up https://host.example/private", "home address 123 Private Street", "33.888891, -117.888888"])(
  "rejects sensitive or unsafe search terms (%s)", value => {
    expect(publicQuery(value)).toBe(false);
  },
);

it("stops before sending private terms to web search", async () => {
  const value = "booking ID ZD42K9";
  provider.mockResolvedValueOnce(lookup(value));
  const events = await chat();
  expect(provider).toHaveBeenCalledOnce();
  expect(events.map(e => e.type)).toEqual(["delta", "done"]);
  expect(JSON.stringify(events)).not.toContain(value);
});

it.each(["Do not search the web.", "Stay offline.", "Don't go online.", "Without browsing."])(
  "removes search from the available tools when asked to keep the request offline (%s)", async instruction => {
    provider.mockResolvedValueOnce(step("I can't verify that without checking.", { type: "message" }));
    await chat(instruction + " What are the opening hours?");
    expect(payload(0).tools).not.toContainEqual(expect.objectContaining({ name: "search_web" }));
    expect(payload(0).tool_choice).toBeUndefined();
  },
);

it("leaves the booking channel and tabs without citation support unchanged", async () => {
  provider.mockResolvedValueOnce(step("UNCLEAR")).mockResolvedValueOnce(step("Please verify with the venue."));
  await chat("Read the ticket", { bookingText: "Passenger: Jane. PNR ABCXYZ" });
  await chat(undefined, {}, false);
  for (const n of [0, 1]) {
    expect(payload(n).tools).not.toContainEqual(expect.objectContaining({ name: "search_web" }));
    expect(payload(n).tools).not.toContainEqual(expect.objectContaining({ type: "web_search" }));
  }
});

it.each(["Is the Getty Center open?", "How much does admission to the Getty cost?", "How much are tickets for the Getty Center?"])(
  "requires evidence for a direct question (%s)", async message => {
    provider.mockResolvedValueOnce(step("A guess."));
    const events = await chat(message);
    expect(payload(0).tool_choice).toEqual({ type: "function", name: "search_web" });
    expect(JSON.stringify(events)).not.toContain("A guess.");
  },
);

it("does not force a search for a hypothetical closure or an ordinary itinerary edit", async () => {
  for (const message of ["What if the Getty Center is closed on Tuesday?", "Move lunch to 12:30."]) {
    provider.mockResolvedValueOnce(step("Let's consider it."));
    await chat(message);
    expect(payload(provider.mock.calls.length - 1).tool_choice).toBeUndefined();
  }
});

it("enforces the single search limit even if the agent calls the tool again", async () => {
  provider.mockResolvedValueOnce(lookup()).mockResolvedValueOnce(Response.json(result))
    .mockResolvedValueOnce(step("", { type: "function_call", status: "completed", name: "search_web",
      call_id: "web-2", arguments: JSON.stringify({ query: "second search" }) }));
  const events = await chat();
  expect(provider).toHaveBeenCalledTimes(3);
  expect(events.filter(e => e.type === "sources")).toHaveLength(1);
  expect(events.at(-1)).toEqual({ type: "done", change: null });
});
