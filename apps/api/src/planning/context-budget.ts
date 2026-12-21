import { countTokens, setMergeCacheSize } from "gpt-tokenizer/encoding/o200k_base";
import type { TripMemory, Turn } from "@itinerary/schema";
import type { ChatInput, HistoryLine } from "@itinerary/shared/chat";
import { modelContext } from "./plan-service.ts";

// Keep arbitrary pieces of travelers’ text out of a shared tokenizer cache.
setMergeCacheSize(0);
const plainText = { disallowedSpecial: new Set<string>() };

// This is a local packing estimate, independent of Azure's billable token counts.
export function estimateTokens(text: string) {
  return countTokens(text, plainText);
}

export function countHistoryTokens(history: HistoryLine[]) {
  return history.length ? estimateTokens(JSON.stringify(history)) : 0;
}

// Older saved turns may predate the explicit booking flag. Exclude likely
// identifiers at the boundary as well as asking the model to omit them.
const identifier = /\b(?:pnr|record locator|passport|passenger|boarding pass|reservation code|booking (?:ref(?:erence)?|code|id|number)|confirmation (?:no|code|number)|e-?ticket|my name is)\b|\S@\S|https?:\/\/|(?:\d[()+ .-]*){9}/i;

function summaryQuestion(turn: Turn) {
  const text = turn.question.trim();
  return turn.booking || turn.outcome === "undone" || identifier.test(text) ? "" : text;
}

export function summaryMessages(turns: Turn[]) {
  return turns.map(summaryQuestion).filter(Boolean);
}

export function priorFacts(previous?: TripMemory) {
  const categories = ["preferences", "constraints", "avoid", "decisions"] as const;
  return categories.flatMap(category => (previous?.[category] ?? []).map(text => ({ category, text })))
    .map((fact, id) => ({ ...fact, id }));
}

function exchange(turn: Turn): HistoryLine[] {
  const lines: HistoryLine[] = [];
  if (turn.question) lines.push({ role: "user", text: turn.question });
  const text = [turn.focus, turn.answer, turn.outcome && "Change " + turn.outcome].filter(Boolean).join("\n");
  if (text) lines.push({ role: "assistant", text });
  return lines;
}

const maxTurns = 15;
const maxHistoryTokens = 6_000;
export const messageTarget = 16_000;
const summaryReserve = 2_048;

// Bound the *separate* compaction request, including prior facts and JSON.
// If a legacy conversation is large, advance through a prefix only. Never
// checkpoint turns the summarizer has not seen.
function summaryPrefix(turns: Turn[], previous?: TripMemory) {
  if (!turns.length) return turns;
  const facts = priorFacts(previous);
  let remaining = messageTarget - estimateTokens(JSON.stringify({ previous: facts, messages: [] }));
  for (let i = 0; i < turns.length; i++) {
    const message = summaryQuestion(turns[i]);
    if (!message) continue;
    remaining -= 1 + estimateTokens(JSON.stringify(message)); // allow for the comma
    if (remaining < 0) return turns.slice(0, i);
  }
  return turns;
}

export function planContext(input: ChatInput) {
  const { history, threadContext } = input;
  if (!threadContext) {
    return { recent: history, fallback: history, fold: [], covered: 0, historyTokens: countHistoryTokens(history) };
  }
  const { turns, memory } = threadContext;
  const covered = memory?.covered ?? 0;
  const available = turns.slice(covered);
  const board = modelContext({ days: input.days, context: input.context, message: input.message });
  const reserved = Math.max(summaryReserve, memory ? estimateTokens(JSON.stringify(memory.summary)) : 0);
  const budget = Math.min(maxHistoryTokens, messageTarget - reserved - estimateTokens(board));
  let remaining = budget - countHistoryTokens(history);
  // Leave room for the board, question and tool results inside the 96 KB loop guard.
  let bytes = 48_000 - Buffer.byteLength(JSON.stringify(history));

  // Count each exchange once, including its JSON framing. A complete pair is
  // retained or folded as one unit. Never skip a large turn to keep older ones.
  const kept: HistoryLine[][] = [];
  for (let i = available.length - 1; i >= 0 && kept.length < maxTurns; i--) {
    const pair = exchange(available[i]);
    const encoded = JSON.stringify(pair);
    remaining -= estimateTokens(encoded);
    bytes -= Buffer.byteLength(encoded);
    if (remaining < 0 || bytes < 0) break;
    kept.unshift(pair);
  }
  // Server-bound history has fixed entries at each end. Older browsers
  // provide a pre-packed history and skip this branch entirely.
  const last = history.at(-1);
  const pending = last?.role === "assistant" && history.at(-2)?.role === "user" &&
    /(?:^|\n)Pending only\n\{/.test(last.text);
  const join = (pairs: HistoryLine[][]) => pending
    ? [...history.slice(0, -2), ...pairs.flat(), ...history.slice(-2)]
    : [...history, ...pairs.flat()];

  // Check the joined JSON once. Token boundaries at the joins can differ.
  // The brief, review and pending proposal take priority even if unusually large.
  let fallback = join(kept);
  let historyTokens = countHistoryTokens(fallback);
  if (kept.length && historyTokens > budget) {
    kept.shift();
    fallback = join(kept);
    historyTokens = countHistoryTokens(fallback);
  }
  // Compact to a lower watermark only on overflow. Ordinary small turns can
  // then accumulate without immediately generating another summary.
  const keep = available.length > kept.length ? Math.ceil(kept.length * 2 / 3) : kept.length;
  const fold = summaryPrefix(available.slice(0, available.length - keep), memory?.summary);
  // A partial compaction can leave a backlog. Prioritize the newest turns,
  // omitting only those actually summarized from the packed fallback.
  const overlap = kept.length - (available.length - fold.length);
  const recent = overlap > 0 ? join(kept.slice(overlap)) : fallback;
  if (recent !== fallback) historyTokens = countHistoryTokens(recent);
  return { recent, fallback, fold, covered: covered + fold.length, historyTokens };
}
