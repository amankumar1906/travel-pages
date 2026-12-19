import { z } from "zod";
import { countDays, eachDate, isIsoDate } from "./dates.ts";
import { COVER_IDS, type Trip } from "./trip.ts";

export const MAX_DRAFT_DAYS = 14;
export const headingList = z.array(z.string().trim().min(1).max(120)).min(1).max(MAX_DRAFT_DAYS);
export const preferenceText = z.string().trim().min(1).max(1000);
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
  headings: headingList,
}).refine(p => countDays(p.start, p.end) === p.headings.length, "The daily plan must match the dates.");
export type Plan = z.infer<typeof planSchema>;

export const startDraftSchema = z.strictObject({
  plan: planSchema,
  turns: z.array(briefTurn).min(1).max(9),
});
export const progressSchema = z.strictObject({
  headings: headingList,
  nextDay: z.int().min(0).max(MAX_DRAFT_DAYS - 1),
  reasons: z.array(z.string().trim().min(1).max(300)).max(MAX_DRAFT_DAYS - 1),
}).refine(p => p.nextDay === p.reasons.length && p.nextDay < p.headings.length);
export type Progress = z.infer<typeof progressSchema>;

// Never resume into a day with existing user content. The itinerary itself
// supplies the dates, so a saved checkpoint can't target a different range.
export function matchesProgress(trip: Trip, progress: Progress) {
  const days = trip.days;
  if (!days.length || days.length !== progress.headings.length || !trip.cover) return false;
  if (countDays(days[0].date, days[days.length - 1].date) !== days.length) return false;
  const dates = eachDate(days[0].date, days[days.length - 1].date);
  return dates.length === days.length && days.every((day, index) =>
    day.date === dates[index] && (index < progress.nextDay ? day.activities.length > 0 : !day.activities.length));
}
