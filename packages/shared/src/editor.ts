/**
 * The editor's working copy of a trip and every change that can be made to it.
 *
 * Each stop carries a `key` that exists only in the browser. It keeps React
 * rows stable while stops move, and it never reaches the saved document.
 */
import {
  isDayCover,
  LIMITS,
  overnightSchema,
  pinSchema,
  sameOvernight,
  travelSchema,
  type Activity,
  type Day,
  type Overnight,
  type Pin,
  type Travel,
  type Trip,
} from "@itinerary/schema";

export type Stop = Activity & { key: string };
export type DayDoc = Omit<Day, "activities"> & { stops: Stop[] };
export type Doc = Omit<Trip, "days"> & { days: DayDoc[] };

export type StopFields = {
  name: string;
  time: string;
  address: string;
  /** Omit for an unrelated edit. Null removes a pin without changing the address. */
  pin?: Pin | null;
  notes: string;
};

export type Action =
  | { type: "title"; title: string }
  | { type: "cover"; cover?: string }
  | { type: "add"; day: number; key: string; fields: StopFields }
  | { type: "update"; key: string; patch: Partial<StopFields> }
  | { type: "travel"; key: string; travel?: Travel }
  /** A night starts on its day. An optional through index includes the last night. */
  | { type: "overnight"; day: number; overnight?: Overnight; through?: number }
  /** Destination index after removing the dragged stop from its original day. */
  | { type: "drop"; key: string; day: number; index: number }
  | { type: "delete"; key: string }
  | { type: "restore"; day: number; index: number; stop: Stop };

let counter = 0;

/** A key that is unique for this page session. */
export function newKey(): string {
  counter += 1;
  return `stop-${counter}`;
}

export function fromTrip(trip: Trip): Doc {
  return {
    title: trip.title,
    ...(trip.cover !== undefined && { cover: trip.cover }),
    days: trip.days.map(({ activities, ...day }) => ({
      ...day,
      stops: activities.map((activity, index) => {
        const stop = { ...activity, key: newKey() };
        if (index === 0) delete stop.travel;
        return stop;
      }),
    })),
  };
}

/** The document to save: keys removed, text trimmed, blank optionals left out. */
export function toTrip(doc: Doc): Trip {
  return {
    title: doc.title.trim(),
    ...(doc.cover !== undefined && { cover: doc.cover }),
    days: doc.days.map(({ stops, ...day }) => ({
      ...day,
      activities: stops.map((stop, index) => {
        const activity: Activity = { name: stop.name.trim() };
        if (stop.time) activity.time = stop.time;
        const address = stop.address?.trim();
        if (address) activity.address = address;
        if (stop.pin) activity.pin = stop.pin;
        const notes = stop.notes?.trim();
        if (notes) activity.notes = notes;
        if (index > 0 && stop.travel) activity.travel = stop.travel;
        return activity;
      }),
    })),
  };
}

export function findStop(
  doc: Doc,
  key: string,
): { day: number; index: number; stop: Stop } | null {
  for (let day = 0; day < doc.days.length; day += 1) {
    const index = doc.days[day].stops.findIndex((stop) => stop.key === key);
    if (index !== -1) return { day, index, stop: doc.days[day].stops[index] };
  }
  return null;
}

/**
 * Where a new stop belongs in a day. A timed stop goes before the first stop
 * that starts later, so adding by hand keeps the day in time order. A stop
 * without a time, or later than everything else, goes last.
 */
export function insertIndex(stops: ReadonlyArray<Pick<Activity, "time">>, time: string): number {
  if (!time) return stops.length;
  const later = stops.findIndex((stop) => stop.time && stop.time > time);
  return later === -1 ? stops.length : later;
}

function withFields(stop: Stop, patch: Partial<StopFields>): Stop {
  const next: Stop = { ...stop };
  // A stop always keeps a name, so a blank one is ignored.
  if (patch.name !== undefined && patch.name.trim()) next.name = patch.name;
  for (const field of ["time", "address", "notes"] as const) {
    const value = patch[field];
    if (value === undefined) continue;
    if (value === "") delete next[field];
    else next[field] = value;
  }
  // A previous pin cannot follow a changed address. An automatic lookup
  // also used the name, whereas a traveller can rename a hand-picked place.
  const changedAddress = (stop.address ?? "").trim() !== (next.address ?? "").trim();
  const renamedMatch = stop.pin?.source === "auto" && stop.name.trim() !== next.name.trim();
  if (patch.pin === null || changedAddress || renamedMatch) delete next.pin;
  if (patch.pin) {
    const pin = pinSchema.safeParse(patch.pin);
    if (pin.success) next.pin = pin.data;
  }
  return next;
}

