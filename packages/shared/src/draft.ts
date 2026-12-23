import { z } from "zod";
import {
  briefTurn, checkTotals, isIsoDate, pinSchema, planSchema, travelSchema, MAX_DRAFT_DAYS,
  type Plan,
} from "@itinerary/schema";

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
export const briefEvent = z.discriminatedUnion("type", [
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
  previous: z.array(z.array(z.string().trim().min(1).max(120)).max(4)).max(MAX_DRAFT_DAYS - 1),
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
    freeDay: z.literal(true).optional(),
    activities: z.array(activity).max(4).refine(stops =>
      stops.every((s, i) => i ? s.time > stops[i - 1].time : !s.travel)),
    reason: z.string().trim().min(1).max(300),
    checks: checkTotals.extend({ adjusted: z.int().min(0).max(1), conflicts: z.int().min(0).max(4) }).optional(),
  }).refine(day => !!day.freeDay === (day.activities.length === 0)),
  z.strictObject({ type: z.literal("done") }),
  z.strictObject({ type: z.literal("error"), message: z.string().min(1).max(500) }),
]);

export type BriefInput = z.infer<typeof briefInput>;
export type BriefResult = z.infer<typeof briefResult>;
export type DraftInput = z.infer<typeof draftInput>;
export type DraftEvent = z.infer<typeof draftEvent>;
export type DraftDay = Extract<DraftEvent, { type: "day" }>;
export type DraftProgress = Extract<DraftEvent, { type: "progress" }>;
