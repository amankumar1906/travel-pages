import { COVER_IDS, LIMITS } from "./trip.ts";

/** A small, complete itinerary in the import format. */
export const FORMAT_EXAMPLE = `{
  "title": "Lisbon",
  "cover": "coast",
  "days": [
    {
      "date": "2027-05-15",
      "activities": [
        { "name": "Lunch", "time": "13:00", "address": "Market Hall", "notes": "Meet outside" },
        { "name": "Walk through Alfama" }
      ]
    },
    { "date": "2027-05-16", "activities": [] }
  ]
}`;

/**
 * What "Copy format" puts on the clipboard: instructions an external agent can
 * follow to write an itinerary this app will accept.
 */
export const TRIP_FORMAT = `Write the itinerary as one JSON object and nothing else, in this shape:

${FORMAT_EXAMPLE}

Rules:
- "title" is required.
- "cover" is optional and belongs at the top level beside "title". Omit it for the default trip photo, or choose one of these built-in IDs: ${COVER_IDS.join(", ")}.
- "days" is required: one entry per day, in the order to show them. Up to ${LIMITS.days} days.
- Each day needs "date" written YYYY-MM-DD and an "activities" list. Use [] for a day with nothing planned.
- Each activity needs "name". "time" (24-hour HH:MM), "address" and "notes" are optional: leave them out when unknown.
- Activities stay in the order given. Up to ${LIMITS.activitiesPerDay} per day.
- Do not add any other fields.
`;
