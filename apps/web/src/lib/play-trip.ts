import type { Overnight, Pin, TravelMode } from "@itinerary/schema";

/** Longitude, latitude in WGS84. The incoming path belongs to its destination. */
export type Point = [number, number];
export const pinPoint = ({ lon, lat }: Pin): Point => [lon, lat];
export type PlayStop = { point: Point | null; path: Point[] | null; mode?: TravelMode };
export type PlayTrip = { days: { stops: PlayStop[]; stay?: PlayStop }[] };
export type PlayRequest = { days: {
  stops: { name: string; address?: string; pin?: Pin; mode?: TravelMode }[];
  overnight?: Overnight;
}[] };
