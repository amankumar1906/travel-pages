import { countDays, type Thread } from "@itinerary/schema";
import type { Doc, Stop } from "./editor";
import { km, pinPoint } from "./play-trip";

export type Connection = { id: string; day: number; text: string } & (
  | { kind: "overnight" }
  | { kind: "travel"; stop: number }
);

// Keep free-form addresses as hints. A shared locality, street or district
// isn't enough evidence to escalate an ordinary overnight question.
const clean = (value: string) => value.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").trim();
const localDetail = /\d|\b(?:ward|district|quarter|street|road|ave|avenue|st|rd|rue|station|airport|park|hotel|market|square|museum)\b/i;

// Build the English region lookup once, only for comma-separated addresses.
// This distinguishes “Gion, Kyoto” from “Kyoto, Japan” without geocoding.
let regions: Set<string> | undefined;
function isRegion(label: string) {
  if (typeof Intl.DisplayNames !== "function") return false;
  if (!regions) {
    const names = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
    const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    regions = new Set(["usa", "uk", "uae"]);
    for (const first of letters) for (const second of letters) {
      const name = names.of(first + second);
      if (name) regions.add(clean(name));
    }
  }
  return regions.has(clean(label));
}

function placeLabel(address: string | undefined, distant: boolean) {
  const parts = address?.split(",").map(s => s.trim()).filter(Boolean);
  if (!parts?.length) return;
  if (parts.length > 1 && isRegion(parts.at(-1)!)) parts.pop();
  // When the pins confirm an intercity journey, prefer the city over a
  // trailing state abbreviation (e.g. Los Angeles, CA 90012, USA).
  if (distant && parts.length > 1 && /^[A-Z]{2}(?:\s+\d{5}(?:-\d{4})?)?$/.test(parts.at(-1)!)) parts.pop();
  const area = parts.at(-1)!;
  const place = area.replace(/^\d{4,6}\s+|\s+\d{4,6}$/g, "").replace(/^Downtown\s+/i, "");
  if (place.length > 2 && place.length <= 36 && !localDetail.test(place)) return place;
}

function transferQuestion(a: Stop, b: Stop) {
  // Close pins often have different city labels within the same metro area.
  // This distance is only a hint for review, never a travel estimate.
  const pinned = !!(a.pin && b.pin);
  if (a.pin && b.pin && km(pinPoint(a.pin), pinPoint(b.pin)) < 80) return;
  const start = placeLabel(a.address, pinned), end = placeLabel(b.address, pinned);
  if (start && end && clean(start) !== clean(end)) return `How will you get from ${start} to ${end}?`;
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
        && clean(from.address) === clean(to.address)) return;
      optional.push({ id: `travel.${day}.${stop}`, kind: "travel", day, stop, text: from.name + " → " + to.name });
    });
  });
  const dismissed = new Set(thread.dismissed);
  return [...transfers, ...optional].filter(item => !dismissed.has(item.id));
}

export function dismissConnection(thread: Thread, item: Connection): Thread {
  return { ...thread, dismissed: [...thread.dismissed, item.id].slice(-256) };
}
