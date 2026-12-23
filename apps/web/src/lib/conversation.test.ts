import { describe, it, expect, afterEach, vi } from "vitest";
import { chatInput, chatReply, discardFinding, activeFindings, emptyThread, boundedThread, afterManualEdit } from "./conversation";
import { fromTrip } from "@itinerary/shared/editor";

const doc = fromTrip({ title: "private title", cover: "plain", days: [
  { date: "2027-03-03", activities: [
    { name: "Gallery", time: "10:00", notes: "private booking code" },
    { name: "Market", time: "10:00", address: "Market Square" },
  ] },
] });
const input = chatInput(doc, emptyThread(), "Change the time");
const change = {
  kind: "update" as const, day: 0, stop: 0, toDay: null, to: null, time: "10:30",
  name: null, address: null, notes: null,
};
function respond(...events: object[]) {
  const request = vi.fn(async () => new Response(events.map(event => JSON.stringify(event)).join("\n")));
  vi.stubGlobal("fetch", request);
  return request;
}
afterEach(() => vi.unstubAllGlobals());

it("keeps a pending edit only when its target days are unchanged", () => {
  const before = [1, 2, 3, 4].map(i => ({ date: "2027-03-0" + i, activities: [{ name: "Lunch" }] }));
  const edits = (index: number) => before.map((day, i) =>
    i === index ? { ...day, activities: [{ name: "Lunch", notes: "New note" }] } : day);
  const move = { ...change, kind: "move" as const, time: null, toDay: 2, to: 0 };
  const stay = { ...change, kind: "stay" as const, time: null, name: "Hotel", toDay: 2 };
  for (const [proposal, affected] of [[change, [0]], [move, [0, 2]], [stay, [0, 1]]] as const) {
    const pending = { question: "Could we change this?", answer: "Yes", change: proposal };
    const original = { ...emptyThread(), pending };
    for (let i = 0; i < before.length; i++) {
      expect(afterManualEdit(original, before, edits(i)).pending).toEqual(affected.some(day => day === i) ? null : pending);
    }
    expect(afterManualEdit(original, before, structuredClone(before))).toBe(original);
    if (proposal.kind === "stay") {
      expect(afterManualEdit(original, before, before.slice(0, 2)).pending).toBeNull();
      const rescheduled = structuredClone(before);
      rescheduled[2].date = "2027-03-05";
      expect(afterManualEdit(original, before, rescheduled).pending).toBeNull();
    }
  }
});

