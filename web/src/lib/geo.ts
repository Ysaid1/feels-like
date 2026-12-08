import { cellsToMultiPolygon, cellToBoundary, gridDisk } from "h3-js";
import type { CityData } from "./types";
import type { Zones } from "./zones";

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

/**
 * The match zones as merged outlines (not hexagon by hexagon): the "similar"
 * shape includes the "closest" one, so the two nest without gaps.
 */
export function zoneFeatures(city: CityData, z: Zones): GeoJSON.FeatureCollection {
  const shape = (idx: number[]): GeoJSON.MultiPolygon => ({
    type: "MultiPolygon",
    coordinates: cellsToMultiPolygon(
      idx.map((i) => city.cells[i]),
      true,
    ),
  });
  const features: GeoJSON.Feature[] = [];
  const all = [...z.closest, ...z.similar];
  if (all.length) features.push({ type: "Feature", properties: { tier: "similar" }, geometry: shape(all) });
  if (z.closest.length) features.push({ type: "Feature", properties: { tier: "closest" }, geometry: shape(z.closest) });
  return { type: "FeatureCollection", features };
}

/** Outline of the ~10-minute walk around a hexagon. */
export function walkArea(cell: string): GeoJSON.MultiPolygon {
  return { type: "MultiPolygon", coordinates: cellsToMultiPolygon(gridDisk(cell, WALK_RINGS), true) };
}

/** A [west, south, east, north] box around some points, padded by `km` on every side. */
export function boundsAround(points: [number, number][], km: number): [number, number, number, number] {
  const lons = points.map((p) => p[0]);
  const lats = points.map((p) => p[1]);
  const [s, n] = [Math.min(...lats), Math.max(...lats)];
  const dLat = km / 111.32;
  const dLon = km / (111.32 * Math.cos((((s + n) / 2) * Math.PI) / 180));
  return [Math.min(...lons) - dLon, s - dLat, Math.max(...lons) + dLon, n + dLat];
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

/**
 * The zoom at which a map centered at latitude `toLat` shows the same meters
 * per pixel as a map at `zoom` centered at `fromLat` (Web Mercator stretches
 * with 1 / cos(latitude)), so two cities can be compared at the same scale.
 */
export function sameScaleZoom(zoom: number, fromLat: number, toLat: number): number {
  const rad = Math.PI / 180;
  return zoom + Math.log2(Math.cos(toLat * rad) / Math.cos(fromLat * rad));
}

/** Meters per screen pixel at a zoom and latitude (512-pixel tiles, as MapLibre uses). */
export function metersPerPixel(zoom: number, lat: number): number {
  return (40_075_016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);
}

/** A camera move longer than this, from a city-level view, flies over the globe. */
export const FLY_KM = 60;

/** How long the flight between two cities takes: longer for farther, within limits. */
export function flightMs(km: number): number {
  return Math.round(Math.min(3800, Math.max(2000, 1600 + 400 * Math.log2(Math.max(km, 1) / 100))));
}
