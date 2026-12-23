import { z } from "zod";
import { countDays, eachDate, isIsoDate } from "./dates.ts";
import { COVER_IDS, type Trip } from "./trip.ts";

export const MAX_DRAFT_DAYS = 14;
export const headingList = z.array(z.string().trim().min(1).max(120)).min(1).max(MAX_DRAFT_DAYS);
export const preferenceText = z.string().trim().min(1).max(1000);
// A named must-see can be flexible. A specified booking time is a hard constraint.
const commitments = z.array(z.strictObject({
  date: z.string().refine(isIsoDate),
  name: z.string().trim().min(1).max(120),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable(),
  visitMinutes: z.int().min(1).max(1440).nullable(),
})).max(24).refine(list => list.every(item =>
  list.filter(c => c.date === item.date).length <= 4 &&
  list.filter(c => c.date === item.date && c.name === item.name && c.time === item.time).length === 1));
export const checkTotals = z.strictObject({
  adjusted: z.int().min(0).max(MAX_DRAFT_DAYS),
  conflicts: z.int().min(0).max(MAX_DRAFT_DAYS * 4),
  savedMinutes: z.int().min(0).max(MAX_DRAFT_DAYS * 4 * 1440),
});
export const briefTurn = z.strictObject({
  question: z.string().trim().min(1).max(1600),
  answer: z.string().trim().min(1).max(1600),
});
export const planSchema = z.strictObject({
  title: z.string().trim().min(1).max(120),
  start: z.string().refine(isIsoDate),
  end: z.string().refine(isIsoDate),
  cover: z.enum(COVER_IDS),
  preferences: preferenceText,
  commitments: commitments.optional(),
  headings: headingList,
}).refine(p => countDays(p.start, p.end) === p.headings.length &&
  p.commitments?.every(c => c.date >= p.start && c.date <= p.end) !== false,
  "The daily plan and commitments must match the dates.");
export type Plan = z.infer<typeof planSchema>;

export const startDraftSchema = z.strictObject({
  plan: planSchema,
  turns: z.array(briefTurn).min(1).max(9),
});
export const progressSchema = z.strictObject({
  headings: headingList,
  commitments: commitments.optional(),
  checks: checkTotals.optional(),
  freeDays: z.array(z.int().min(0).max(MAX_DRAFT_DAYS - 1)).max(MAX_DRAFT_DAYS - 1).optional(),
  nextDay: z.int().min(0).max(MAX_DRAFT_DAYS - 1),
  reasons: z.array(z.string().trim().min(1).max(300)).max(MAX_DRAFT_DAYS - 1),
}).refine(p => p.nextDay === p.reasons.length && p.nextDay < p.headings.length &&
  (!p.freeDays || (p.freeDays.every(i => i < p.nextDay) && new Set(p.freeDays).size === p.freeDays.length)));
export type Progress = z.infer<typeof progressSchema>;

// Never resume into a day with existing user content. The itinerary itself
// supplies the dates, so a saved checkpoint can't target a different range.
export function matchesProgress(trip: Trip, progress: Progress) {
  const days = trip.days;
  if (!days.length || days.length !== progress.headings.length || !trip.cover) return false;
  if (countDays(days[0].date, days[days.length - 1].date) !== days.length) return false;
  const dates = eachDate(days[0].date, days[days.length - 1].date);
  return dates.length === days.length && days.every((day, index) => {
    if (day.date !== dates[index]) return false;
    if (index >= progress.nextDay) return !day.activities.length;
    if (!progress.freeDays?.includes(index)) return day.activities.length > 0;
    return !day.activities.length && !progress.commitments?.some(c => c.date === day.date);
  });
}
