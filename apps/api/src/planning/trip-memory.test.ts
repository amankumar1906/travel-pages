import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TripMemory, Turn } from "@itinerary/schema";
import { summarizeTrip } from "./trip-memory.ts";

const azure = vi.fn<typeof fetch>();
const empty: TripMemory = { preferences: [], constraints: [], avoid: [], decisions: [] };
const signal = new AbortController().signal;
const question = (text: string): Turn => ({ question: text, answer: "Unconfirmed suggestion", focus: "Private venue" });
const answer = (value: object) => Response.json({ status: "completed", output: [
  { type: "message", content: [{ type: "output_text", text: JSON.stringify(value) }] },
] });

beforeEach(() => {
  vi.stubGlobal("fetch", azure);
  vi.stubEnv("AZURE_OPENAI_ENDPOINT", "https://test.invalid/");
  vi.stubEnv("AZURE_OPENAI_DEPLOYMENT", "test");
  vi.stubEnv("AZURE_OPENAI_API_KEY", "test-key");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  azure.mockReset();
});

it("merges explicit corrections with previous facts without including answers, focus or attachments", async () => {
  const previous = { ...empty, preferences: ["Breakfast at 07:30"], constraints: ["Step-free access"] };
  const turns = [
    question("Now breakfast at 09:15. We prefer quiet cafés."),
    { ...question("Passenger details"), booking: true },
    { ...question("Go to the beach"), outcome: "undone" as const },
    question("避开迪士尼乐园"),
  ];
  azure.mockResolvedValueOnce(answer({ ...empty, remove: [0], preferences: ["breakfast at 09:15", "quiet cafés"], avoid: ["避开迪士尼乐园"] }));
  const result = await summarizeTrip(previous, turns, signal);
  expect(result).toEqual({ ...previous, preferences: ["Now breakfast at 09:15.", "We prefer quiet cafés."], avoid: ["避开迪士尼乐园"] });
  expect(previous.preferences).toEqual(["Breakfast at 07:30"]);
  expect(azure).toHaveBeenCalledTimes(1);
  const body = JSON.parse(String(azure.mock.calls[0][1]?.body));
  expect(body).toMatchObject({ store: false, text: { format: { name: "trip_memory", type: "json_schema", strict: true } } });
  expect(body.tools).toBeUndefined();
  expect(JSON.parse(body.input)).toEqual({
    previous: [{ id: 0, category: "preferences", text: previous.preferences[0] },
      { id: 1, category: "constraints", text: previous.constraints[0] }],
    messages: [turns[0].question, turns[3].question],
  });
});

it("rejects unsupported claims as a whole, even when the patch would remove a previous fact", async () => {
  const original = { ...empty, constraints: ["No rental car"] };
  azure.mockResolvedValueOnce(answer({ ...empty, remove: [0], decisions: ["Taking a car"] }));
  expect(await summarizeTrip(original, [question("Where can I walk?")], signal)).toBeUndefined();
  expect(original.constraints).toEqual(["No rental car"]);
});

it("keeps the previous summary without a model call for booking data, personal identifiers and empty questions", async () => {
  const previous = { ...empty, avoid: ["Skip the zoo"] };
  const turns = [
    question("Booking reference J7NR3Q"), question("PNR 29KT71"), question(""),
    question("Phone is +1 (555) 555-5555"), question("my.name@example.com"),
    question("Passport no. AB123456"), question("Passenger: Example Traveller"),
    { ...question("Use my boarding pass"), booking: true },
  ];
  expect(await summarizeTrip(previous, turns, signal)).toEqual(previous);
  expect(azure).not.toHaveBeenCalled();
});

it("merges equivalent quotes once and bounds each list to its six latest distinct facts", async () => {
  const previous = { ...empty, avoid: ["theatre", "cycling", "cruises", "zoos", "museums", "Skip fast food"] };
  azure.mockResolvedValueOnce(answer({ ...empty, avoid: ["fast food.", "galleries"], remove: [] }));
  expect(await summarizeTrip(previous, [question("Skip fast food. Also skip galleries.")], signal))
    .toEqual({ ...previous, avoid: ["cycling", "cruises", "zoos", "museums", "Skip fast food", "Also skip galleries."] });
});

it("retains the complete sentence so a clipped quote cannot turn a negative into a preference", async () => {
  azure.mockResolvedValueOnce(answer({ ...empty, preferences: ["we eat meat", "vegan"], remove: [] }));
  const original = ["It is false that we eat meat.", "We are not vegan anymore."];
  const result = await summarizeTrip(undefined, original.map(question), signal);
  expect(result?.preferences).toEqual(original);
});

it("handles an explicit retraction without inferring a new preference", async () => {
  azure.mockResolvedValueOnce(answer({ ...empty, remove: [0] }));
  expect(await summarizeTrip({ ...empty, avoid: ["Museums"] }, [question("We can lift the museum restriction.")], signal))
    .toEqual(empty);
});

it.each([
  { ...empty, remove: [0] },
  { ...empty, remove: [], ignored: "extra" },
  { ...empty, remove: [], decisions: ["x".repeat(141)] },
  { ...empty, remove: [], preferences: Array(7).fill("x") },
  { ...empty, remove: [], decisions: ["..."] },
])("never commits an invalid patch (case %#)", async patch => {
  azure.mockResolvedValueOnce(answer(patch));
  expect(await summarizeTrip(undefined, [question("x".repeat(141))], signal)).toBeUndefined();
});

it("does not mark only part of an over-budget batch as summarized", async () => {
  const turns = Array.from({ length: 40 }, () => question("歩".repeat(1200)));
  expect(await summarizeTrip(undefined, turns, signal)).toBeUndefined();
  expect(azure).not.toHaveBeenCalled();
});

it("leaves the summary retryable on malformed responses, throttling and transport failure", async () => {
  const turns = [question("We avoid stairs.")];
  azure.mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(Response.json({ status: "incomplete" }))
    .mockResolvedValueOnce(new Response("truncated"))
    .mockRejectedValueOnce(new Error("private provider details"));
  for (let i = 0; i < 4; i++) expect(await summarizeTrip(empty, turns, signal)).toBeUndefined();
  expect(azure).toHaveBeenCalledTimes(4);
});

it("skips cancelled work and ignores late results even when the provider resolves", async () => {
  const turns = [question("We prefer trains.")];
  const controller = new AbortController();
  expect(await summarizeTrip(undefined, turns, AbortSignal.abort())).toBeUndefined();
  expect(azure).not.toHaveBeenCalled();
  azure.mockImplementationOnce(async () => {
    controller.abort();
    return answer({ ...empty, preferences: ["trains"], remove: [] });
  });
  expect(await summarizeTrip(undefined, turns, controller.signal)).toBeUndefined();
  expect(azure.mock.calls[0][1]?.signal?.aborted).toBe(true);
});
