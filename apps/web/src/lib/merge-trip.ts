import { LIMITS, sameOvernight, samePin, type Activity, type Travel, type Trip } from "@itinerary/schema";
import { sameTravelEndpoint } from "@itinerary/shared/editor";

function sameTravel(a?: Travel, b?: Travel) {
  return a?.mode === b?.mode && a?.minutes === b?.minutes && a?.km === b?.km && a?.source === b?.source;
}

function samePlace(a: Activity, b: Activity) {
  return a.name === b.name && a.address === b.address && samePin(a.pin, b.pin);
}

function sameStop(a: Activity, b: Activity) {
  return samePlace(a, b) && a.time === b.time && a.notes === b.notes && sameTravel(a.travel, b.travel);
}

function sameList(a: Activity[], b: Activity[], equal = sameStop) {
  return a.length === b.length && a.every((stop, i) => equal(stop, b[i]));
}

const sameOrder = (a: Activity[], b: Activity[]) => sameList(a, b, (left, right) => left.name === right.name);

export function sameDay(a: Trip["days"][number], b: Trip["days"][number]) {
  return a.date === b.date && a.cover === b.cover && sameOvernight(a.overnight, b.overnight) &&
    sameList(a.activities, b.activities);
}

export function sameDays(a: Trip["days"], b: Trip["days"]) {
  return a.length === b.length && a.every((day, i) => sameDay(day, b[i]));
}

export function sameTrip(a: Trip, b: Trip) {
  return a.title === b.title && a.cover === b.cover && sameDays(a.days, b.days);
}

// Stops have only browser-local IDs. A name can identify a row within a day
// only when it is unique. Never match two anonymous "Lunch" rows by index.
function positions(stops: Activity[]) {
  const index = new Map<string, number>();
  stops.forEach(({ name }, i) => index.set(name, index.has(name) ? -1 : i));
  return index;
}

// Insertions in different slots commute. For a shared slot, merge two queues
// by start time without changing either contributor's existing order.
function combineAdditions(base: Activity[], mine: Activity[], latest: Activity[]) {
  const known = new Set(base.map(s => s.name));
  const additions = (list: Activity[]) => list.filter(s => !known.has(s.name));
  if (![mine, latest].every(list => sameOrder(base, list.filter(s => known.has(s.name))))) return;
  const added = new Set(additions(mine).map(s => s.name));
  if (additions(latest).some(s => added.has(s.name))) return;
  if (mine.length + latest.length - base.length > LIMITS.activitiesPerDay) return;

  const stops: Activity[] = [];
  let i = 0, j = 0;
  while (i < mine.length || j < latest.length) {
    const a = mine[i], b = latest[j];
    if (a && b && a.name === b.name) {
      stops.push(a);
      i++;
      j++;
    } else if (!b || known.has(b.name) || (a && !known.has(a.name) && (a.time ?? "24:00") < (b.time ?? "24:00"))) {
      stops.push(a);
      i++;
    } else {
      stops.push(b);
      j++;
    }
  }
  return stops;
}

// A move touches both a source and a destination. Choosing a local order
// at just one end could lose or duplicate a stop. Connect only days linked
// by a move, leaving unrelated additions on other days independent.
function moveGroups(base: Trip, ...sides: Trip[]) {
  const groups = new Map<number, Set<number>>();
  function link(from: number[], to: number[]) {
    if (!from.length || !to.length) return;
    const linked = new Set<number>();
    for (const day of [...from, ...to]) {
      for (const member of groups.get(day) ?? [day]) linked.add(member);
    }
    if (linked.size > 1) for (const day of linked) groups.set(day, linked);
  }
  for (const side of sides) {
    const changes = new Map<string, { from: number[]; to: number[] }>();
    side.days.forEach(({ activities }, i) => {
      const before = base.days[i].activities;
      if (sameOrder(before, activities)) return;
      const counts = new Map<string, number>();
      for (const s of before) counts.set(s.name, (counts.get(s.name) ?? 0) + 1);
      for (const s of activities) counts.set(s.name, (counts.get(s.name) ?? 0) - 1);
      for (const [name, delta] of counts) {
        if (!delta) continue;
        const change = changes.get(name) ?? { from: [], to: [] };
        const days = delta > 0 ? change.from : change.to;
        for (let n = 0; n < Math.abs(delta); n++) days.push(i);
        changes.set(name, change);
      }
    });
    // Any leftover removal + insertion could be a move with a rename.
    const removed: number[] = [], added: number[] = [];
    for (const { from, to } of changes.values()) {
      link(from, to);
      if (from.length > to.length) removed.push(...from);
      if (to.length > from.length) added.push(...to);
    }
    link(removed, added);
  }
  return [...new Set(groups.values())].map(days => [...days].sort((a, b) => a - b));
}

/** Three-way merge against the exact snapshot the visitor started editing.
 * A non-empty conflict list requires confirmation before saving the result.
 * Local values win only the disputed fields or inseparable stop arrangements. */
