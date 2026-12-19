import { describe, it, expect, afterEach, vi } from "vitest";
import { chatInput, chatReply, discardFinding, activeFindings, emptyThread, boundedThread } from "./conversation";
import { fromTrip } from "./editor";

const doc = fromTrip({ title: "private title", cover: "plain", days: [
  { date: "2027-03-03", activities: [
    { name: "Gallery", time: "10:00", notes: "private booking code" },
    { name: "Market", time: "10:00", address: "Market Square" },
  ] },
] });
const input = chatInput(doc, emptyThread(), "Change the time");
afterEach(() => vi.unstubAllGlobals());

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
    expect(new Blob([JSON.stringify(body)]).size).toBeLessThanOrEqual(28000);
    expect(body.history.length).toBeLessThanOrEqual(12);
    expect(body.history.at(-2)?.text).toBe("Question 39");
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
    expect(pinned.history).toHaveLength(2);
    expect(pinned.history).toEqual(chatInput(trip(false), thread, "Change it").history);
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
    expect(reply).toEqual({ answer: "That means doubling back.", reference: undefined, change: null });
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
