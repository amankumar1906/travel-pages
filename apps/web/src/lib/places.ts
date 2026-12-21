import { pinSchema, type Pin } from "@itinerary/schema";
import { z } from "zod";

import { MAX_PIN_LOOKUPS } from "@itinerary/shared/places";
export * from "@itinerary/shared/places";

export async function findMissingPins(places: { name: string; address?: string }[], signal: AbortSignal): Promise<(Pin | null)[]> {
  if (!places.length) return [];
  if (places.length > MAX_PIN_LOOKUPS) throw new Error("Try fewer places at once.");
  const response = await fetch("/api/places", {
    method: "POST", headers: { "Content-Type": "application/json" }, signal,
    body: JSON.stringify({ places: places.map(({ name, address }) => ({ name, address })) }),
  });
  if (response.status === 429) throw new Error("Too many searches. Try again in a minute.");
  const pins = z.array(pinSchema.extend({ source: z.literal("auto") }).nullable()).length(places.length);
  const result = response.ok && z.strictObject({ pins }).safeParse(await response.json().catch(() => null));
  if (!result || !result.success) throw new Error("Couldn’t check those places. Try again or pin them manually.");
  return result.data.pins;
}
