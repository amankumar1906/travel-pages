import { COVER_IDS, LIMITS, TRAVEL_MODES } from "./trip.ts";

/** A small, complete itinerary in the import format. */
export const FORMAT_EXAMPLE = `{
  "title": "Lisbon",
  "cover": "coast",
  "days": [
    {
      "date": "2027-05-15",
      "activities": [
        { "name": "Lunch", "time": "13:00", "address": "Baixa, Lisbon", "notes": "Allow an hour for lunch." },
        {
          "name": "Walk through Alfama",
          "time": "14:30",
          "travel": { "mode": "walk", "minutes": 20, "km": 1.2, "source": "estimate" }
        }
      ],
      "overnight": {
        "kind": "stay", "name": "Casa do Sol", "address": "Baixa, Lisbon",
        "arrival": "walk", "departure": "train"
      }
    },
    { "date": "2027-05-16", "activities": [] }
  ]
}`;

/**
 * "Copy prompt" gives any AI chat the instructions and example needed to
 * produce an itinerary this app can import.
 */
export const TRIP_FORMAT = `Help me plan a trip that I can paste into Travel Pages. Use the plans, preferences and bookings I have already shared in this conversation.

If my destination, travel dates (including the year) or interests are missing, ask me for just those details in one short message. Wait for my reply before writing the itinerary. If I already gave you a complete itinerary, convert it directly.

Keep my fixed plans and any requested order. For new suggestions, group nearby stops, respect my pace and budget, and allow time for travel, meals and breaks. Use my language for the trip details. Never invent exact addresses, opening hours, prices, booking confirmations or transport schedules.

When ready, return one valid JSON object and nothing else. Use double quotes with no comments, Markdown or extra fields.

- Give the trip a short "title". An optional "cover" goes at the top level beside "title". Omit it for the default photo or use one of these IDs — ${COVER_IDS.join(", ")}.
- Include "days" in order, one per date, up to ${LIMITS.days} days. Each day needs "date" in YYYY-MM-DD format and an "activities" list of up to ${LIMITS.activitiesPerDay} stops. Use [] for a free day.
- Give each stop a "name". Add local "time" in 24-hour HH:MM, "address" and short practical "notes" when useful. Omit unknown values.
- Skip "travel" on the first stop of every day. On each later stop, use "travel" to describe how to get there from the previous stop. Choose a "mode" from ${TRAVEL_MODES.join(", ")}.
- When you can reasonably estimate the journey, include "minutes" as a whole number and "km" as a number. Set "source" to "estimate". Omit uncertain numbers or the entire travel field if needed. Never label an estimate as a verified route.
- If I have shared where I will stay, add "overnight" to each day that ends there. Use "kind" of "stay", a "name" and any known "address". Optional "arrival" and "departure" are travel modes for reaching the accommodation that night and leaving the next morning.
- For overnight travel instead, use "overnight" with "kind" of "transit" and a "mode" such as "train" or "flight". Omit "overnight" on the last day and for nights with no known plan.

Use this example only for the JSON structure. Replace the sample places and dates with my trip.

${FORMAT_EXAMPLE}
`;
