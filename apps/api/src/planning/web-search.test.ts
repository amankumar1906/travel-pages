import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { chatEventSchema } from "@itinerary/shared/chat";
import { requiresWeb, webAnswer } from "./web-search.ts";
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
function searched(data = result) {
  return new Response(event({ type: "response.output_item.added", item: { type: "web_search_call" } }) +
    event({ type: "response.web_search_call.in_progress" }) +
    event({ type: "response.web_search_call.searching" }) +
    event({ type: "response.output_item.added", item: { type: "message", phase: "final_answer" } }) +
    event({ type: "response.output_text.delta", delta: "Unverified draft." }) +
    event({ type: "response.completed", response: data }));
}
let client = 0;
const payload = (n: number) => JSON.parse(String(provider.mock.calls[n][1]?.body));
async function chat(message = "What are the Getty Center's opening hours on Tuesday?", extra = {}, web = true) {
  // Each synthetic request has its own rate-limit window.
  vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000 + client * 60_000);
  const response = await POST(new Request("https://example.com/api/plan", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Travelbot-Agent": "1", "X-Travelbot-Progress": "1",
      "X-Forwarded-For": "client-" + ++client, ...(web && { "X-Travelbot-Web": "1" }) },
    body: JSON.stringify({ task: "chat", message, history: [],
      days: [{ date: "2027-04-06", stops: [{ name: "Getty Center", address: "Los Angeles, CA" }] }], ...extra }),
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
  vi.restoreAllMocks();
  provider.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("checks hours, cites the source and finishes within one streamed model request", async () => {
  const data = structuredClone(result);
  data.output[1].content![0].text += " ([getty.edu](" + citation.url + "))";
  provider.mockResolvedValueOnce(searched(data));
  const events = await chat();
  expect(provider).toHaveBeenCalledOnce();
  expect(events).toEqual([
    { type: "progress", stage: "web" }, { type: "sources", sources: [citation] },
    { type: "delta", text: finding }, { type: "done", change: null },
  ]);
  expect(payload(0)).toMatchObject({ store: false, stream: true, tool_choice: { type: "web_search" }, max_tool_calls: 2 });
  expect(payload(0).tools).toContainEqual({ type: "web_search" });
  expect(payload(0).tools).toContainEqual(expect.objectContaining({ name: "check_weather" }));
  expect(payload(0).tools).not.toContainEqual(expect.objectContaining({ name: "search_web" }));
});

it("recognizes optional hosted lookups from completed output, deduplicating two actions and citations", async () => {
  const [search, answer] = structuredClone(result.output);
  answer.content![0].annotations.push(answer.content![0].annotations[0]);
  provider.mockResolvedValueOnce(step("Draft", search, search, answer));
  const events = await chat("Do I need to reserve a ticket for that one?");
  expect(payload(0).tool_choice).toBeUndefined();
  expect(events.filter(e => e.type === "progress")).toHaveLength(1);
  expect(events).toContainEqual({ type: "sources", sources: [citation] });
  expect(events).toContainEqual({ type: "delta", text: finding });
  expect(provider).toHaveBeenCalledOnce();
});

it("does not stream a guess if the model skips a required search for current hours", async () => {
  provider.mockResolvedValueOnce(new Response(
    event({ type: "response.output_item.added", item: { type: "message", phase: "final_answer" } }) +
    event({ type: "response.output_text.delta", delta: "Open until midnight." }) +
    event({ type: "response.completed", response: { status: "completed", output: [] } }),
  ));
  const events = await chat();
  expect(payload(0).tool_choice).toEqual({ type: "web_search" });
  expect(JSON.stringify(events)).not.toContain("midnight");
  expect(events).toContainEqual({ type: "delta", text: expect.stringMatching(/couldn’t verify/) });
  expect(events.at(-1)).toEqual({ type: "done", change: null });
});

it.each(["failed", "no web call", "unverified", "over budget"])(
  "rejects incomplete searches and provider placeholders (%s)", async cause => {
    const data = structuredClone(result);
    if (cause === "failed") data.output[0].status = "failed";
    if (cause === "no web call") data.output.shift();
    if (cause === "unverified") data.output[1].content![0].text = "UNVERIFIED";
    if (cause === "over budget") data.output.unshift(data.output[0], data.output[0]);
    provider.mockResolvedValueOnce(searched(data));
    const events = await chat();
    expect(provider).toHaveBeenCalledOnce();
    expect(events.map(e => e.type)).toEqual(["progress", "delta", "done"]);
    expect(events[1]).toMatchObject({ text: expect.stringMatching(/couldn’t verify/) });
    expect(events[2]).toEqual({ type: "done", change: null });
  },
);

it("does not ask the model for a guess after a failed required web request", async () => {
  provider.mockResolvedValueOnce(new Response("upstream error", { status: 503 }));
  expect(await chat()).toEqual([
    { type: "delta", text: expect.stringMatching(/couldn’t verify/) }, { type: "done", change: null },
  ]);
  expect(provider).toHaveBeenCalledOnce();
});

it("keeps search off when the prompt or retained context includes private details", async () => {
  for (const [message, history] of [
    ["Check my booking ID ZD42K9.", "Hello"], ["What are the opening hours?", "My PNR is ZD42K9."],
  ]) {
    provider.mockResolvedValueOnce(step("I can’t use the web for this question."));
    await chat(message, { history: [{ role: "user", text: history }] });
    const body = payload(provider.mock.calls.length - 1);
    expect(body.tools).not.toContainEqual({ type: "web_search" });
    expect(body.tool_choice).toBeUndefined();
  }
});

it.each(["Do not search the web.", "Stay offline.", "Don't go online.", "Without browsing."])(
  "removes search from the available tools when asked to keep the request offline (%s)", async instruction => {
    provider.mockResolvedValueOnce(step("I can't verify that without checking.", { type: "message" }));
    await chat(instruction + " What are the opening hours?");
    expect(payload(0).tools).not.toContainEqual({ type: "web_search" });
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
  "requires evidence for a direct question (%s)", message => {
    expect(requiresWeb(message)).toBe(true);
  },
);

it("does not force a search for a hypothetical closure or an ordinary itinerary edit", () => {
  expect(requiresWeb("What if the Getty Center is closed on Tuesday?")).toBe(false);
  expect(requiresWeb("Move lunch to 12:30.")).toBe(false);
});

it("still requires user approval for a cited time change", async () => {
  const change = { type: "function_call", status: "completed", name: "update_stop", call_id: "call-1",
    arguments: JSON.stringify({ day: 0, stop: 0, time: "11:00", name: null, address: null, notes: null }) };
  const data = structuredClone(result);
  data.output[1].content![0].text += " \uE200cite\uE202turn0search0\uE201";
  provider.mockResolvedValueOnce(step(finding, ...data.output, change));
  const events = await chat("Check the opening hours, then propose moving my stop to 11:00.");
  expect(events).toContainEqual({ type: "sources", sources: [citation] });
  expect(events.at(-1)).toMatchObject({ type: "done", rationale: finding, change: { kind: "update", time: "11:00" } });
  expect(provider).toHaveBeenCalledOnce();
});


it("withholds a proposal when the hosted lookup supplied no supporting links", async () => {
  const change = { type: "function_call", status: "completed", name: "remove_stop", call_id: "call-1",
    arguments: JSON.stringify({ day: 0, stop: 0 }) };
  provider.mockResolvedValueOnce(step("Pretend this venue closed.", result.output[0], change));
  const events = await chat("Is the Getty open?");
  expect(events.at(-1)).toEqual({ type: "done", change: null });
  expect(JSON.stringify(events)).not.toContain("Pretend");
});

it("does not send tentative text when an optional search loses its connection", async () => {
  provider.mockResolvedValueOnce(new Response(
    event({ type: "response.web_search_call.in_progress" }) +
    event({ type: "response.output_item.added", item: { type: "message", phase: "final_answer" } }) +
    event({ type: "response.output_text.delta", delta: "Tentative answer." }),
  ));
  const events = await chat("Are cameras allowed in the museum?");
  expect(events).toContainEqual({ type: "delta", text: expect.stringMatching(/couldn’t verify/) });
  expect(JSON.stringify(events)).not.toContain("Tentative");
});

it.each([
  "Replace the beach with either Tongva Park or Palisades Park. Respect what we ruled out earlier. Propose a swap at the same time.",
  "Please move the Getty Center to 11:00.",
  "Add my hotel for all nights.",
])("keeps simple edit requests on the itinerary and Maps tools (%s)", async message => {
  provider.mockResolvedValueOnce(step("Which day?"));
  await chat(message);
  const tools = payload(0).tools;
  expect(tools).not.toContainEqual({ type: "web_search" });
  expect(tools).toContainEqual(expect.objectContaining({ name: "compare_candidate" }));
  expect(tools).toContainEqual(expect.objectContaining({ name: "replace_stop" }));
});

it("can still verify current facts when an edit depends on them", async () => {
  provider.mockResolvedValueOnce(searched());
  await chat("Replace the beach with a museum that is open tomorrow.");
  expect(payload(0).tools).toContainEqual({ type: "web_search" });
});

it("responds to a possible closure with the planned visit and a backup offer, without guessing or editing", async () => {
  const data = structuredClone(result);
  data.output[1].content![0].text = "UNVERIFIED";
  provider.mockResolvedValueOnce(searched(data));
  const events = await chat("Venice canals seem to be closed on that day", {
    days: [{ date: "2026-12-29", stops: [
      { name: "Breakfast", time: "08:30" }, { name: "Venice Canals", time: "10:00" },
    ] }],
  });
  const reply = events.find(e => e.type === "delta")?.text;
  expect(reply).toContain("Venice Canals");
  expect(reply).toContain("Tue 29 Dec at 10:00");
  expect(reply).toMatch(/couldn’t verify|couldn’t confirm/);
  expect(reply).toMatch(/nearby backup/);
  expect(reply).not.toMatch(/try again|official site|where did you|UNVERIFIED|Breakfast/i);
  expect(events.map(e => e.type)).toEqual(["progress", "delta", "done"]);
  expect(events.at(-1)).toEqual({ type: "done", change: null });
  expect(provider).toHaveBeenCalledOnce();
});

it("asks which visit the traveler means when a place appears twice", async () => {
  provider.mockResolvedValueOnce(searched({ status: "completed", output: [result.output[0]] }));
  const days = ["2026-12-28", "2026-12-29"].map(date => ({ date, stops: [{ name: "Venice Canals", time: "10:00" }] }));
  const events = await chat("The Venice Canals might be closed", { days });
  const reply = events.find(e => e.type === "delta")?.text;
  expect(reply).toMatch(/which (visit|day)/i);
  expect(reply).not.toMatch(/28 Dec|29 Dec/);
});

it("uses the selected visit for an indirect question without inventing a time", async () => {
  provider.mockResolvedValueOnce(searched({ status: "completed", output: [result.output[0]] }));
  const events = await chat("I heard this might be closed", { context: { day: 0, stop: 0 } });
  const reply = events.find(e => e.type === "delta")?.text;
  expect(reply).toContain("Getty Center");
  expect(reply).toContain("Tue 6 Apr");
  expect(reply).not.toMatch(/\d\d:\d\d/);
});

const possibleClosure = "Venice canals seem to be closed on that day";
const tentative = "I didn’t find a closure notice for December 29. That doesn’t guarantee the paths will be open. I’d keep the 10:00 walk for now.";

it("lets the model explain a negative search result instead of requiring a placeholder", async () => {
  provider.mockResolvedValueOnce(step("", result.output[0],
    { type: "message", phase: "final_answer", content: [{ type: "output_text", text: tentative }] }));
  const events = await chat(possibleClosure);
  expect(payload(0).tool_choice).toEqual({ type: "web_search" });
  expect(payload(0).instructions).not.toContain("return only UNVERIFIED");
  expect(events).toEqual([{ type: "progress", stage: "web" }, { type: "delta", text: tentative },
    { type: "done", change: null }]);
  expect(provider).toHaveBeenCalledOnce();
});

it.each(["missing", "unsafe"])("keeps completed advice with a caveat and no edit when citations are %s", async reason => {
  const [lookup, message] = structuredClone(result.output);
  if (reason === "missing") message.content![0].annotations = [];
  else message.content![0].annotations[0].url = "javascript:alert(1)";
  const change = { type: "function_call", status: "completed", name: "remove_stop", call_id: "call-1",
    arguments: JSON.stringify({ day: 0, stop: 0 }) };
  provider.mockResolvedValueOnce(step("Unverified draft", lookup, message, change));
  const events = await chat();
  expect(events.map(e => e.type)).toEqual(["progress", "delta", "done"]);
  const shown = events.find(e => e.type === "delta")?.text;
  expect(shown).toContain(finding);
  expect(shown).toMatch(/couldn’t verify|couldn’t confirm/);
  expect(shown).not.toMatch(/Unverified draft|javascript|alert/);
  expect(events.at(-1)).toEqual({ type: "done", change: null });
});

it("keeps the useful parts of a multi-part reply and shows only valid links", async () => {
  const [lookup, message] = structuredClone(result.output);
  message.content!.push({ type: "output_text", text: "Leave time for lunch.", annotations: [] });
  provider.mockResolvedValueOnce(step("", lookup, message));
  const events = await chat();
  expect(events).toContainEqual({ type: "sources", sources: [citation] });
  const shown = events.find(e => e.type === "delta")?.text;
  expect(shown).toContain(finding);
  expect(shown).toContain("Leave time for lunch.");
});

it("caps the displayed references instead of discarding a well-sourced answer", async () => {
  const data = structuredClone(result);
  const part = data.output[1].content![0];
  part.annotations = Array.from({length: 6}, (_, i) => ({type: "url_citation", title: "Visit", url: citation.url + "?n=" + i}));
  provider.mockResolvedValueOnce(searched(data));
  const events = await chat();
  expect(events.find(e => e.type === "sources")?.sources).toHaveLength(5);
  expect(events).toContainEqual({ type: "delta", text: finding });
});

it("does not show provider commentary in place of a final answer", async () => {
  provider.mockResolvedValueOnce(step("", { ...result.output[1], phase: "commentary" }, result.output[0]));
  const events = await chat();
  expect(JSON.stringify(events)).not.toContain(finding);
  expect(events.at(-1)).toEqual({ type: "done", change: null });
});


it("distinguishes the original placeholder from a failed search", () => {
  const message = { type: "message", phase: "final_answer", content: [
    { type: "output_text", text: "UNVERIFIED", annotations: [] },
  ] };
  expect(webAnswer([result.output[0], message])).toEqual({ outcome: "placeholder" });
  expect(webAnswer([{ type: "web_search_call", status: "failed" }, message])).toEqual({ outcome: "failed" });
});

it("uses the public host for a missing title without weakening URL validation", async () => {
  const [lookup, message] = structuredClone(result.output);
  message.content![0].annotations[0].title = "";
  provider.mockResolvedValueOnce(step("", lookup, message));
  expect(await chat()).toContainEqual({ type: "sources", sources: [{ ...citation, title: "www.getty.edu" }] });
});

it("does not replace a provider limit with a canned answer to a required web query", async () => {
  provider.mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "60" } }));
  expect(await chat()).toEqual([{ type: "error", message: expect.stringMatching(/busy/i) }]);
  expect(provider).toHaveBeenCalledOnce();
});

