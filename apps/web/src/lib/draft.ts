import { startDraftSchema, type Plan, type StoredTrip } from "@itinerary/schema";
import {
  briefEvent, briefInput, briefResult, DRAFT_BATCH_SIZE, draftEvent, draftInput,
  type BriefInput, type BriefProgress, type BriefResult, type DraftDay, type DraftInput, type DraftProgress,
} from "@itinerary/shared/draft";
import { createDraft } from "./api";

export * from "@itinerary/shared/draft";

async function postPlan(input: BriefInput | DraftInput, signal: AbortSignal) {
  const body = JSON.stringify(input);
  if (new Blob([body]).size > 28_000) throw new Error("Please shorten the trip description and try again.");
  const response = await fetch("/api/plan", {
    method: "POST", headers: {
      "Content-Type": "application/json", "X-Trip-Pins": "1", "X-Verify-Draft": "1",
      ...(input.task === "brief" ? { Accept: "application/x-ndjson" }
        : { "X-Draft-Progress": "parallel", "X-Draft-Partial-Pins": "1" }),
    }, body, signal,
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.error || "Couldn’t reach Travelbot. Please try again.");
  }
  return response;
}

// Network chunks can split a JSON line or a UTF-8 character. Cancel upstream
// on early return (including invalid events and a user pressing Stop).
async function* planEvents(response: Response, signal: AbortSignal, interrupted: string): AsyncGenerator<unknown> {
  if (!response.body) throw new Error(interrupted);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffer += value || "";
      if (buffer.length > 100_000) throw new Error(interrupted);
      const lines = buffer.split("\n");
      buffer = done ? "" : lines.pop()!;
      for (const line of lines) {
        if (!line.trim()) continue;
        signal.throwIfAborted();
        let raw: unknown;
        try { raw = JSON.parse(line); } catch { throw new Error(interrupted); }
        yield raw;
      }
      if (done) throw new Error(interrupted);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export async function getBrief(turns: BriefInput["turns"], message: string, signal: AbortSignal,
  onProgress?: (event: BriefProgress) => void): Promise<BriefResult> {
  const now = new Date();
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  const input = briefInput.safeParse({ task: "brief", turns: turns.slice(-8), message, today });
  if (!input.success) throw new Error("Describe your trip in 1,600 characters or fewer.");
  const result = await postPlan(input.data, signal);
  if (result.headers.get("content-type")?.startsWith("application/x-ndjson")) {
    const interrupted = "Travelbot couldn’t finish the outline. Please send your message again.";
    for await (const raw of planEvents(result, signal, interrupted)) {
      const parsed = briefEvent.safeParse(raw);
      if (!parsed.success) throw new Error(interrupted);
      const event = parsed.data;
      if (event.type === "error") throw new Error(event.message);
      if (event.type === "done") return event.result;
      onProgress?.(event);
    }
    throw new Error(interrupted);
  }
  // A previous server revision may still return one JSON document.
  const parsed = briefResult.safeParse(await result.json());
  if (!parsed.success) throw new Error("I couldn’t work out the dates. Try adding an arrival and departure date.");
  return parsed.data;
}

// Only the creating tab starts work automatically. Opening a saved or shared
// link can never trigger a paid model call without clicking Resume.
const requested = new Set<string>();
export async function startDraft(plan: Plan, turns: BriefInput["turns"]) {
  const stored = await createDraft(startDraftSchema.parse({ plan, turns: turns.slice(-9) }));
  requested.add(stored.id);
  return stored.id;
}
export function takeStart(id: string) {
  return requested.delete(id);
}

const incomplete = "Planning stopped before the next day was ready. Resume to try again.";
export function batchInput({ thread, trip }: StoredTrip): DraftInput {
  if (!thread?.planning) throw new Error("This plan is already complete.");
  const { nextDay: from, headings, commitments } = thread.planning;
  const { days, title, cover } = trip;
  const result = draftInput.safeParse({
    task: "draft", from, previous: days.slice(0, from).map(day => day.activities.map(stop => stop.name)),
    plan: { title, cover, headings, start: days[0].date, end: days.at(-1)?.date, preferences: thread.preferences,
      ...(commitments && { commitments }) },
  });
  if (!result.success) throw new Error("This plan changed. You can keep the saved days and edit them directly.");
  return result.data;
}

export async function* draftBatch(input: DraftInput, signal: AbortSignal,
  onProgress?: (event: DraftProgress) => void): AsyncGenerator<DraftDay> {
  const response = await postPlan(input, signal);
  let next = input.from;
  const end = Math.min(next + DRAFT_BATCH_SIZE, input.plan.headings.length);
  for await (const raw of planEvents(response, signal, incomplete)) {
    const result = draftEvent.safeParse(raw);
    if (!result.success) throw new Error(incomplete);
    const event = result.data;
    if (event.type === "error") throw new Error(event.message);
    if (event.type === "done") {
      if (end !== next) throw new Error(incomplete);
      return;
    }
    // Checks can overlap within this batch. Only the next complete day
    // may reach checkpoint(), so an interruption never leaves a gap.
    if (event.index < next || event.index >= end) throw new Error(incomplete);
    if (event.type === "progress") {
      onProgress?.(event);
      continue;
    }
    if (event.index !== next) throw new Error(incomplete);
    // A completed Maps check can still leave an ambiguous place unpinned.
    // Keep its address and surface it in Trip checks after the build.
    next++;
    yield event;
  }
}

export function checkpoint({ trip, thread }: StoredTrip, day?: DraftDay) {
  const progress = thread?.planning;
  if (!thread || !progress) throw new Error("This plan is already complete.");
  const days = [...trip.days];
  const reasons = [...progress.reasons];
  if (day) {
    const target = days[day.index];
    if (day.index !== progress.nextDay || !target || target.activities.length) throw new Error(incomplete);
    if (day.freeDay && progress.commitments?.some(c => c.date === target.date)) throw new Error(incomplete);
    days[day.index] = { ...target, activities: day.activities };
    reasons.push(day.reason);
  }
  const updated = { ...thread };
  const checks = day?.checks && {
    adjusted: (progress.checks?.adjusted ?? 0) + day.checks.adjusted,
    conflicts: (progress.checks?.conflicts ?? 0) + day.checks.conflicts,
    savedMinutes: (progress.checks?.savedMinutes ?? 0) + day.checks.savedMinutes,
  };
  if (day && reasons.length < days.length) {
    updated.planning = { ...progress, nextDay: reasons.length, reasons, ...(checks && { checks }),
      ...(day.freeDay && { freeDays: [...(progress.freeDays ?? []), day.index] }) };
  } else {
    delete updated.planning;
    const explanation = reasons.map((reason, i) => "Day " + (i + 1) + " · " + reason).join("\n\n");
    let summary = day ? "Your itinerary is ready. Travel times are estimates." :
      "I kept the saved stops and left the remaining days open.";
    if (checks) {
      const stops = days.flatMap(d => d.activities);
      const legs = days.flatMap(d => d.activities.slice(1));
      const missing = legs.filter(s => !s.travel?.minutes).length;
      const routes = legs.filter(s => s.travel?.source === "route").length;
      summary = [
        "Trip checked · " + stops.filter(s => s.pin).length + " of " + stops.length + " places mapped",
        legs.length && routes + " of " + legs.length + " routes measured",
        checks.adjusted && checks.adjusted + (checks.adjusted === 1 ? " day adjusted" : " days adjusted"),
        checks.savedMinutes && checks.savedMinutes + " min saved",
        checks.conflicts && checks.conflicts + (checks.conflicts === 1 ? " timing conflict" : " timing conflicts"),
      ].filter(Boolean).join(" · ") + "." +
        (routes + missing < legs.length ? " Other travel times are estimates." : "") +
        (missing ? " Open Trip checks for missing travel times." : "");
    }
    const gaps = days.reduce((n, item) => n + item.activities.filter(stop => !stop.pin).length, 0);
    const locations = gaps ? gaps + (gaps === 1 ? " stop needs" : " stops need") +
      " a map pin. Open Trip checks to find missing pins." : "";
    updated.turns = [...thread.turns, {
      question: day ? "Build this itinerary." : "Keep this itinerary.",
      answer: [summary, locations, explanation].filter(Boolean).join("\n\n"),
    }].slice(-40);
  }
  return { thread: updated, trip: { ...trip, days } };
}
