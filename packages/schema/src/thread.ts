import { z } from "zod";
import { preferenceText, progressSchema } from "./planning.ts";
import { LIMITS, pinSchema, travelSchema } from "./trip.ts";

// The approval preview carries only measured durations for the two affected
// connections. These are server results, never arguments to an AI tool.
const journey = travelSchema.extend({
  mode: z.enum(["walk", "drive"]),
  minutes: z.int().positive(),
  source: z.literal("route"),
});

// Null leaves an existing field alone. An empty string explicitly clears it.
// Every turn can propose at most one mutation. Day and stop indices are zero-based.
export const changeSchema = z.strictObject({
  kind: z.enum(["update", "replace", "add", "move", "remove"]),
  day: z.int().nonnegative(),
  stop: z.int().nonnegative(),
  toDay: z.int().nonnegative().nullable(),
  to: z.int().nonnegative().nullable(),
  name: z.string().max(LIMITS.name).nullable(),
  address: z.string().max(LIMITS.address).nullable(),
  // Only the server's place matcher attaches a pin to a proposed venue.
  pin: pinSchema.extend({ source: z.literal("auto") }).optional(),
  journeys: z.strictObject({ inbound: journey.optional(), outbound: journey.optional() }).optional(),
  time: z.string().regex(/^(?:([01]\d|2[0-3]):[0-5]\d)?$/).nullable(),
  notes: z.string().max(LIMITS.notes).nullable(),
}).refine(change => !change.pin || change.kind === "add" || change.kind === "replace", {
  path: ["pin"], message: "A pin can only accompany a new or replacement stop.",
}).refine(change => !change.journeys || (change.pin && (change.journeys.inbound || change.journeys.outbound)), {
  path: ["journeys"], message: "Only a pinned proposal can include measured travel.",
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

// The trip link identifies the entire thread. No local keys, raw map results,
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
