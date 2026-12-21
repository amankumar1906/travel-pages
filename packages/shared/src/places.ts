export const MAX_PIN_LOOKUPS = 12;

export type PlacePoint = { lat: number; lon: number };

export interface PlaceResult extends PlacePoint {
  name: string;
  address: string;
}

export type PlaceResults = {
  results: PlaceResult[];
  /** A viewport hint only. A neighbourhood or city centre is never a confirmed pin. */
  center?: PlacePoint;
};
