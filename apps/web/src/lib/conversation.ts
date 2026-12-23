import { threadSchema, type MemoryState, type Thread, type Trip, type Turn } from "@itinerary/schema";
import { proposalTouchesDay } from "@itinerary/shared/change-preview";
import { sameDay, sameDays } from "./merge-trip";
import { chatEventSchema, type Change, type ChatEvent, type ChatInput, type ChatStage, type HistoryLine } from "@itinerary/shared/chat";
import { findStop, type Doc } from "@itinerary/shared/editor";
import { previewMove, timingChecks, type Finding } from "./planner";
import { pinBytes, TOOL_LIMITS } from "@itinerary/shared/trip-tool-limits";

export function emptyThread(): Thread {
  return { reviewed: false, turns: [], pending: null, suggestions: [], dismissed: [] };
}

// Match the versioned manual write in PostgresTripStore. A review is
// trip-wide, but only the days referenced by a proposal can invalidate it.
export function pendingAfterEdit(pending: Thread["pending"], before: Trip["days"], after: Trip["days"]) {
  if (!pending || before.length !== after.length) return null;
  const { change } = pending;
  const stale = before.some((day, i) =>
    (proposalTouchesDay(change, i) && !sameDay(day, after[i])) ||
    (change.kind === "stay" && i === change.toDay && day.date !== after[i].date));
  return stale ? null : pending;
}

export function afterManualEdit(thread: Thread, before: Trip["days"], after: Trip["days"]): Thread {
  if (sameDays(before, after)) return thread;
  return { ...emptyThread(), turns: thread.turns, memory: thread.memory, reviewed: thread.reviewed,
    preferences: thread.preferences, pending: pendingAfterEdit(thread.pending, before, after) };
}

const timingId = (issue: Finding) => [issue.day, issue.stop, issue.title].join(".");
export function activeFindings(doc: Doc, thread: Thread): Finding[] {
  return [
    ...timingChecks(doc).filter(item => !thread.dismissed.includes(timingId(item))),
    ...thread.suggestions.filter(item => doc.days[item.day]?.stops[item.stop] &&
      (item.kind !== "move" || previewMove(doc, item))),
  ];
}

export function discardFinding(thread: Thread, item: Finding): Thread {
  return item.local
    ? { ...thread, dismissed: [...thread.dismissed, timingId(item)].slice(-256) }
    : { ...thread, suggestions: thread.suggestions.filter(s => s !== item) };
}

export function record(thread: Thread, turn: Turn): Thread {
  const turns = [...thread.turns, turn];
  const memory = thread.memory && {
    ...thread.memory, covered: Math.max(0, thread.memory.covered - Math.max(0, turns.length - 40)),
  };
  return { ...thread, pending: null, turns: turns.slice(-40), ...(memory && { memory }) };
}

export function boundedThread(thread: Thread) {
  const next = threadSchema.parse(thread);
  while (next.turns.length > 1 && new Blob([JSON.stringify(next)]).size > 158_000) {
    next.turns.shift();
    if (next.memory?.covered) next.memory.covered--;
  }
  return next;
}