describe("per-trip review", () => {
  it("discards a local finding without removing the stops or creating a new chat", () => {
    const original = emptyThread();
    const first = activeFindings(doc, original);
    const after = discardFinding(original, first[0]);
    expect(activeFindings(doc, after)).toHaveLength(0);
    expect(activeFindings(doc, original)).toHaveLength(1);
    expect(after.turns).toEqual([]);
    expect(doc.days[0].stops).toHaveLength(2);
  });

  it("omits notes, cover, title, identifiers and invalid saved references", () => {
    const thread = {
      ...emptyThread(), reviewed: true,
      suggestions: [{ kind: "tip" as const, day: 5, stop: 2, to: 0, title: "Too far", reason: "Long walk", address: "", name: "" }],
      pending: { question: "Move this", answer: "Suggested", change: {
        kind: "update" as const, day: 0, stop: 0, toDay: null, to: null, time: "10:30",
        name: null, address: null, notes: "private notes",
      } },
    };
    expect(activeFindings(doc, thread)).toHaveLength(1);
    const body = chatInput(doc, thread, "Try again", doc.days[0].stops[0].key);
    expect(body.context).toEqual({ day: 0, stop: 0 });
    expect(JSON.stringify(body)).not.toMatch(/private|"(notes|key|cover|title)":/);
  });

  it("bounds shared records and the smaller AI context independently in UTF-8 bytes", () => {
    const turns = Array.from({ length: 40 }, (_, i) => ({ question: "Question " + i, answer: "旅".repeat(5000) }));
    const thread = boundedThread({ ...emptyThread(), turns });
    expect(new Blob([JSON.stringify(thread)]).size).toBeLessThan(160000);
    const body = chatInput(doc, thread, "Continue");
    expect(new Blob([JSON.stringify(body.threadContext)]).size).toBeLessThanOrEqual(160000);
    expect(body.history).toEqual([]);
    expect(body.threadContext?.turns.at(-1)?.question).toBe("Question 39");
  });

  it("drops both lines of a pending change when only its reply would fit beside the brief", () => {
    const large = fromTrip({ title: "Trip", days: [{
      date: "2027-03-04", activities: Array.from({ length: 100 }, () => ({
        name: "Garden", address: "x".repeat(228),
      })),
    }] });
    const thread = {
      ...emptyThread(), preferences: "Visit gardens",
      pending: { question: "q".repeat(1600), answer: "a".repeat(800), change },
    };
    const packed = chatInput(large, thread, "What changed?");
    expect(packed.history).toEqual([{ role: "user", text: "Original trip brief · Visit gardens" }]);
  });

  it("keeps a truncated pending reply and its time after completed turns", () => {
    const thread = {
      ...emptyThread(), preferences: "Visit gardens",
      turns: [{ question: "Where first?", answer: "Gallery" }],
      pending: { question: "Move the gallery", answer: "a".repeat(6000), change },
    };
    const packed = chatInput(doc, thread, "What changed?");
    expect(packed.threadContext?.turns).toEqual(thread.turns);
    const pending = packed.history.at(-1)!;
    expect(packed.history.map(line => line.text).slice(0, -1)).toEqual([
      "Original trip brief · Visit gardens", "Move the gallery",
    ]);
    expect(pending.role).toBe("assistant");
    expect(pending.text.length).toBeLessThanOrEqual(2400);
    expect(pending.text).toContain("Pending only");
    expect(pending.text).toContain("10:30");
  });

  it("provides the saved lodging and overnight transit without sending private notes or stay pins", () => {
    const board = fromTrip({ title: "Mumbai", days: [
      { date: "2026-12-27", activities: [], overnight: { kind: "stay", address: "Colaba", name: "Abode Bombay",
        arrival: "drive", pin: { lat: 18.92, lon: 72.83, source: "manual" } } },
      { date: "2026-12-28", activities: [], overnight: { kind: "transit", mode: "train" } },
      { date: "2026-12-29", activities: [{ name: "Lunch", notes: "Private" }] },
    ] });
    const input = chatInput(board, emptyThread(), "Extend the stay");
    expect(input.days[0].overnight).toEqual({ kind: "stay", address: "Colaba", name: "Abode Bombay" });
    expect(input.days[1].overnight).toEqual({ kind: "transit", mode: "train" });
    expect(JSON.stringify(input)).not.toMatch(/Private|18.92|72.83/);
  });

  it("retains the same chat history when the map has a pin for every stop", () => {
    const pin = { lat: 35.66, lon: 139.7, source: "manual" as const };
    const trip = (pinned: boolean) => fromTrip({ title: "Trip", days: [{
      date: "2027-03-04", activities: Array.from({ length: 100 }, () => ({
        name: "Garden", address: "x".repeat(228), ...(pinned && { pin }),
      })),
    }] });
    const thread = { ...emptyThread(), turns: [{ question: "What next?", answer: "Dinner." }] };
    const pinned = chatInput(trip(true), thread, "Change it");
    expect(pinned.days[0].stops[99].pin).toEqual(pin);
    expect(pinned.threadContext?.turns).toEqual(thread.turns);
    expect(pinned.threadContext).toEqual(chatInput(trip(false), thread, "Change it").threadContext);
  });

  it("passes tool activity to the UI separately from the saved answer", async () => {
    const progress = vi.fn();
    vi.stubGlobal("fetch", vi.fn(async () => new Response([
      '{"type":"progress","stage":"detour"}',
      '{"type":"delta","text":"That means doubling back."}',
      '{"type":"done","change":null}',
    ].join("\n"))));
    const reply = await chatReply(input, new AbortController().signal, progress);
    expect(progress.mock.calls).toEqual([["", "detour"], ["That means doubling back."]]);
    expect(reply).toEqual({ answer: "That means doubling back.", references: [], change: null });
  });

  it("saves web sources on the matching reply but strips them from follow-ups", async () => {
    const sources = [{ title: "Getty Center hours", url: "https://www.getty.edu/visit/center/plan/hours.html" }];
    const question = "Is the Getty open on Mondays?";
    const answer = "The Getty Center is closed on Mondays.";
    const progress = vi.fn();
    const request = respond(
      { type: "progress", stage: "web" },
      { type: "sources", sources },
      { type: "delta", text: answer },
      { type: "done", change: null },
    );
    const reply = await chatReply({ ...input, message: question }, new AbortController().signal, progress);
    expect(request).toHaveBeenCalledWith("/api/plan", expect.objectContaining({
      headers: expect.objectContaining({ "X-Travelbot-Web": "1" }),
    }));
    expect(progress.mock.calls[0]).toEqual(["", "web"]);
    expect(reply).toEqual({ answer, sources, references: [], change: null });
    const turn = { question, answer, sources: reply.sources };
    const thread = boundedThread({ ...emptyThread(), turns: [turn], pending: { ...turn, change } });
    expect(thread.turns[0].sources).toEqual(sources);
    expect(thread.pending?.sources).toEqual(sources);
    const next = chatInput(doc, thread, "How about Tuesday?");
    expect(next.threadContext?.turns).toEqual([{ question, answer }]);
    expect(JSON.stringify(next)).not.toMatch(/"sources"|www.getty.edu|Getty Center hours/);
    expect(thread.turns[0].sources).toEqual(sources);
  });

  it("rejects unsafe, repeated or attachment source events before offering a change", async () => {
    const sources = [{ title: "Official hours", url: "https://www.getty.edu/" }];
    const event = { type: "sources", sources };
    const done = { type: "done", change };
    const signal = new AbortController().signal;
    respond({ type: "sources", sources: [{ title: "Bad", url: "javascript:alert(1)" }] }, done);
    await expect(chatReply(input, signal, vi.fn())).rejects.toThrow("interrupted");
    respond(event, event, done);
    await expect(chatReply(input, signal, vi.fn())).rejects.toThrow("interrupted");
    const request = respond(event, done);
    await expect(chatReply({ ...input, bookingText: "Private" }, signal, vi.fn())).rejects.toThrow("interrupted");
    expect(request).toHaveBeenCalledWith("/api/plan", expect.objectContaining({
      headers: expect.not.objectContaining({ "X-Travelbot-Web": "1" }),
    }));
  });

  it("requests the agent and progress, keeping four ordered checks out of the saved proposal", async () => {
    const references = ["place", "route", "weather", "route"].map((source, i) =>
      ({ type: "reference", source, text: "Map detail " + i }));
    const rationale = "A later visit leaves room for the walk from the market.";
    const request = respond(
      { type: "progress", stage: "place" }, ...references,
      { type: "progress", stage: "proposal" },
      { type: "delta", text: "An earlier idea that was discarded" },
      { type: "done", change, rationale },
    );
    const progress = vi.fn();
    const result = await chatReply(input, new AbortController().signal, progress);
    expect(request).toHaveBeenCalledWith("/api/plan", expect.objectContaining({
      headers: expect.objectContaining({ "X-Travelbot-Progress": "1", "X-Travelbot-Agent": "1", "X-Travelbot-Journeys": "1" }),
    }));
    expect(progress.mock.calls.slice(0, 2)).toEqual([["", "place"], ["", "proposal"]]);
    expect(result).toEqual({ answer: rationale, change, references });
    const pending = { question: input.message, answer: result.answer, change: result.change! };
    const thread = boundedThread({ ...emptyThread(), pending });
    const followUp = chatInput(doc, thread, "Why?");
    expect(JSON.stringify([thread, followUp])).not.toMatch(/Map detail|discarded/);
    expect(followUp.history.at(-1)?.text).toContain(rationale);
  });

  it("still accepts a single reference and older proposals without an explicit rationale", async () => {
    const route = { type: "reference", source: "route", text: "Gallery → Market · 12 min" };
    respond(route, { type: "done", change: null });
    expect((await chatReply(input, new AbortController().signal, vi.fn())).references).toEqual([route]);
    respond({ type: "delta", text: "An unverified proposal" }, { type: "done", change });
    expect((await chatReply(input, new AbortController().signal, vi.fn())).answer).toBe("Here’s the proposed change.");
  });

  it("drops booking rationale and proposal text for either attachment type", async () => {
    for (const attachment of [{ image: "data:image/jpeg;base64,XXXX" }, { bookingText: "Code ABC" }]) {
      respond({ type: "delta", text: "Booking ABC" }, { type: "done", change, rationale: "Code ABC" });
      const result = await chatReply({ ...input, ...attachment }, new AbortController().signal, vi.fn());
      expect(result).toEqual({ answer: "Here’s the proposed change.", change, references: [] });
    }
  });

  it("rejects excess evidence and oversized rationale before offering a change", async () => {
    const route = { type: "reference", source: "route", text: "10 min" };
    respond(...Array(5).fill(route), { type: "done", change });
    await expect(chatReply(input, new AbortController().signal, vi.fn())).rejects.toThrow("interrupted");
    respond({ type: "done", change, rationale: "x".repeat(501) });
    await expect(chatReply(input, new AbortController().signal, vi.fn())).rejects.toThrow("interrupted");
  });

  it("does not offer an action on an interrupted, malformed or ambiguous stream", async () => {
    for (const text of [
      '{"type":"delta","text":"Change it"}\n',
      '{"type":"done","change":{"kind":"replace"}}\n',
      '{"type":"done","change":null}\n{"type":"delta","text":"too late"}\n',
    ]) {
      vi.stubGlobal("fetch", vi.fn(async () => new Response(text)));
      await expect(chatReply(input, new AbortController().signal, vi.fn())).rejects.toThrow();
    }
  });
});

