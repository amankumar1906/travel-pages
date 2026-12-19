/**
 * The itinerary document and the one schema that validates it.
 *
 * The same `parseTrip` runs in the browser before a paste is submitted and on
 * the server before anything is stored, so both sides agree on what a trip is.
 */
import { z } from "zod";
import { eachDate, isIsoDate, MAX_DAYS } from "./dates.ts";
import { lineAndColumn, locateJsonError } from "./json-error.ts";

export const TRAVEL_MODES = ["walk", "drive", "transit", "bike", "flight", "train", "ferry"] as const;

export const travelSchema = z.strictObject(
  {
    mode: z.enum(TRAVEL_MODES, { error: `Choose a travel mode from ${TRAVEL_MODES.join(", ")}.` }),
    minutes: z
      .int({ error: "Use a whole number of minutes." })
      .nonnegative("Travel time cannot be negative.")
      .optional(),
    km: z
      .number({ error: "Use a number for the distance in kilometres." })
      .nonnegative("Travel distance cannot be negative.")
      .optional(),
    source: z.enum(["manual", "route", "estimate"], {
      error: 'Use "manual", "route" or "estimate" for the travel source.',
    }).optional(),
  },
  { error: 'Travel must be an object with a "mode".' },
);

export type Travel = z.infer<typeof travelSchema>;
export type TravelMode = Travel["mode"];

/** Coordinates in degrees. A meeting point may have no postal address. */
export const pinSchema = z.strictObject({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  source: z.enum(["search", "manual", "auto"]),
});
export type Pin = z.infer<typeof pinSchema>;

export function samePin(a?: Pin, b?: Pin): boolean {
  return a?.lat === b?.lat && a?.lon === b?.lon && a?.source === b?.source;
}

export type Activity = {
  name: string;
  /** 24-hour `HH:MM`. Absent for a stop with no set time. */
  time?: string;
  address?: string;
  pin?: Pin;
  notes?: string;
  /** How to get here from the previous activity on this day. */
  travel?: Travel;
};

export type Day = {
  /** `YYYY-MM-DD` */
  date: string;
  /** Older trips saved covers on individual days. Keep them intact when editing. */
  cover?: string;
  activities: Activity[];
  /** One plan for the night between this day and the next one. */
  overnight?: Overnight;
};

export type Trip = {
  title: string;
  /** Built-in photo ID or JPEG/WebP data URL. Omit to use the default. */
  cover?: string;
  days: Day[];
};

export const LIMITS = {
  title: 120,
  name: 200,
  address: 300,
  notes: 4000,
  cover: 95_000,
  days: MAX_DAYS,
  activitiesPerDay: 100,
} as const;

/** Largest request body the API accepts, in bytes. */
export const MAX_BODY_BYTES = 1_000_000;

export const COVER_IDS = [
  "inari", "grove", "yasaka", "matcha", "spring", "river", "blossom", "kiyomizu",
  "lantern", "street", "garden", "evening", "alpine", "coast", "desert", "island", "plain",
] as const;

/** Accept only built-in covers and bounded, inline images. Never fetch a URL from a trip. */
export function isDayCover(value: string): boolean {
  if (value.length > LIMITS.cover) return false;
  if (COVER_IDS.some((id) => id === value)) return true;
  const prefix = /^data:image\/(jpeg|webp);base64,/.exec(value);
  if (!prefix) return false;
  const encoded = value.slice(prefix[0].length);
  try {
    const bytes = atob(encoded);
    // atob also accepts whitespace and missing padding. Canvas emits canonical base64.
    if (btoa(bytes) !== encoded) return false;
    if (prefix[1] === "jpeg") {
      return bytes.startsWith("\xff\xd8\xff") && bytes.endsWith("\xff\xd9");
    }
    return bytes.startsWith("RIFF") && /^WEBPVP8[ LX]/.test(bytes.slice(8, 16)) && bytes.length > 20;
  } catch {
    return false;
  }
}

const TRIP_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Trip ids are UUIDs made by the server. */
export function isTripId(value: string): boolean {
  return TRIP_ID.test(value);
}

/** A trip as the API returns it. */
export type StoredTrip = {
  /** Shared review and discussion, if anyone has started one. */
  thread?: import("./thread.ts").Thread;
  id: string;
  trip: Trip;
  /** ISO timestamp of the last save. */
  updatedAt: string;
};

const TIME = /^(\d{1,2}):(\d{2})(?::\d{2})?$/;

