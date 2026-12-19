import { z } from "zod";
import { preferenceText, progressSchema } from "./planning.ts";
import { LIMITS } from "./trip.ts";

// Null leaves an existing field alone. An empty string explicitly clears it.
// Every turn can propose at most one mutation. Coordinates are zero-based.
export const changeSchema = z.strictObject({
  kind: z.enum(["update", "replace", "add", "move", "remove"]),
  day: z.int().nonnegative(),
  stop: z.int().nonnegative(),
  toDay: z.int().nonnegative().nullable(),
  to: z.int().nonnegative().nullable(),
  name: z.string().max(LIMITS.name).nullable(),
  address: z.string().max(LIMITS.address).nullable(),
  time: z.string().regex(/^(?:([01]\d|2[0-3]):[0-5]\d)?$/).nullable(),
  notes: z.string().max(LIMITS.notes).nullable(),
});
export type Change = z.infer<typeof changeSchema>;

const suggestionSchema = z.strictObject({
  kind: z.enum(["tip", "move", "place"]),
  day: z.int().nonnegative(), stop: z.int().nonnegative(), to: z.int(),
  title: z.string().min(1).max(100), reason: z.string().min(1).max(480),
  name: z.string().max(LIMITS.name), address: z.string().max(LIMITS.address),
});

const exchange = z.strictObject({
  question: z.string().max(1600),
  answer: z.string().max(6000),
  focus: z.string().max(240).optional(),
});

// The trip link identifies the entire thread. No local keys, map results,
// streaming fragments or unsubmitted drafts belong in the saved record.
export const threadSchema = z.strictObject({
  preferences: preferenceText.optional(),
  planning: progressSchema.optional(),
  reviewed: z.boolean(),
  suggestions: z.array(suggestionSchema).max(4),
  dismissed: z.array(z.string().max(80)).max(256),
  turns: z.array(exchange.extend({
    outcome: z.enum(["applied", "undone"]).optional(),
  })).max(40),
  pending: exchange.extend({ change: changeSchema }).nullable(),
});
export type Thread = z.infer<typeof threadSchema>;
export type Turn = Thread["turns"][number];
export type Suggestion = z.infer<typeof suggestionSchema>;