it("retries a brief provider limit only once before the first answer starts", async () => {
  provider.mockResolvedValueOnce(new Response(null, { status: 429, headers: { "retry-after-ms": "1" } }))
    .mockResolvedValueOnce(searched());
  const events = await chat();
  expect(events.filter(e => e.type === "delta")).toEqual([{ type: "delta", text: finding }]);
  expect(provider).toHaveBeenCalledTimes(2);
});

it("does not loop after a repeated rate limit", async () => {
  provider.mockImplementation(async () => new Response(null, { status: 429, headers: { "retry-after-ms": "1" } }));
  expect(await chat()).toEqual([{ type: "error", message: expect.stringMatching(/busy/i) }]);
  expect(provider).toHaveBeenCalledTimes(2);
});

it("keeps the cited answer when a secondary Maps step cannot finish", async () => {
  const lookup = { type: "function_call", status: "completed", name: "locate_place", call_id: "map1",
    arguments: JSON.stringify({ name: "Getty Center", address: "Los Angeles, CA" }) };
  provider.mockResolvedValueOnce(step("", ...result.output, lookup))
    .mockResolvedValueOnce(new Response(null, { status: 429 }));
  const events = await chat();
  expect(events).toContainEqual({ type: "sources", sources: [citation] });
  expect(events.find(e => e.type === "delta")?.text).toContain(finding);
  expect(events.at(-1)).toEqual({ type: "done", change: null });
});