export function mergeTrip(base: Trip, mine: Trip, latest: Trip): { trip: Trip; conflicts: string[] } {
  const conflicts = new Set<string>();
  function choose<T>(label: string, before: T, local: T, remote: T, equal: (x: T, y: T) => boolean = Object.is): T {
    if (equal(local, before)) return remote;
    if (!equal(remote, before) && !equal(local, remote)) conflicts.add(label);
    return local;
  }

  const title = choose("Trip title", base.title, mine.title, latest.title);
  const cover = choose("Cover photo", base.cover, mine.cover, latest.cover);
  const trip: Trip = { title, ...(cover !== undefined && { cover }), days: [] };
  const sameDates = (t: Trip) => t.days.length === base.days.length && t.days.every((d, i) => d.date === base.days[i].date);
  if (!sameDates(mine) || !sameDates(latest)) {
    trip.days = choose("Trip dates and days", base.days, mine.days, latest.days, sameDays);
    return { trip, conflicts: [...conflicts] };
  }

  const localOrder = new Set<number>();
  const layouts = base.days.map((day, i) => {
    const original = day.activities, local = mine.days[i].activities, remote = latest.days[i].activities;
    if (sameList(local, remote) || sameList(original, remote)) return local;
    if (sameList(original, local)) return remote;

    const changed = (side: Activity[], other: Activity[]) => original.some(stop => {
      const after = side.find(s => s.name === stop.name);
      return after && !sameStop(stop, after) && !other.some(s => s.name === stop.name);
    });
    const duplicate = [original, local, remote].some(list => positions(list).size !== list.length);
    if (!duplicate && !changed(local, remote) && !changed(remote, local)) {
      if (sameOrder(original, local)) return remote;
      if (sameOrder(original, remote)) return local;
      if (sameOrder(local, remote)) {
        // New rows with the same name but different content have no common ancestor.
        if (local.every((s, j) => original.some(o => o.name === s.name) || sameStop(s, remote[j]))) return local;
      }
      const combined = combineAdditions(original, local, remote);
      if (combined) return combined;
    }
    localOrder.add(i);
    conflicts.add("Day " + (i + 1) + " · Stops");
    return local;
  });

  for (const group of moveGroups(base, mine, latest)) {
    const matches = (left: Trip, right: Trip) => group.every(i => sameOrder(left.days[i].activities, right.days[i].activities));
    if (group.some(i => localOrder.has(i)) || (!matches(base, mine) && !matches(base, latest) && !matches(mine, latest))) {
      for (const i of group) {
        localOrder.add(i);
        conflicts.delete("Day " + (i + 1) + " · Stops");
      }
      conflicts.add(group.map(i => "Day " + (i + 1)).join(" & ") + " · Moved stops");
    }
  }

  trip.days = base.days.map(({ date, cover, activities: original }, day) => {
    const label = "Day " + (day + 1);
    const local = mine.days[day].activities, remote = latest.days[day].activities;
    const photo = choose(label + " · Cover", cover, mine.days[day].cover, latest.days[day].cover);
    const overnight = choose(label + " · Overnight", base.days[day].overnight,
      mine.days[day].overnight, latest.days[day].overnight, sameOvernight);
    const order = localOrder.has(day) ? local : layouts[day];
    const old = positions(original), left = positions(local), right = positions(remote);
    const activities: Activity[] = [];
    for (const row of order) {
      const i = old.get(row.name) ?? -1, j = left.get(row.name) ?? -1, k = right.get(row.name) ?? -1;
      const before = original[i], a = local[j], b = remote[k];
      const stop = { ...row };
      const prefix = label + " · " + row.name + " · ";
      if (before && a && b) {
        for (const field of ["time", "notes"] as const) {
          const value = choose(prefix + field[0].toUpperCase() + field.slice(1), before[field], a[field], b[field]);
          if (value === undefined) delete stop[field];
          else stop[field] = value;
        }
        // An address and pin describe one location. Never pair coordinates
        // picked by one visitor with an address entered by another.
        const place = choose(prefix + "Location", before, a, b, samePlace);
        if (place.address !== undefined) stop.address = place.address;
        else delete stop.address;
        if (place.pin) stop.pin = place.pin;
        else delete stop.pin;
        const travel = choose(prefix + "Travel", before.travel, a.travel, b.travel, sameTravel);
        if (travel) stop.travel = travel;
        else delete stop.travel;
      }

      // A leg belongs to a pair of places, never just its destination.
      // A merged address or an insertion can invalidate even a fresh estimate.
      if (stop.travel) {
        const from = activities.at(-1);
        const fits = (list: Activity[], index: number) => index > 0 && from && sameTravelEndpoint(stop, list[index]) &&
          sameTravelEndpoint(from, list[index - 1]) && sameTravel(stop.travel, list[index].travel);
        const inherited = before && sameTravel(stop.travel, before.travel);
        if (!from || (inherited ? !fits(original, i)
          : !fits(local, j < 0 ? local.indexOf(row) : j) && !fits(remote, k < 0 ? remote.indexOf(row) : k))) {
          delete stop.travel;
        }
      }
      activities.push(stop);
    }
    return { date, ...(photo !== undefined && { cover: photo }), activities, ...(overnight && { overnight }) };
  });
  return { trip, conflicts: [...conflicts] };
}
