import { cellsToMultiPolygon, cellToBoundary, gridDisk } from "h3-js";
import type { CityData } from "./types";

/** How far "around here" reaches: the hexagon plus two rings (~10-minute walk). */
export const WALK_RINGS = 2;

const ringCache = new WeakMap<CityData, number[][][]>();

/** Closed [lng, lat] ring per comparable hexagon, computed once per city. */
export function hexRings(city: CityData): number[][][] {
  let rings = ringCache.get(city);
  if (!rings) {
    rings = city.cells.map((c) => cellToBoundary(c, true));
    ringCache.set(city, rings);
  }
  return rings;
}

/** Every comparable hexagon as a feature with id = its index and its score. */
export function hexFeatures(city: CityData, scores: ArrayLike<number> | null): GeoJSON.FeatureCollection {
  const rings = hexRings(city);
  return {
    type: "FeatureCollection",
    features: rings.map((ring, i) => ({
      type: "Feature",
      id: i,
      properties: { i, s: scores ? scores[i] : 0 },
      geometry: { type: "Polygon", coordinates: [ring] },
    })),
  };
}

/** Outline of the ~10-minute walk around a hexagon. */
export function walkArea(cell: string): GeoJSON.MultiPolygon {
  return { type: "MultiPolygon", coordinates: cellsToMultiPolygon(gridDisk(cell, WALK_RINGS), true) };
}

export function bboxBounds(b: [number, number, number, number]): [[number, number], [number, number]] {
  return [
    [b[0], b[1]],
    [b[2], b[3]],
  ];
}

export function inBBox(b: [number, number, number, number], lon: number, lat: number): boolean {
  return lon >= b[0] && lon <= b[2] && lat >= b[1] && lat <= b[3];
}
