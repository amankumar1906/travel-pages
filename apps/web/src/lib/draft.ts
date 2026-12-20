import { z } from "zod";
import {
  briefTurn, checkTotals, isIsoDate, pinSchema, planSchema, startDraftSchema, travelSchema, MAX_DRAFT_DAYS,
  type Plan, type StoredTrip,
} from "@itinerary/schema";
import { createDraft } from "./api";

export { planSchema, type Plan };
export const DRAFT_BATCH_SIZE = 3;
export const briefInput = z.strictObject({
  task: z.literal("brief"),
  today: z.string().refine(isIsoDate),
  turns: z.array(briefTurn).max(8),
  message: z.string().trim().min(1).max(1600),
});
export const briefResult = z.strictObject({
  answer: z.string().trim().min(1).max(1600),
  plan: planSchema.nullable(),
});
const briefEvent = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("progress"),
    stage: z.enum(["dates", "preferences", "outline", "summary", "question"]),
    days: z.int().min(1).max(MAX_DRAFT_DAYS).optional(),
  }),
  z.strictObject({ type: z.literal("done"), result: briefResult }),
  z.strictObject({ type: z.literal("error"), message: z.string().min(1).max(500) }),
]);
export type BriefEvent = z.infer<typeof briefEvent>;
export type BriefProgress = Extract<BriefEvent, { type: "progress" }>;
export const draftInput = z.strictObject({
  task: z.literal("draft"),
  plan: planSchema,
  from: z.int().min(0).max(MAX_DRAFT_DAYS - 1),
  previous: z.array(z.array(z.string().trim().min(1).max(120)).min(1).max(4)).max(MAX_DRAFT_DAYS - 1),
}).refine(d => d.from === d.previous.length && d.from < d.plan.headings.length);

const activity = z.strictObject({
  name: z.string().trim().min(1).max(120),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  address: z.string().trim().min(1).max(180),
  pin: pinSchema.extend({ source: z.literal("auto") }).optional(),
  notes: z.string().trim().max(300).optional(),
  travel: travelSchema.extend({
    source: z.enum(["estimate", "route"]), minutes: z.int().positive(),
  }).refine(t => t.source === "route" ? t.mode === "walk" || t.mode === "drive" : t.minutes <= 1440).optional(),
});
export const draftEvent = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("progress"), index: z.int().min(0).max(MAX_DRAFT_DAYS - 1),
    stage: z.enum(["checking", "repairing", "rechecking", "ready"]),
  }),
  z.strictObject({
    type: z.literal("day"), index: z.int().min(0).max(MAX_DRAFT_DAYS - 1),
    activities: z.array(activity).min(1).max(4).refine(stops =>
      stops.every((s, i) => i ? !!s.travel && s.time > stops[i - 1].time : !s.travel)),
    reason: z.string().trim().min(1).max(300),
    checks: checkTotals.extend({ adjusted: z.int().min(0).max(1), conflicts: z.int().min(0).max(4) }).optional(),
  }),
  z.strictObject({ type: z.literal("done") }),
  z.strictObject({ type: z.literal("error"), message: z.string().min(1).max(500) }),
]);

export type BriefInput = z.infer<typeof briefInput>;
export type BriefResult = z.infer<typeof briefResult>;
export type DraftInput = z.infer<typeof draftInput>;
export type DraftEvent = z.infer<typeof draftEvent>;
export type DraftDay = Extract<DraftEvent, { type: "day" }>;
export type DraftProgress = Extract<DraftEvent, { type: "progress" }>;

async function postPlan(input: BriefInput | DraftInput, signal: AbortSignal) {
  const body = JSON.stringify(input);
  if (new Blob([body]).size > 28_000) throw new Error("Please shorten the trip description and try again.");
  const response = await fetch("/api/plan", {
    method: "POST", headers: {
      "Content-Type": "application/json", "X-Trip-Pins": "1", "X-Verify-Draft": "1",
      ...(input.task === "brief" ? { Accept: "application/x-ndjson" } : { "X-Draft-Progress": "parallel" }),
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
    // Never checkpoint a partial verified day, even across a rolling
    // server upgrade. Pre-verification drafts have no checks field.
    if (event.checks && event.activities.some(stop => !stop.pin)) {
      throw new Error("Day " + (next + 1) + " is missing a map pin. Resume to retry this day.");
    }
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
    updated.planning = { ...progress, nextDay: reasons.length, reasons, ...(checks && { checks }) };
  } else {
    delete updated.planning;
    const explanation = reasons.map((reason, i) => "Day " + (i + 1) + " · " + reason).join("\n\n");
    let summary = day ? "Your itinerary is ready. Travel times are estimates." :
      "I kept the saved stops and left the remaining days open.";
    if (checks) {
      const stops = days.flatMap(d => d.activities);
      const legs = stops.filter(s => s.travel);
      const routes = legs.filter(s => s.travel?.source === "route").length;
      summary = [
        "Trip checked · " + stops.filter(s => s.pin).length + " of " + stops.length + " places mapped",
        legs.length && routes + " of " + legs.length + " routes measured",
        checks.adjusted && checks.adjusted + (checks.adjusted === 1 ? " day adjusted" : " days adjusted"),
        checks.savedMinutes && checks.savedMinutes + " min saved",
        checks.conflicts && checks.conflicts + (checks.conflicts === 1 ? " timing conflict" : " timing conflicts"),
      ].filter(Boolean).join(" · ") + "." + (routes < legs.length ? " Other travel times are estimates." : "");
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
