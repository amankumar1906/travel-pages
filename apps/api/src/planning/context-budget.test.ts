import { describe, expect, it } from "vitest";
import type { Turn } from "@itinerary/schema";
import type { ChatInput, HistoryLine } from "@itinerary/shared/chat";
import { countHistoryTokens, estimateTokens, planContext, priorFacts, summaryMessages } from "./context-budget.ts";

const trip: ChatInput = {
  task: "chat", message: "Where should we go next?",
  days: [{ date: "2027-04-02", stops: [{ name: "Library", time: "14:00" }] }],
  history: [],
};
function turns(count: number): Turn[] {
  return Array.from({ length: count }, (_, i) => ({ question: "Question " + i, answer: "Answer " + i }));
}
function lines(pairs: Turn[]): HistoryLine[] {
  return pairs.flatMap(({ question, answer }) => [
    { role: "user", text: question }, { role: "assistant", text: answer },
  ]);
}

describe("Travelbot conversation budget", () => {
  it("fits fifteen short exchanges without summarizing, then rolls a complete block into memory", () => {
    const first = turns(15);
    const before = planContext({ ...trip, threadContext: { turns: first } });
    expect(before.recent).toEqual(lines(first));
    expect(before.fold).toEqual([]);
    const all = turns(16);
    const after = planContext({ ...trip, threadContext: { turns: all } });
    expect(after.fold).toEqual(all.slice(0, 6));
    expect(after.covered).toBe(6);
    expect(after.recent).toEqual(lines(all.slice(6)));
    expect(after.fallback).toEqual(lines(all.slice(1)));
    expect(after.historyTokens).toBe(countHistoryTokens(after.recent));
  });

  it("uses tokens, not characters, and never leaves half of an exchange behind", () => {
    const dense = turns(8).map(t => ({ ...t, answer: "旅".repeat(1100) }));
    const sparse = turns(8).map(t => ({ ...t, answer: "a".repeat(1100) }));
    const short = planContext({ ...trip, threadContext: { turns: sparse } });
    const long = planContext({ ...trip, threadContext: { turns: dense } });
    expect(short.fold).toEqual([]);
    expect(long.fold.length).toBeGreaterThan(0);
    expect(long.recent).toEqual(lines(dense.slice(long.covered)));
    expect(long.fallback).toEqual(lines(dense.slice(-5)));
    expect(countHistoryTokens(long.fallback)).toBeLessThanOrEqual(6000);
    expect(long.historyTokens).toBeLessThanOrEqual(6000);
  });

  it("retains the brief and review ahead of the chat and the pending pair after it", () => {
    const history: HistoryLine[] = [
      { role: "user", text: "Original trip brief · Paris" },
      { role: "assistant", text: "Review findings\nCheck lunch" },
      { role: "user", text: "Move lunch" },
      { role: "assistant", text: "Idea\nPending only\n{}" },
    ];
    const all = turns(19);
    const plan = planContext({ ...trip, history, threadContext: { turns: all } });
    expect(plan.recent).toEqual([...history.slice(0, 2), ...lines(all.slice(-10)), ...history.slice(2)]);
    expect(plan.fallback).toEqual([...history.slice(0, 2), ...lines(all.slice(-15)), ...history.slice(2)]);
    expect(plan.fold).toEqual(all.slice(0, 9));
  });

  it("folds only turns not already covered by the saved summary", () => {
    const summary = { preferences: [], constraints: ["No dairy."], avoid: [], decisions: [] };
    const memory = { covered: 21, summary };
    const all = turns(40);
    const plan = planContext({ ...trip, threadContext: { turns: all, memory } });
    expect(plan.covered).toBe(30);
    expect(plan.fold).toEqual(all.slice(21, 30));
    expect(plan.recent).toEqual(lines(all.slice(30)));
    const next = planContext({ ...trip, threadContext: { turns: all, memory: { ...memory, covered: 30 } } });
    expect(next.fold).toEqual([]);
    expect(next.covered).toBe(30);
    expect(next.recent).toEqual(plan.recent);
  });

  it("reserves the board and active question even when the history allowance is exhausted", () => {
    const all = turns(10);
    const history: HistoryLine[] = [{ role: "user", text: "Original trip brief · Tokyo" }];
    const large = {
      ...trip,
      days: [{ date: "2027-04-02", stops: Array.from({ length: 65 }, () =>
        ({ name: "Library", address: "a~".repeat(109) })) }],
      message: "a~".repeat(795),
      threadContext: { turns: all }, history,
    };
    const plan = planContext(large);
    expect(plan.fold).toEqual(all);
    expect(plan.recent).toEqual(history);
    expect(plan.fallback).toEqual(history);
    expect(large.days[0].stops).toHaveLength(65);
    expect(large.message).toHaveLength(1590);
  });

  it("retains original focus and edit decisions, treating tokenizer markers as literal user text", () => {
    const next = planContext({ ...trip, message: "Hi <|endoftext|>", threadContext: { turns: [{
      question: "Move lunch <|endoftext|>", answer: "OK", outcome: "undone", focus: "Day 1",
    }] } });
    expect(next.recent).toEqual([
      { role: "user", text: "Move lunch <|endoftext|>" },
      { role: "assistant", text: "Day 1\nOK\nChange undone" },
    ]);
  });

  it("does not repack a legacy caller's history or request compaction for an empty trip", () => {
    const history = lines(turns(6));
    const plan = planContext({ ...trip, history });
    expect(plan.recent).toEqual(history);
    expect(plan.fold).toEqual([]);
    expect(planContext({ ...trip, threadContext: { turns: [] } }).historyTokens).toBe(0);
  });

  it("checkpoints only the oldest prefix that fits a separate summary call and resumes at that prefix", () => {
    const all = turns(37).map((t, i) => ({
      question: t.question + "a~".repeat(775),
      answer: "Thanks",
      booking: i < 3,
    }));
    const summary = { preferences: ["quiet cafés"], constraints: [], avoid: [], decisions: [] };
    const plan = planContext({ ...trip, threadContext: { turns: all, memory: { summary, covered: 0 } } });
    expect(plan.fold).toEqual(all.slice(0, plan.covered));
    const size = (list: Turn[]) => estimateTokens(JSON.stringify({ previous: priorFacts(summary), messages: summaryMessages(list) }));
    expect(size(plan.fold)).toBeLessThanOrEqual(16_000);
    expect(size(all.slice(0, plan.covered + 1))).toBeGreaterThan(16_000);
    expect(plan.recent.at(-2)?.text).toBe(all.at(-1)?.question);
    const next = planContext({ ...trip, threadContext: { turns: all, memory: { summary, covered: plan.covered } } });
    expect(next.fold[0].question).toBe(all[plan.covered].question);
    expect(next.covered).toBeGreaterThan(plan.covered);
  });

  it("does not shrink the chat for fields reserved for Maps and one-turn ticket processing", () => {
    const threadContext = { turns: turns(15) };
    const rows = [{ name: "Museum" }, { name: "Park" }, { name: "Market" }];
    const days = [{ date: trip.days[0].date, stops: rows }];
    const baseline = planContext({ ...trip, threadContext, days });
    const pin = { lat: 34.02, lon: -118.5, source: "manual" as const };
    const packed = planContext({
      ...trip, threadContext, bookingText: "a~".repeat(6000),
      days: [{ ...days[0], stops: rows.map(stop => ({ ...stop, pin })) }],
    });
    expect(packed).toEqual(baseline);
  });

  it("bounds highly compressible history even if token counts stay low", () => {
    const padded = turns(15).map(t => ({ ...t, answer: "Lunch" + " ".repeat(5500) }));
    const plan = planContext({ ...trip, threadContext: { turns: padded } });
    expect(countHistoryTokens(lines(padded))).toBeLessThan(6000);
    expect(Buffer.byteLength(JSON.stringify(plan.fallback))).toBeLessThanOrEqual(48_000);
    expect(plan.recent).toEqual(lines(padded.slice(plan.covered)));
  });
});
