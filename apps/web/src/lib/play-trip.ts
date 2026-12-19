import type { Overnight, TravelMode } from "@itinerary/schema";

/** Longitude, latitude in WGS84. The incoming path belongs to its destination. */
export type Point = [number, number];
export type PlayStop = { point: Point | null; path: Point[] | null; mode?: TravelMode };
export type PlayTrip = { days: { stops: PlayStop[]; stay?: PlayStop }[] };
export type PlayRequest = { days: {
  stops: { name: string; address?: string; mode?: TravelMode }[];
  overnight?: Overnight;
}[] };
