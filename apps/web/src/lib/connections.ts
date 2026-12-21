import { countDays, type Thread } from "@itinerary/schema";
import type { Doc, Stop } from "@itinerary/shared/editor";
import { addressKey, placeLabel } from "@itinerary/shared/locality";
import { km, pinPoint } from "@itinerary/shared/play-trip";

export type Connection = { id: string; day: number; text: string } & (
  | { kind: "overnight" }
  | { kind: "travel"; stop: number }
);

function transferQuestion(a: Stop, b: Stop) {
  // Close pins often have different city labels within the same metro area.
  // This distance is only a hint for review, never a travel estimate.
  const pinned = !!(a.pin && b.pin);
  if (a.pin && b.pin && km(pinPoint(a.pin), pinPoint(b.pin)) < 80) return;
  const start = placeLabel(a.address, pinned), end = placeLabel(b.address, pinned);
  if (start && end && addressKey(start) !== addressKey(end)) return `How will you get from ${start} to ${end}?`;
  if (pinned) return `How will you get from ${a.name} to ${b.name}?`;
}

// Imported itineraries may already include an overnight in an activity.
function coversNight(stop: Stop) {
  return /\b(?:overnight|red[ -]?eye|(?:sleeper|night) (?:train|flight|bus|ferry))\b/i.test(stop.name)
    || /\b(?:check[ -]?in|return) (?:at |to )?(?:the )?(?:hotel|hostel|ryokan)\b/i.test(stop.name)
    || /\b(?:hotel|hostel|ryokan) check[ -]?in\b/i.test(stop.name);
}

/** The board offers optional stays. Only likely transfers belong in review. */
export function connections(doc: Doc, thread: Thread): Connection[] {
  const transfers: Connection[] = [], optional: Connection[] = [];
  doc.days.forEach(({ stops, overnight }, day) => {
    const last = stops.at(-1);
    const first = doc.days[day + 1]?.stops[0];
    if (last && first && !overnight && !coversNight(last) && !coversNight(first)
      && countDays(doc.days[day].date, doc.days[day + 1].date) === 2) {
      const question = transferQuestion(last, first);
      if (question) transfers.push({ id: "night." + day, kind: "overnight", day, text: question });
    }
    stops.forEach((to, stop) => {
      if (!stop || to.travel) return;
      const from = stops[stop - 1];
      if (from.address && to.address && (from.name === to.name || /\d/.test(from.address))
        && addressKey(from.address) === addressKey(to.address)) return;
      optional.push({ id: `travel.${day}.${stop}`, kind: "travel", day, stop, text: from.name + " → " + to.name });
    });
  });
  const dismissed = new Set(thread.dismissed);
  return [...transfers, ...optional].filter(item => !dismissed.has(item.id));
}

export function dismissConnection(thread: Thread, item: Connection): Thread {
  return { ...thread, dismissed: [...thread.dismissed, item.id].slice(-256) };
}
