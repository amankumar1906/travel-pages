import type { Overnight, Pin, TravelMode } from "@itinerary/schema";

/** Longitude, latitude in WGS84. The incoming path belongs to its destination. */
export type Point = [number, number];
export const pinPoint = ({ lon, lat }: Pin): Point => [lon, lat];

/** Playback and proposed edits use the same fallback for local journeys. */
export function roadMode(distance: number, mode?: TravelMode): "walk" | "drive" | null {
  if (distance < .005) return null;
  if (mode === "walk") return distance <= 100 ? mode : null;
  if (mode === "drive") return distance <= 2500 ? mode : null;
  // Don't silently use a driving path for rail, flights, cycling, etc.
  if (mode || distance > 500) return null;
  return distance <= 1.6 ? "walk" : "drive";
}
export type PlayStop = { point: Point | null; path: Point[] | null; mode?: TravelMode };
export type PlayTrip = { days: { stops: PlayStop[]; stay?: PlayStop }[] };
export type PlayRequest = { days: {
  stops: { name: string; address?: string; pin?: Pin; mode?: TravelMode }[];
  overnight?: Overnight;
}[] };

export function km(a: Point, b: Point) {
  const rad = Math.PI / 180;
  const h = Math.sin((a[1] - b[1]) * rad / 2) ** 2 +
    Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin((a[0] - b[0]) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}