/** "9:05" and "09:05:00" become "09:05". Null when the text is not a time. */
export function normalizeTime(value: string): string | null {
  const match = TIME.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${match[2]}`;
}

const isBlank = (value: string | null | undefined) =>
  value === null || value === undefined || value.trim() === "";

/** An optional text field. Blank strings and null count as left out. */
const optionalText = (label: string, max: number) =>
  z
    .string({ error: `The ${label} must be text.` })
    .max(max, `The ${label} is longer than ${max} characters.`)
    .nullish()
    .transform((value) => (isBlank(value) ? undefined : value!.trim()));

export const overnightSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("stay"),
    name: z.string({ error: "Add a place to stay." }).trim().min(1, "Add a place to stay.")
      .max(LIMITS.name, `The name is longer than ${LIMITS.name} characters.`),
    address: optionalText("address", LIMITS.address).optional(),
    pin: pinSchema.optional(),
    arrival: travelSchema.shape.mode.optional(),
    departure: travelSchema.shape.mode.optional(),
  }),
  z.strictObject({
    kind: z.literal("transit"),
    mode: travelSchema.shape.mode,
  }),
], { error: 'Choose "stay" or "transit" for the overnight plan.' }).transform(plan => {
  if (plan.kind === "stay" && !plan.address) delete plan.address;
  return plan;
});

export type Overnight = z.infer<typeof overnightSchema>;

/** Compare values across browser drafts and PostgreSQL, which can reorder JSON keys. */
export function sameOvernight(a?: Overnight, b?: Overnight): boolean {
  if (a === b) return true;
  if (a?.kind === "transit") return b?.kind === "transit" && a.mode === b.mode;
  return a?.kind === "stay" && b?.kind === "stay" && a.name === b.name && a.address === b.address
    && samePin(a.pin, b.pin) && a.arrival === b.arrival && a.departure === b.departure;
}

const optionalTime = z
  .string({ error: 'The time must be text, like "13:00".' })
  .nullish()
  .refine((value) => isBlank(value) || normalizeTime(value!) !== null, {
    error: (issue) =>
      `${JSON.stringify(issue.input)} is not a time. Use 24-hour HH:MM, like 13:00, or leave it out.`,
  })
  .transform((value) =>
    isBlank(value) ? undefined : (normalizeTime(value!) ?? undefined),
  );

const activitySchema = z
  .strictObject(
    {
      name: z
        .string({
          error: (issue) =>
            issue.input === undefined
              ? "Add a name for this activity."
              : "The name must be text.",
        })
        .trim()
        .min(1, "Add a name for this activity.")
        .max(LIMITS.name, `The name is longer than ${LIMITS.name} characters.`),
      time: optionalTime,
      address: optionalText("address", LIMITS.address),
      pin: pinSchema.optional(),
      notes: optionalText("notes", LIMITS.notes),
      travel: travelSchema.optional(),
    },
    { error: "Each activity must be an object with a name." },
  )
  .transform((activity): Activity => {
    const clean: Activity = { name: activity.name };
    if (activity.time) clean.time = activity.time;
    if (activity.address) clean.address = activity.address;
    if (activity.pin) clean.pin = activity.pin;
    if (activity.notes) clean.notes = activity.notes;
    if (activity.travel) clean.travel = activity.travel;
    return clean;
  });

const optionalCover = z
  .string({ error: "The cover must be a photo ID or an inline image." })
  .refine(isDayCover, "Choose a built-in cover or a small JPEG or WebP data URL.")
  .optional();

const daySchema = z.strictObject(
  {
    date: z
      .string({
        error: (issue) =>
          issue.input === undefined
            ? "Add a date for this day, written YYYY-MM-DD."
            : "The date must be text, written YYYY-MM-DD.",
      })
      .refine(isIsoDate, {
        error: (issue) =>
          `${JSON.stringify(issue.input)} is not a calendar date. Write it as YYYY-MM-DD, like 2027-05-15.`,
      }),
    cover: optionalCover,
    overnight: overnightSchema.optional(),
    activities: z
      .array(activitySchema, {
        error: (issue) =>
          issue.input === undefined
            ? 'Add an "activities" list. Use [] for a day with nothing planned.'
            : '"activities" must be a list.',
      })
      .max(
        LIMITS.activitiesPerDay,
        `A day can hold up to ${LIMITS.activitiesPerDay} activities.`,
      )
      .transform((activities) => {
        // Activity parsing created fresh objects. The day starts without an inbound leg.
        if (activities[0]) delete activities[0].travel;
        return activities;
      }),
  },
  { error: 'Each day must be an object with "date" and "activities".' },
);

export const tripSchema = z.strictObject(
  {
    title: z
      .string({
        error: (issue) =>
          issue.input === undefined
            ? "Add a title for the trip."
            : "The title must be text.",
      })
      .trim()
      .min(1, "Add a title for the trip.")
      .max(LIMITS.title, `The title is longer than ${LIMITS.title} characters.`),
    cover: optionalCover,
    days: z
      .array(daySchema, {
        error: (issue) =>
          issue.input === undefined
            ? 'Add a "days" list with one entry per day.'
            : '"days" must be a list.',
      })
      .min(1, "Add at least one day.")
      .max(LIMITS.days, `A trip can hold up to ${LIMITS.days} days.`)
      .transform(days => {
        // A night bridges two itinerary days. Parsing already copied the input.
        const last = days.at(-1);
        if (last) delete last.overnight;
        return days;
      }),
  },
  { error: 'The itinerary must be a JSON object with "title" and "days".' },
);

/** One problem, with the path of the field it is about. */
export type TripIssue = {
  /** e.g. `days[0].activities[1].name`. Empty for the document as a whole. */
  path: string;
  message: string;
  /** For text that is not JSON: the character where parsing stopped, when known. */
  offset?: number;
};

export type ParseResult =
  | { ok: true; trip: Trip }
  | { ok: false; issues: TripIssue[] };

export function formatPath(path: ReadonlyArray<PropertyKey>): string {
  let out = "";
  for (const part of path) {
    if (typeof part === "number") out += `[${part}]`;
    else out += out ? `.${String(part)}` : String(part);
  }
  return out;
}

const ALLOWED_KEYS: Record<string, string> = {
  trip: "title, cover and days",
  day: "date, cover, activities and overnight",
  overnight: "kind, name, address, pin, arrival and departure for a stay, or kind and mode for transit",
  activity: "name, time, address, pin, notes and travel",
  pin: "lat, lon and source",
  travel: "mode, minutes, km and source",
};

function ownerOf(path: ReadonlyArray<PropertyKey>): keyof typeof ALLOWED_KEYS {
  if (path.length === 0) return "trip";
  if (path.at(-1) === "pin") return "pin";
  if (path.at(-1) === "travel") return "travel";
  if (path.at(-1) === "overnight") return "overnight";
  return path.length === 2 ? "day" : "activity";
}

// The order fields are written in, so problems can be listed the way the
// document reads. Fields the schema does not know sort after the ones it does.
const FIELD_ORDER = [
  "title", "date", "cover", "days", "activities", "name", "time", "address", "pin", "lat", "lon", "notes",
  "travel", "mode", "minutes", "km", "source", "overnight", "kind", "arrival", "departure",
];

function rank(part: PropertyKey): number {
  if (typeof part === "number") return part;
  const index = FIELD_ORDER.indexOf(String(part));
  return index === -1 ? FIELD_ORDER.length : index;
}

function inDocumentOrder(a: ReadonlyArray<PropertyKey>, b: ReadonlyArray<PropertyKey>): number {
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    const difference = rank(a[index]) - rank(b[index]);
    if (difference !== 0) return difference;
  }
  return a.length - b.length;
}

/** Validate any value as a trip, collecting every problem with its path. */
export function parseTrip(value: unknown): ParseResult {
  const result = tripSchema.safeParse(value);
  if (result.success) return { ok: true, trip: result.data };

  const found: Array<{ path: PropertyKey[]; message: string }> = [];
  for (const issue of result.error.issues) {
    if (issue.code === "unrecognized_keys") {
      const allowed = ALLOWED_KEYS[ownerOf(issue.path)];
      for (const key of issue.keys) {
        found.push({
          path: [...issue.path, key],
          message: `"${key}" is not a field here. The fields are ${allowed}.`,
        });
      }
    } else {
      found.push({ path: issue.path, message: issue.message });
    }
  }
  found.sort((a, b) => inDocumentOrder(a.path, b.path));
  return {
    ok: false,
    issues: found.map((issue) => ({ path: formatPath(issue.path), message: issue.message })),
  };
}

const FENCE = /^(\s*```[a-zA-Z]*[ \t]*\r?\n)([\s\S]*?)\r?\n?[ \t]*```\s*$/;

/**
 * Agents often wrap JSON in a Markdown code fence. Returns the JSON inside,
 * and where it starts in the original text.
 */
function unwrapFence(text: string): { json: string; start: number } {
  const match = FENCE.exec(text);
  return match ? { json: match[2], start: match[1].length } : { json: text, start: 0 };
}

/** Describe a JSON syntax fault at `offset` in words a traveller can act on. */
function describeJsonFault(text: string, offset: number): string {
  if (offset >= text.trimEnd().length) {
    return "This is not valid JSON. The text ends before the JSON is complete.";
  }
  const { line, column } = lineAndColumn(text, offset);
  return `This is not valid JSON. Something is wrong at line ${line}, column ${column}, near ${JSON.stringify(text.slice(offset, offset + 12))}.`;
}

/** Parse pasted text: first as JSON, then as a trip. */
export function parseTripJson(text: string): ParseResult {
  if (!text.trim()) {
    return {
      ok: false,
      issues: [{ path: "", message: "Paste the itinerary JSON first." }],
    };
  }
  const { json, start } = unwrapFence(text);
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    const fault = locateJsonError(json);
    if (fault === -1) {
      return { ok: false, issues: [{ path: "", message: "This is not valid JSON." }] };
    }
    const offset = start + fault;
    return {
      ok: false,
      issues: [{ path: "", message: describeJsonFault(text, offset), offset }],
    };
  }
  return parseTrip(value);
}

/** A new trip with one empty day per date from `start` to `end` inclusive. */
export function buildTrip(title: string, start: string, end: string): Trip {
  return {
    title: title.trim(),
    days: eachDate(start, end).map((date) => ({ date, activities: [] })),
  };
}
