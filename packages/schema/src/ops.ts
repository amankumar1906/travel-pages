import { z } from "zod";

// Summary events and runs use a closed vocabulary on both sides of the API.
// No URLs, payloads, exception messages, user IDs or itinerary IDs.
const count = z.int().nonnegative();
const evaluation = z.strictObject({
  check: z.enum(["dates", "outline", "coverage", "order", "connections", "grounding", "target", "booking", "budget", "completion", "memory", "sources"]),
  pass: z.boolean(),
});
const span = z.strictObject({
  kind: z.enum(["model", "maps", "weather", "route", "place", "repair", "verify", "proposal", "memory", "web"]),
  call: z.int().positive().optional(),
  startMs: count,
  durationMs: count,
  ok: z.boolean(),
});

export const opsEventSchema = z.strictObject({
  id: z.uuid(),
  task: z.enum(["brief", "draft", "chat", "booking", "review", "estimate", "play", "places"]),
  outcome: z.enum(["ok", "failed", "cancelled", "limited", "invalid"]),
  status: count.max(599),
  durationMs: count,
  modelCalls: count,
  capture: z.literal("operator").optional(),
  // Older traces have no memory counters. Never accept the summary or turns here.
  historyTokens: count.optional(),
  historyEntries: count.optional(),
  foldedTurns: count.optional(),
  memoryUsed: z.boolean().optional(),
  webSources: count.max(5).optional(),
  webOutcome: z.enum(["cited", "uncited", "continued", "failed", "skipped", "empty", "placeholder", "invalid"]).optional(),
  mapsCalls: count,
  tools: count,
  days: count,
  stops: count,
  pins: count,
  legs: count,
  routed: count,
  repairs: count,
  adjusted: count,
  conflicts: count,
  savedMinutes: count,
  proposal: z.boolean(),
  issue: z.enum(["none", "validation", "quota", "upstream", "incomplete", "timeout", "cancelled", "internal"]),
  evaluations: z.array(evaluation).max(64),
  spans: z.array(span).max(64),
});

const scenarios = z.enum([
  "la_dates", "clarification", "la_draft", "park_swap", "flight", "detour", "hotel_stay", "web_hours", "nearby_backup",
  "memory_recall", "memory_correction", "memory_avoid", "memory_board",
]);
export const EVAL_CASE_COUNT = scenarios.options.length;
const scenarioResult = z.strictObject({
  scenario: scenarios,
  traceId: z.uuid().optional(),
  pass: z.boolean(),
  durationMs: count,
  result: z.enum(["passed", "mismatch", "unavailable"]),
}).refine(item => item.pass === (item.result === "passed"));

export const opsRunSchema = z.strictObject({
  id: z.uuid(),
  version: z.string().regex(/^[a-f0-9]{7,12}$/),
  cases: z.array(scenarioResult).min(1).max(EVAL_CASE_COUNT)
    .refine(items => new Set(items.map(item => item.scenario)).size === items.length),
});

export const opsSnapshotSchema = z.strictObject({
  asOf: z.iso.datetime(),
  hours: z.literal([1, 24, 168]),
  events: z.array(opsEventSchema.extend({ at: z.iso.datetime() })).max(500),
  runs: z.array(opsRunSchema.extend({ at: z.iso.datetime() })).max(12),
  truncated: z.boolean(),
});

export type OpsEvent = z.infer<typeof opsEventSchema>;
export type OpsRun = z.infer<typeof opsRunSchema>;
export type OpsSnapshot = z.infer<typeof opsSnapshotSchema>;

// Only a separate, short-lived detail lookup carries the sanitized model I/O.
// Call indexes refer to start order even when responses finish out of order.
const modelCall = z.strictObject({
  index: z.int().positive(),
  model: z.string().min(1).max(160),
  request: z.string().max(60_000),
  response: z.string().max(60_000),
  status: z.enum(["completed", "failed", "incomplete"]),
  inputTokens: count.optional(),
  outputTokens: count.optional(),
  cachedTokens: count.optional(),
  durationMs: count,
  truncated: z.boolean().optional(),
});

export const opsDetailsSchema = z.strictObject({
  id: z.uuid(),
  source: z.enum(["evaluation", "operator"]),
  calls: z.array(modelCall).min(1).max(8)
    .refine(items => new Set(items.map(item => item.index)).size === items.length),
});
export type OpsDetails = z.infer<typeof opsDetailsSchema>;
