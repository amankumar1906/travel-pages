import { formatDay, LIMITS, MAX_BODY_BYTES, samePin, tripSchema } from "@itinerary/schema";
import { changeSchema, type Change } from "./chat.ts";
import { findStop, newKey, reduce, toTrip, type Action, type Doc, type Stop, type StopFields } from "./editor.ts";
import { planStay } from "./stay.ts";

export type ChangePreview = {
  before: Doc;
  next: Doc;
  change: Change;
  key: string;
  day: number;
  rows: { label: string; before: string; after: string }[];
  clearedLegs: number;
  stay?: {
    nightCount: number;
    added: number;
    dates: { checkIn: string; checkOut: string }[];
    notices: string[];
  };
};

export function proposalTouchesDay(change: Change, day: number) {
  return change.kind === "stay"
    ? day >= change.day && change.toDay !== null && day < change.toDay
    : day === change.day || day === change.toDay;
}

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
    if (kind === "replace") {
      if (!patch.name || patch.address === undefined) return null;
      // Two branches can share a name. Require a distinct nonempty address
      // in that case so a redundant replacement cannot erase a saved pin.
      const normalize = (value?: string) => value?.trim().toLowerCase().replace(/\s+/g, " ");
      if (normalize(patch.name) === normalize(target.name) &&
        (!patch.address || normalize(patch.address) === normalize(target.address))) return null;
    }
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

function fits(doc: Doc) {
  const trip = toTrip(doc);
  return tripSchema.safeParse(trip).success && new Blob([JSON.stringify(trip)]).size <= MAX_BODY_BYTES;
}

// A conflicting booking splits a proposed stay into separate check-in/out pairs.
function ranges(indices: number[]) {
  const spans: { first: number; last: number }[] = [];
  for (const index of new Set(indices)) {
    const previous = spans.at(-1);
    if (previous && previous.last + 1 === index) previous.last = index;
    else spans.push({ first: index, last: index });
  }
  return spans;
}

function numbered(label: string, indices: number[]) {
  return label + (new Set(indices).size > 1 ? "s " : " ") + ranges(indices).map(({ first, last }) =>
    first === last ? String(first + 1) : (first + 1) + "–" + (last + 1)).join(", ");
}

function previewStay(doc: Doc, change: Change): ChangePreview | null {
  const plan = planStay(doc.days, change);
  if (!plan || !change.name || (!plan.add.length && !plan.convert.length)) return null;
  const { add, convert, skipped, existing } = plan;
  const overnight = {
    kind: "stay" as const, name: change.name,
    ...(change.address && { address: change.address }), ...(change.pin && { pin: change.pin }),
  };
  let next = doc;
  for (const { first, last } of ranges(add)) {
    const updated = reduce(next, { type: "overnight", day: first, through: last, overnight });
    if (updated === next) return null;
    next = updated;
  }
  // Resolve the original keys before deletion. Indices can shift when several
  // untimed cards for the same hotel were added on the same day.
  for (const { day, stop } of convert) {
    next = reduce(next, { type: "delete", key: doc.days[day].stops[stop].key });
  }
  if (!fits(next)) return null;

  // Extending a stay doesn't mean checking in again on the first new night.
  const nights = [...add, ...existing].sort((a, b) => a - b);
  const dates = ranges(nights).map(({ first, last }) => ({
    checkIn: formatDay(doc.days[first].date), checkOut: formatDay(doc.days[last + 1].date),
  }));
  const converted = convert.map(item => item.day);
  const notices = [];
  if (existing.length) notices.push("Already staying here on " + numbered("Night", existing) + ".");
  if (skipped.length) notices.push("Keeps your other plans for " + numbered("Night", skipped) + ".");
  if (converted.length) {
    const cards = converted.length === 1 ? "stop" : "stops";
    notices.push("Removes the matching hotel " + cards + " on " + numbered("Day", converted) + " to avoid duplicates.");
  }
  const day = Math.min(...add, ...converted);
  return {
    before: doc, next, change, key: "overnight-" + day, day, rows: [],
    clearedLegs: countLegs(doc) - countLegs(next),
    stay: { nightCount: nights.length, added: add.length, dates, notices },
  };
}

/** Prepare a single edit once. The approval handler can commit this exact
 * snapshot if the current document still matches the one used for preview. */
export function previewChange(doc: Doc, input: Change): ChangePreview | null {
  const parsed = changeSchema.safeParse(input);
  if (!parsed.success) return null;
  const change = parsed.data;
  if (change.kind === "stay") return previewStay(doc, change);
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

  if (!fits(next)) return null;
  return { before: doc, next, change, key, day, rows, clearedLegs };
}