// Cards have private notes and browser-only keys. Never serialize a Doc, a diff
// or a full thread as chat input. Map results also stay out of model context.
export function chatInput(doc: Doc, thread: Thread, message: string, key?: string): ChatInput {
  const selected = key ? findStop(doc, key) : null;
  // Trim whole groups so a pending reply can never be paired with the brief.
  const groups: HistoryLine[][] = [];
  if (thread.preferences) {
    groups.push([{ role: "user", text: "Original trip brief · " + thread.preferences }]);
  }
  if (thread.suggestions.length) {
    const review = "Review findings\n" + thread.suggestions.map(item =>
      "Day " + (item.day + 1) + " · " + doc.days[item.day]?.stops[item.stop]?.name +
      " · " + item.title + " — " + item.reason + (item.name ? " (" + item.name + ")" : "")).join("\n");
    groups.push([{ role: "assistant", text: review.slice(0, 2400) }]);
  }
  if (thread.pending?.question.trim()) {
    const { question, answer, change, focus } = thread.pending;
    const { kind, day, stop, toDay, to, time, name, address } = change;
    const proposal = JSON.stringify({ kind, day, stop, toDay, to, time, name, address });
    // Keep the pending marker and proposed fields ahead of a long rationale.
    const text = ["Pending only", proposal, focus, answer].filter(Boolean).join("\n");
    groups.push([{ role: "user", text: question }, { role: "assistant", text: text.slice(0, 2400) }]);
  }
  const body: ChatInput = {
    task: "chat",
    days: doc.days.map(({ date, stops, overnight }) => ({
      ...(overnight && { overnight: overnight.kind === "stay"
        ? { kind: overnight.kind, name: overnight.name, address: overnight.address } : overnight }),
      date, stops: stops.map(({ name, address, pin, time, travel }) => ({ name, address, pin, time, travel })),
    })),
    message,
    history: groups.flat(),
    ...(selected && { context: { day: selected.day, stop: selected.index } }),
  };
  const budget = TOOL_LIMITS.planBytes + pinBytes(body.days);
  while (groups.length && new Blob([JSON.stringify(body)]).size > budget) {
    groups.splice(thread.preferences && groups.length > 1 ? 1 : 0, 1);
    body.history = groups.flat();
  }
  // Only send unsummarized exchanges to our server. It packs whole turns
  // within the token budget before passing them to the model. The local
  // coverage offset stays in the versioned thread, never in global state.
  // Source titles and links are for readers and can contain untrusted text.
  body.threadContext = {
    turns: thread.turns.slice(thread.memory?.covered ?? 0).map(turn => {
      const context = { ...turn };
      delete context.sources;
      return context;
    }),
    ...(thread.memory && { memory: { summary: thread.memory.summary, covered: 0 } }),
  };
  return body;
}

export type Reference = Extract<ChatEvent, { type: "reference" }>;
export const PROPOSAL_FALLBACK = "Here’s the proposed change.";

export async function chatReply(input: ChatInput, signal: AbortSignal, progress: (text: string, stage?: ChatStage) => void) {
  const web = !input.bookingText && !input.image;
  const response = await fetch("/api/plan", {
    method: "POST", headers: {
      "Content-Type": "application/json", "X-Travelbot-Progress": "1", "X-Travelbot-Agent": "1",
      "X-Travelbot-Journeys": "1", "X-Travelbot-Stays": "1",
      ...(web && { "X-Travelbot-Web": "1" }),
    },
    body: JSON.stringify(input), signal,
  });
  if (!response.ok || !response.body) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.error || "Couldn’t reach the planner. Please try again.");
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const incomplete = "The reply was interrupted. Please try again.";
  let buffer = "", answer = "";
  const references: Reference[] = [];
  let sources: Turn["sources"];
  let memory: MemoryState | undefined;
  let change: Change | null | undefined;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffer += value ?? "";
      const lines = buffer.split("\n");
      buffer = done ? "" : lines.pop()!;
      for (const line of lines) {
        if (!line.trim()) continue;
        signal.throwIfAborted();
        let raw: unknown;
        try { raw = JSON.parse(line); } catch { throw new Error(incomplete); }
        const result = chatEventSchema.safeParse(raw);
        if (!result.success || change !== undefined) throw new Error(incomplete);
        const event = result.data;
        if (event.type === "error") throw new Error(event.message);
        if (event.type === "progress") progress(answer, event.stage);
        if (event.type === "delta") {
          answer += event.text;
          progress(answer);
        }
        if (event.type === "reference") {
          if (references.length >= 4) throw new Error(incomplete);
          references.push(event);
        }
        if (event.type === "sources") {
          if (!web || sources) throw new Error(incomplete);
          sources = event.sources;
        }
        if (event.type === "done") {
          change = event.change;
          if (event.memory) {
            if (!input.threadContext || event.memory.covered > input.threadContext.turns.length ||
                event.memory.covered <= (input.threadContext.memory?.covered ?? 0)) throw new Error(incomplete);
            memory = event.memory;
          }
          // Only an explicit reason may accompany a validated proposal. Deltas
          // can describe an earlier option, and bookings can contain private codes.
          if (change) answer = (!input.image && !input.bookingText && event.rationale) || PROPOSAL_FALLBACK;
        }
      }
      if (done) break;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  if (change === undefined || (!answer.trim() && !references.length && !change)) throw new Error(incomplete);
  return { change, references, ...(sources && { sources }), ...(memory && { memory }), answer: answer.trim().slice(0, 6000) };
}
