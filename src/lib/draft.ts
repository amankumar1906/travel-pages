import { parseTrip, type Trip } from "./trip";

const KEY = "itinerary-docs:draft";

/** Hold the trip being edited in this browser tab. */
export function saveDraft(trip: Trip): void {
  sessionStorage.setItem(KEY, JSON.stringify(trip));
}

export function loadDraft(): Trip | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const result = parseTrip(JSON.parse(raw));
    return result.ok ? result.trip : null;
  } catch {
    return null;
  }
}
