import { threadSchema, type Thread, type Turn } from "@itinerary/schema";
import { chatEventSchema, type Change, type ChatEvent, type ChatInput, type ChatStage, type HistoryLine } from "./chat";
import { findStop, type Doc } from "./editor";
import { previewMove, timingChecks, type Finding } from "./planner";
import { pinBytes, TOOL_LIMITS } from "./trip-tool-limits";

export function emptyThread(): Thread {
  return { reviewed: false, turns: [], pending: null, suggestions: [], dismissed: [] };
}

export function withoutProposals(thread: Thread): Thread {
  return { ...emptyThread(), turns: thread.turns, reviewed: thread.reviewed, preferences: thread.preferences };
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
  return { ...thread, pending: null, turns: [...thread.turns, turn].slice(-40) };
}

export function boundedThread(thread: Thread) {
  const next = threadSchema.parse(thread);
  while (next.turns.length > 1 && new Blob([JSON.stringify(next)]).size > 158_000) next.turns.shift();
  return next;
}

// Cards have private notes and browser-only keys. Never serialize a Doc, a diff
// or a full thread as chat input. Map results also stay out of model context.
export function chatInput(doc: Doc, thread: Thread, message: string, key?: string): ChatInput {
  const selected = key ? findStop(doc, key) : null;
  const history: HistoryLine[] = [];
  if (thread.suggestions.length) {
    history.push({ role: "assistant", text: "Review findings\n" + thread.suggestions.map(item =>
      "Day " + (item.day + 1) + " · " + doc.days[item.day]?.stops[item.stop]?.name +
      " · " + item.title + " — " + item.reason + (item.name ? " (" + item.name + ")" : "")).join("\n") });
  }
  for (const turn of thread.turns.slice(-6)) {
    if (turn.question) history.push({ role: "user", text: turn.question });
    history.push({ role: "assistant", text: [
      turn.focus, turn.answer, turn.outcome ? "Change " + turn.outcome : "",
    ].filter(Boolean).join("\n") });
  }
  if (thread.pending) {
    const { question, answer, change, focus } = thread.pending;
    const { kind, day, stop, toDay, to, time, name, address } = change;
    history.push({ role: "user", text: question }, { role: "assistant",
      text: [focus, answer, "Pending only", JSON.stringify({ kind, day, stop, toDay, to, time, name, address })].filter(Boolean).join("\n") });
  }
  const body: ChatInput = {
    task: "chat",
    days: doc.days.map(({ date, stops }) => ({
      date, stops: stops.map(({ name, address, pin, time, travel }) => ({ name, address, pin, time, travel })),
    })),
    message,
    history: history.filter(h => h.text.trim()).slice(-12).map(h => ({ ...h, text: h.text.slice(0, 2400) })),
    ...(selected && { context: { day: selected.day, stop: selected.index } }),
  };
  // The original brief stays available even after older turns age out.
  if (thread.preferences) {
    body.history = [{ role: "user", text: "Original trip brief · " + thread.preferences }, ...body.history.slice(-11)];
  }
  const budget = TOOL_LIMITS.planBytes + pinBytes(body.days);
  while (body.history.length && new Blob([JSON.stringify(body)]).size > budget) {
    body.history.splice(thread.preferences && body.history.length > 1 ? 1 : 0, 1);
  }
  return body;
}

export type Reference = Extract<ChatEvent, { type: "reference" }>;
export const PROPOSAL_FALLBACK = "Here’s the proposed change.";

export async function chatReply(input: ChatInput, signal: AbortSignal, progress: (text: string, stage?: ChatStage) => void) {
  const response = await fetch("/api/plan", {
    method: "POST", headers: {
      "Content-Type": "application/json", "X-Travelbot-Progress": "1", "X-Travelbot-Agent": "1",
      "X-Travelbot-Journeys": "1",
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
        if (event.type === "done") {
          change = event.change;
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
  return { change, references, answer: answer.trim().slice(0, 6000) };
}
