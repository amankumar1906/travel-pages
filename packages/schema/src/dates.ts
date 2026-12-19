/**
 * Calendar-date helpers. Trip dates are plain `YYYY-MM-DD` strings with no
 * time zone, so every calculation goes through UTC to avoid off-by-one days.
 */

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

/** Longest trip the app will create or import. */
export const MAX_DAYS = 366;

/** UTC midnight for a `YYYY-MM-DD` string, or null when it is not a real date. */
function toUtc(value: string): number | null {
  const match = ISO_DATE.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const time = Date.UTC(year, month - 1, day);
  const date = new Date(time);
  // Date.UTC rolls 2027-02-31 over to March, so check the round trip.
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return time;
}

export function isIsoDate(value: string): boolean {
  return toUtc(value) !== null;
}

/** Number of days from `start` to `end`, counting both. Null if either is invalid. */
export function countDays(start: string, end: string): number | null {
  const from = toUtc(start);
  const to = toUtc(end);
  if (from === null || to === null) return null;
  return Math.round((to - from) / MS_PER_DAY) + 1;
}

/** Every date from `start` to `end` inclusive, in order. */
export function eachDate(start: string, end: string): string[] {
  const from = toUtc(start);
  const total = countDays(start, end);
  if (from === null || total === null || total < 1) return [];
  return Array.from({ length: total }, (_, index) =>
    new Date(from + index * MS_PER_DAY).toISOString().slice(0, 10),
  );
}

const dayFormat = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

const dayWithYearFormat = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** "Sat 15 May" */
export function formatDay(value: string): string {
  const time = toUtc(value);
  return time === null ? value : dayFormat.format(time).replace(",", "");
}

/** "Sat 15 May 2027" */
export function formatDayWithYear(value: string): string {
  const time = toUtc(value);
  return time === null ? value : dayWithYearFormat.format(time).replace(",", "");
}

/** "Sat 15 May to Sun 16 May 2027", or a single day when both ends match. */
export function formatRange(start: string, end: string): string {
  if (start === end) return formatDayWithYear(start);
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  const from = sameYear ? formatDay(start) : formatDayWithYear(start);
  return `${from} to ${formatDayWithYear(end)}`;
}

export function pluralDays(count: number): string {
  return count === 1 ? "1 day" : `${count} days`;
}
