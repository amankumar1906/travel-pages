/**
 * The editor's working copy of a trip and every change that can be made to it.
 *
 * Each stop carries a `key` that exists only in the browser. It keeps React
 * rows stable while stops move, and it never reaches the saved document.
 */
import { isDayCover, LIMITS, type Activity, type Day, type Trip } from "@itinerary/schema";

export type Stop = Activity & { key: string };
export type DayDoc = Omit<Day, "activities"> & { stops: Stop[] };
export type Doc = Omit<Trip, "days"> & { days: DayDoc[] };

export type StopFields = {
  name: string;
  time: string;
  address: string;
  notes: string;
};

export type Action =
  | { type: "title"; title: string }
  | { type: "cover"; cover?: string }
  | { type: "add"; day: number; key: string; fields: StopFields }
  | { type: "update"; key: string; patch: Partial<StopFields> }
  | { type: "move"; key: string; by: -1 | 1 }
  | { type: "moveToDay"; key: string; day: number }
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
      stops: activities.map((activity) => ({ ...activity, key: newKey() })),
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
      activities: stops.map((stop) => {
        const activity: Activity = { name: stop.name.trim() };
        if (stop.time) activity.time = stop.time;
        const address = stop.address?.trim();
        if (address) activity.address = address;
        const notes = stop.notes?.trim();
        if (notes) activity.notes = notes;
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
export function insertIndex(stops: ReadonlyArray<Stop>, time: string): number {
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
  return next;
}

function replaceDay(doc: Doc, day: number, stops: Stop[]): Doc {
  return {
    ...doc,
    days: doc.days.map((current, index) =>
      index === day ? { ...current, stops } : current,
    ),
  };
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

    case "move": {
      const found = findStop(doc, action.key);
      if (!found) return doc;
      const stops = [...doc.days[found.day].stops];
      const to = found.index + action.by;
      if (to < 0 || to >= stops.length) return doc;
      [stops[found.index], stops[to]] = [stops[to], stops[found.index]];
      return replaceDay(doc, found.day, stops);
    }

    case "moveToDay": {
      const found = findStop(doc, action.key);
      if (!found || found.day === action.day || !doc.days[action.day]) return doc;
      const without = replaceDay(
        doc,
        found.day,
        doc.days[found.day].stops.filter((stop) => stop.key !== action.key),
      );
      return replaceDay(without, action.day, [
        ...without.days[action.day].stops,
        found.stop,
      ]);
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
      const days = [...doc.days];
      if (!sameDay) days[found.day] = { ...days[found.day], stops: source };
      days[day] = { ...target, stops: destination };
      return { ...doc, days };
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
