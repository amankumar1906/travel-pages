import { z } from "zod";
import { changeSchema, LIMITS, type Change } from "@itinerary/schema";
import type { ChatInput } from "@itinerary/shared/chat";
import { PlanningError } from "./plan-service.ts";
import { planStay } from "@itinerary/shared/stay";

const date = z.string().nullable();
export const stayTool = {
  description: "Propose a hotel or rental for one or more nights. Use null for both dates for the whole trip. Otherwise use the exact check-in date and exclusive checkout date in YYYY-MM-DD.",
  schema: z.strictObject({
    name: z.string().trim().min(1).max(LIMITS.name),
    address: z.string().trim().max(LIMITS.address).nullable().describe(
      "Copy the saved address exactly. For a new public hotel give at least its neighborhood and city. Null only for a saved place.",
    ),
    checkIn: date, checkOut: date,
  }),
};

export const stayInstructions = `Use set_stay for lodging, including a hotel already listed as an activity. This one proposal covers all requested nights. Use add_stop only for an actual visit or timed appointment, never to repeat a hotel across days. When the traveler says "add it for all days" about a hotel, use set_stay with both dates null. Use the preceding discussion to identify the property and dates. Copy the exact name and public address from the itinerary when available. For a new public hotel always include its neighborhood and city in the address, even if the street address is unknown. Never guess a street number. Checkout is the morning after the final night. Existing overnight plans are protected automatically. If the hotel or date range is unclear, ask one question. No booking is made.`;

const unclear = "Which check-in and checkout dates should I use? Choose consecutive dates within the trip.";

// Dates allow the model to refer directly to the traveler's request. The
// server owns the day indices, so a checkout never becomes another night.
export function stayProposal(args: unknown, input: ChatInput): Change | string {
  const { days } = input;
  const { checkIn, checkOut, name, address } = stayTool.schema.parse(args);
  if ((checkIn === null) !== (checkOut === null)) throw new PlanningError(unclear);
  const day = checkIn === null ? 0 : days.findIndex(d => d.date === checkIn);
  const toDay = checkOut === null ? days.length - 1 : days.findIndex(d => d.date === checkOut);
  if (day < 0 || toDay <= day) throw new PlanningError(unclear);
  const places = days.flatMap(d => d.overnight?.kind === "stay" ? [...d.stops, d.overnight] : d.stops);
  const saved = new Set(places.filter(p => p.name.toLowerCase() === name.toLowerCase() && p.address)
    .map(p => p.address!));
  if (!address && saved.size > 1) return "Which address should I use for this stay?";
  const change = changeSchema.parse({
    kind: "stay", day, toDay, stop: 0, to: null, time: null, notes: null, name,
    address: address || saved.values().next().value || null,
  });
  const plan = planStay(days, change);
  if (!plan) throw new PlanningError(unclear);
  if (plan.add.length || plan.convert.length || partialStayRequest(input, change)) return change;
  return plan.skipped.length
    ? "Those nights already have overnight plans. I left them in place."
    : "That stay is already on your itinerary for every requested night.";
}

// Reject a partial edit rather than widening a model's proposal without
// authorization. A clarification or a corrected stay can use the same loop.
export function partialStayRequest(input: ChatInput, change: Change) {
  const wholeTrip = /\b(?:every (?:day|night)|all (?:the )?(?:days|nights)|(?:whole|entire) trip)\b/i;
  if (input.days.length < 2 || !wholeTrip.test(input.message)) return false;
  if (change.kind === "stay") return change.day !== 0 || change.toDay !== input.days.length - 1;
  if (change.kind !== "add" || change.time) return false;
  return /\b(?:hotel|lodging|hostel|resort|motel|airbnb|check[ -]?out)\b/i.test(
    [input.message, change.name, ...input.history.slice(-4).map(h => h.text),
      ...(input.threadContext?.turns.slice(-2).flatMap(t => [t.answer, t.question]) ?? [])].join(" "));
}