/** Confirming a match at the same coordinates does not change the journey. */
export function sameTravelEndpoint(before: Activity, after: Activity): boolean {
  return before.pin?.lat === after.pin?.lat && before.pin?.lon === after.pin?.lon
    && before.name.trim() === after.name.trim()
    && (before.address ?? "").trim() === (after.address ?? "").trim();
}

/** A travel leg is valid only while both endpoints stay together, in the same order. */
function replaceDay(doc: Doc, day: number, stops: Stop[]): Doc {
  const previous = doc.days[day].stops;
  const positions = new Map(previous.map((stop, index) => [stop.key, index]));
  const updated = stops.map((stop, index) => {
    if (!stop.travel) return stop;
    const old = positions.get(stop.key);
    if (
      index > 0 && old !== undefined && old > 0
      && previous[old - 1].key === stops[index - 1].key
      && sameTravelEndpoint(previous[old], stop)
      && sameTravelEndpoint(previous[old - 1], stops[index - 1])
    ) return stop;
    const clean = { ...stop };
    delete clean.travel;
    return clean;
  });
  const days = [...doc.days];
  days[day] = { ...days[day], stops: updated };
  return { ...doc, days };
}

export function reduce(doc: Doc, action: Action): Doc {
  switch (action.type) {
    case "title":
      return action.title.trim() ? { ...doc, title: action.title } : doc;

    case "cover": {
      if (doc.cover === action.cover) return doc;
      if (action.cover !== undefined && !isDayCover(action.cover)) return doc;
      const updated = { ...doc };
      if (action.cover === undefined) delete updated.cover;
      else updated.cover = action.cover;
      return updated;
    }

    case "add": {
      const target = doc.days[action.day];
      if (!target || !action.fields.name.trim()) return doc;
      const stop = withFields({ key: action.key, name: "" }, action.fields);
      const stops = [...target.stops];
      stops.splice(insertIndex(stops, action.fields.time), 0, stop);
      return replaceDay(doc, action.day, stops);
    }

    case "update": {
      const found = findStop(doc, action.key);
      if (!found) return doc;
      const stops = [...doc.days[found.day].stops];
      stops[found.index] = withFields(found.stop, action.patch);
      return replaceDay(doc, found.day, stops);
    }

    case "overnight": {
      const { day, through = day } = action;
      if (!Number.isInteger(day) || !Number.isInteger(through) || day < 0 ||
        through < day || through >= doc.days.length - 1) return doc;
      const plan = overnightSchema.optional().safeParse(action.overnight);
      if (!plan.success) return doc;
      const original = doc.days[day].overnight;
      const days = [...doc.days];
      let changed = false;
      for (let i = day; i <= through; i++) {
        const current = days[i].overnight;
        if (sameOvernight(current, plan.data)) continue;
        // A range edit can fill open nights or replace the original stay as a unit.
        if (current && !sameOvernight(current, original)) return doc;
        changed = true;
        days[i] = { ...days[i] };
        if (plan.data) days[i].overnight = plan.data;
        else delete days[i].overnight;
      }
      return changed ? { ...doc, days } : doc;
    }

    case "travel": {
      const found = findStop(doc, action.key);
      if (!found || found.index === 0) return doc;
      const updated = { ...found.stop };
      if (action.travel === undefined) {
        if (!updated.travel) return doc;
        delete updated.travel;
      } else {
        const result = travelSchema.safeParse(action.travel);
        if (!result.success) return doc;
        updated.travel = result.data;
      }
      const stops = [...doc.days[found.day].stops];
      stops[found.index] = updated;
      return replaceDay(doc, found.day, stops);
    }

    case "drop": {
      const { day, index } = action;
      if (!Number.isInteger(day) || !Number.isInteger(index) || index < 0) return doc;
      const target = doc.days[day];
      const found = findStop(doc, action.key);
      if (!target || !found) return doc;
      const sameDay = found.day === day;
      const remaining = target.stops.length - (sameDay ? 1 : 0);
      if (index > remaining || remaining >= LIMITS.activitiesPerDay) return doc;
      if (sameDay && index === found.index) return doc;

      const source = [...doc.days[found.day].stops];
      source.splice(found.index, 1);
      const destination = sameDay ? source : [...target.stops];
      destination.splice(index, 0, found.stop);
      const without = sameDay ? doc : replaceDay(doc, found.day, source);
      return replaceDay(without, day, destination);
    }

    case "delete": {
      const found = findStop(doc, action.key);
      if (!found) return doc;
      return replaceDay(
        doc,
        found.day,
        doc.days[found.day].stops.filter((stop) => stop.key !== action.key),
      );
    }

    case "restore": {
      const target = doc.days[action.day];
      if (!target || findStop(doc, action.stop.key)) return doc;
      const stops = [...target.stops];
      stops.splice(Math.min(action.index, stops.length), 0, action.stop);
      return replaceDay(doc, action.day, stops);
    }
  }
}
