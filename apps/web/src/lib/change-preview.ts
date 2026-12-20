import { LIMITS, MAX_BODY_BYTES, samePin, tripSchema } from "@itinerary/schema";
import { changeSchema, type Change } from "./chat";
import { findStop, newKey, reduce, toTrip, type Action, type Doc, type Stop, type StopFields } from "./editor";

export type ChangePreview = {
  before: Doc;
  next: Doc;
  change: Change;
  key: string;
  day: number;
  rows: { label: string; before: string; after: string }[];
  clearedLegs: number;
};

const fields = ["name", "time", "address", "notes"] as const;

type CardAction = Extract<Action, { type: "add" | "update" | "drop" | "delete" }>;

function actionFor(doc: Doc, change: Change): CardAction | null {
  const { day, kind, toDay, to } = change;
  const stops = doc.days[day]?.stops;
  if (!stops) return null;

  const patch: Partial<StopFields> = {};
  for (const field of fields) {
    const value = change[field];
    if (value === null) continue;
    // Only an explicit empty string may erase a value.
    if (!value.trim() && (field === "name" || value !== "")) return null;
    patch[field] = value.trim();
  }
  if (kind !== "move" && (toDay !== null || to !== null)) return null;
  if (kind === "add") {
    if (!patch.name || stops.length >= LIMITS.activitiesPerDay) return null;
    return {
      type: "add", day, key: newKey(),
      fields: { name: patch.name, time: patch.time ?? "", address: patch.address ?? "", notes: patch.notes ?? "", pin: change.pin },
    };
  }

  const target = stops[change.stop];
  if (!target) return null;
  const { key } = target;
  if (kind === "update" || kind === "replace") {
    if (kind === "replace" && (!patch.name || patch.name === target.name.trim() || patch.address === undefined)) return null;
    // Different places can have the same address, e.g. two shops in a market.
    if (kind === "replace") patch.pin = change.pin ?? null;
    return { type: "update", key, patch };
  }
  // Moving or removing a stop cannot also rewrite its fields.
  if (Object.keys(patch).length) return null;
  if (kind === "remove") return { type: "delete", key };
  if (toDay === null || to === null) return null;
  return { type: "drop", key, day: toDay, index: to };
}

function position(doc: Doc, day: number, index: number) {
  const stops = doc.days[day].stops;
  const anchor = index ? "after " + stops[index - 1].name : stops[1] ? "before " + stops[1].name : "";
  return "Day " + (day + 1) + ", stop " + (index + 1) + (anchor ? " · " + anchor : "");
}

function fieldChanges(before?: Stop, after?: Stop): ChangePreview["rows"] {
  const rows: ChangePreview["rows"] = [];
  for (const field of fields) {
    const oldValue = before?.[field]?.trim() ?? "";
    const newValue = after?.[field]?.trim() ?? "";
    if (oldValue !== newValue) {
      rows.push({ label: field[0].toUpperCase() + field.slice(1), before: oldValue, after: newValue });
    }
  }
  if (after && !samePin(before?.pin, after.pin)) {
    const old = before?.pin;
    const pin = after.pin;
    const samePlace = old && pin && old.lat === pin.lat && old.lon === pin.lon;
    rows.push({
      label: "Location", before: old ? "Pinned" : before ? "Unpinned" : "",
      after: !pin ? "Unpinned" : !old ? "Pinned" : samePlace ? "Same location" : "New pin",
    });
  }
  return rows;
}

function countLegs(doc: Doc) {
  return doc.days.reduce((sum, day) => sum + day.stops.filter(stop => stop.travel).length, 0);
}

/** Prepare a single edit once. The approval handler can commit this exact
 * snapshot if the current document still matches the one used for preview. */
export function previewChange(doc: Doc, input: Change): ChangePreview | null {
  const parsed = changeSchema.safeParse(input);
  if (!parsed.success) return null;
  const change = parsed.data;
  const action = actionFor(doc, change);
  if (!action) return null;

  let next = reduce(doc, action);
  if (next === doc) return null;
  const { key } = action;
  const { day, stop } = change;
  const previous = change.kind === "add" ? undefined : doc.days[day].stops[stop];
  const target = findStop(next, key);
  const rows = change.kind === "move" && target
    ? [{ label: "Position", before: position(doc, day, stop), after: position(next, target.day, target.index) }]
    : fieldChanges(previous, target?.stop);
  if (!rows.length) return null;

  // The editor invalidates the previous connections first. Only put back
  // routes measured for the new position, as part of the same approval.
  let clearedLegs = countLegs(doc) - countLegs(next);
  if (change.journeys && target) {
    const stops = next.days[day].stops;
    const { inbound, outbound } = change.journeys;
    if ((inbound && target.index === 0) || (outbound && !stops[target.index + 1])) return null;
    for (const [offset, travel] of [inbound, outbound].entries()) {
      if (!travel) continue;
      const destination = stops[target.index + offset];
      const previousLeg = doc.days[day].stops.find(s => s.key === destination.key)?.travel;
      if (previousLeg && !destination.travel) clearedLegs--;
      next = reduce(next, { type: "travel", key: destination.key, travel });
    }
  }

  const trip = toTrip(next);
  if (!tripSchema.safeParse(trip).success || new Blob([JSON.stringify(trip)]).size > MAX_BODY_BYTES) return null;
  return { before: doc, next, change, key, day, rows, clearedLegs };
}
