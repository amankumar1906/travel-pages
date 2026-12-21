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
  kind: z.enum(["update", "replace", "add", "move", "remove", "stay"]),
  day: z.int().nonnegative(),
  stop: z.int().nonnegative(),
  // For stays, day is check-in and toDay is checkout (exclusive).
  toDay: z.int().nonnegative().nullable(),
  to: z.int().nonnegative().nullable(),
  name: z.string().max(LIMITS.name).nullable(),
  address: z.string().max(LIMITS.address).nullable(),
  // Only the server's place matcher attaches a pin to a proposed venue.
  pin: pinSchema.extend({ source: z.literal("auto") }).optional(),
  journeys: z.strictObject({ inbound: journey.optional(), outbound: journey.optional() }).optional(),
  time: z.string().regex(/^(?:([01]\d|2[0-3]):[0-5]\d)?$/).nullable(),
  notes: z.string().max(LIMITS.notes).nullable(),
}).refine(change => change.kind !== "stay" || (
  change.name?.trim() && change.toDay !== null && change.toDay > change.day &&
  change.stop === 0 && change.to === null && change.time === null && change.notes === null && !change.journeys
), { message: "Choose a place, check-in day and later checkout day." })
  .refine(change => !change.pin || change.kind === "add" || change.kind === "replace" || change.kind === "stay", {
    path: ["pin"], message: "A pin can only accompany a stay, new stop or replacement.",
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

// Sources are shared by everyone with the itinerary link. Only render normal
// public HTTPS links, never userinfo, IP hosts, local addresses or signed URLs.
const credential = /(?:token|apikey|password|secret|credential|signature|sessionid|^key|^auth|^session|^sig|^code|^pnr)$/i;
function publicLink(value: string) {
  if (!/^https:\/\//i.test(value) || /[\s\\]/.test(value)) return false;
  let url: URL;
  try { url = new URL(value); } catch { return false; }
  if (url.username || url.password || url.port || !z.regexes.domain.test(url.hostname) ||
      /\.(localhost|local|localdomain|lan|home|internal|arpa|onion)$/.test(url.hostname)) return false;
  for (const params of [url.searchParams, new URLSearchParams(url.hash.slice(1))]) {
    for (const key of params.keys()) if (credential.test(key.replace(/[-_.]/g, ""))) return false;
  }
  return true;
}

export const webSourceSchema = z.strictObject({
  title: z.string().trim().min(1).max(240),
  url: z.string().max(2048).refine(publicLink),
});
export const webSourcesSchema = z.array(webSourceSchema).min(1).max(5);
export type WebSource = z.infer<typeof webSourceSchema>;

const exchange = z.strictObject({
  question: z.string().max(1600),
  answer: z.string().max(6000),
  focus: z.string().max(240).optional(),
  booking: z.boolean().optional(),
  sources: webSourcesSchema.optional(),
});

// Memory travels with the versioned conversation. covered is the number of
// oldest retained turns already condensed into the summary, never a global ID.
const facts = z.array(z.string().trim().min(1).max(140)).max(6);
export const tripMemorySchema = z.strictObject({
  preferences: facts, constraints: facts, avoid: facts, decisions: facts,
});
export type TripMemory = z.infer<typeof tripMemorySchema>;
export const memoryStateSchema = z.strictObject({
  summary: tripMemorySchema, covered: z.int().min(0).max(40),
});
export type MemoryState = z.infer<typeof memoryStateSchema>;
const turn = exchange.extend({
  outcome: z.enum(["applied", "undone"]).optional(),
});
export const threadContextSchema = z.strictObject({
  turns: z.array(turn.omit({ sources: true })).max(40),
  memory: memoryStateSchema.optional(),
})
  .refine(t => (t.memory?.covered ?? 0) <= t.turns.length);
export type ThreadContext = z.infer<typeof threadContextSchema>;

// The trip link identifies the entire thread. No local keys, raw map results,
// streaming fragments or unsubmitted drafts belong in the saved record.
export const threadSchema = z.strictObject({
  preferences: preferenceText.optional(),
  planning: progressSchema.optional(),
  reviewed: z.boolean(),
  suggestions: z.array(suggestionSchema).max(4),
  dismissed: z.array(z.string().max(80)).max(256),
  turns: z.array(turn).max(40),
  memory: memoryStateSchema.optional(),
  pending: exchange.extend({ change: changeSchema }).nullable(),
}).refine(t => (t.memory?.covered ?? 0) <= t.turns.length);
export type Thread = z.infer<typeof threadSchema>;
export type Turn = Thread["turns"][number];
export type Suggestion = z.infer<typeof suggestionSchema>;
