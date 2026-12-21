import { countDays, type Activity, type Change, type Overnight, type Travel } from "@itinerary/schema";

type Night = { date: string; overnight?: Overnight; stops: Activity[] };

const normalized = (text?: string | null) => text?.trim().toLowerCase().replace(/\s+/g, " ") ?? "";
const intentional = (travel?: Travel) => travel && travel.source !== "estimate" && travel.source !== "route";

// Use the same range rules for the server proposal and the client's exact preview.
// Only the client sees private notes, so the final conversion check belongs there.
export function planStay(days: Night[], change: Change) {
  const { day, toDay, name, address } = change;
  if (change.kind !== "stay" || !name?.trim() || toDay === null || !days[day] || !days[toDay] || day >= toDay) return null;
  const add: number[] = [], existing: number[] = [], skipped: number[] = [];
  const convert: { day: number; stop: number }[] = [];
  const same = (place: { name: string; address?: string }) =>
    normalized(place.name) === normalized(name) && normalized(place.address) === normalized(address);

  for (let i = day; i < toDay; i++) {
    const { date, stops, overnight } = days[i];
    if (countDays(date, days[i + 1].date) !== 2) return null;
    if (!overnight) add.push(i);
    else if (overnight.kind === "stay" && same(overnight)) existing.push(i);
    else {
      skipped.push(i);
      continue;
    }
    // Legacy hotel proposals appeared as untimed activity cards. Never erase
    // a check-in appointment, note, selected pin, or user-defined journey.
    stops.forEach((stop, index) => {
      if (!same(stop) || stop.time || stop.notes || (stop.pin && stop.pin.source !== "auto") ||
          intentional(stop.travel) || intentional(stops[index + 1]?.travel)) return;
      if (stop.pin && !change.pin && !(overnight?.kind === "stay" && overnight.pin)) return;
      convert.push({ day: i, stop: index });
    });
  }
  return { add, existing, skipped, convert };
}