it("preserves per-trip memory across manual edits and counts covered turns after both retention limits", async () => {
  const { record } = await import("./conversation");
  const summary = { preferences: ["Vegan"], constraints: [], decisions: [], avoid: [] };
  const turns = Array.from({ length: 40 }, (_, i) => ({ question: "Question " + i, answer: "OK" }));
  const first = { ...emptyThread(), memory: { covered: 30, summary }, turns };
  const latest = afterManualEdit(record(first, { question: "Latest", answer: "Thanks" }),
    [{ date: "2027-03-03", activities: [] }], [{ date: "2027-03-03", activities: [{ name: "Lunch" }] }]);
  expect(latest.memory).toEqual({ covered: 29, summary });
  expect(first.memory.covered).toBe(30);
  const resized = boundedThread({ ...latest, turns: latest.turns.map(t => ({ ...t, answer: "夜".repeat(1800) })) });
  expect(resized.turns.length).toBeLessThan(40);
  expect(resized.memory?.covered).toBe(resized.turns.length - 11);
  expect(resized.turns[resized.memory!.covered].question).toBe("Question 30");
  const sent = chatInput(doc, resized, "Dinner?");
  expect(sent.threadContext?.turns[0].question).toBe("Question 30");
  expect(sent.threadContext?.memory).toEqual({ covered: 0, summary });
  expect(chatInput(doc, emptyThread(), "Morning?").threadContext?.memory).toBeUndefined();
});
