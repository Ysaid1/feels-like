import { cellToLatLng, greatCircleDistance, latLngToCell } from "h3-js";
import type { CityData, Fingerprint } from "./types";

export const RES = 9;
const EXTRA = 4; // busy, indie, transit, green

export function width(city: CityData): number {
  return city.groups.length + EXTRA;
}

export function fingerprintAt(city: CityData, i: number): Fingerprint {
  const w = width(city);
  const g = city.groups.length;
  const row = city.features.slice(i * w, (i + 1) * w);
  const counts = row.slice(0, g);
  const total = counts.reduce((a, b) => a + b, 0);
  return {
    counts,
    total,
    shares: counts.map((c) => (total > 0 ? c / total : 0)),
    busy: row[g] / 100,
    indie: row[g + 1] / 100,
    transit: row[g + 2] / 100,
    green: row[g + 3] / 100,
  };
}

/** Every hexagon's fingerprint, decoded once per city. */
const fpCache = new WeakMap<CityData, Fingerprint[]>();
export function fingerprints(city: CityData): Fingerprint[] {
  let fps = fpCache.get(city);
  if (!fps) {
    fps = city.cells.map((_, i) => fingerprintAt(city, i));
    fpCache.set(city, fps);
  }
  return fps;
}

/** How many of the liveliest hexagons make up a city's busiest area. */
const HUB_CELLS = 10;
const hubCache = new WeakMap<CityData, [number, number]>();

/**
 * The middle of a city's busiest area (its most place-dense hexagons): where
 * a visitor most likely means when one address exists on two streets of the
 * same name, like 5th Avenue in Manhattan and in Brooklyn.
 */
export function busiestPoint(city: CityData): [number, number] {
  let hub = hubCache.get(city);
  if (!hub) {
    const fps = fingerprints(city);
    const top = fps
      .map((f, i) => [f.total, i] as const)
      .sort((a, b) => b[0] - a[0])
      .slice(0, HUB_CELLS)
      .map(([, i]) => cellCenter(city, i));
    hub = top.length ? [top.reduce((a, p) => a + p[0], 0) / top.length, top.reduce((a, p) => a + p[1], 0) / top.length] : [0, 0];
    hubCache.set(city, hub);
  }
  return hub;
}

/** Index of each cell id, built lazily per city. */
const cellIndexCache = new WeakMap<CityData, Map<string, number>>();
export function cellIndex(city: CityData): Map<string, number> {
  let m = cellIndexCache.get(city);
  if (!m) {
    m = new Map(city.cells.map((c, i) => [c, i]));
    cellIndexCache.set(city, m);
  }
  return m;
}

export function cellCenter(city: CityData, i: number): [number, number] {
  const [lat, lng] = cellToLatLng(city.cells[i]);
  return [lng, lat];
}

export function distanceKm(a: [number, number], b: [number, number]): number {
  return greatCircleDistance([a[1], a[0]], [b[1], b[0]], "km");
}

/**
 * The comparable hexagon for a clicked/searched point: the hexagon under it if
 * it has enough around it, otherwise the nearest one within `maxKm`.
 */
export function nearestCell(city: CityData, lon: number, lat: number, maxKm = 1.2): number | null {
  const exact = cellIndex(city).get(latLngToCell(lat, lon, RES));
  if (exact !== undefined) return exact;
  let best: number | null = null;
  let bestD = maxKm;
  for (let i = 0; i < city.cells.length; i++) {
    const d = distanceKm([lon, lat], cellCenter(city, i));
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

export function areaLabel(city: CityData, i: number): string | null {
  const l = city.label[i];
  return l >= 0 ? city.labels[l] : null;
}

export interface Place {
  name: string;
  /** Index into city.groups. */
  group: number;
  lon: number;
  lat: number;
}

/** A few named example places in and right around a hexagon. */
export function notablePlaces(city: CityData, i: number): Place[] {
  const { offsets, places } = city.notable;
  const out: Place[] = [];
  for (let k = offsets[i]; k < offsets[i + 1]; k++) {
    const p = places[k];
    out.push({ name: city.places.name[p], group: city.places.group[p], lon: city.places.lon[p], lat: city.places.lat[p] });
  }
  return out;
}

export interface Stay {
  name: string;
  lon: number;
  lat: number;
  website: string;
  km: number;
  /** Rough walking time, allowing for streets not being straight lines. */
  walkMin: number;
}

const WALK_KMH = 4.8;
const DETOUR = 1.25;

export function walkMinutes(km: number): number {
  return Math.max(1, Math.round(((km * DETOUR) / WALK_KMH) * 60));
}

/** The closest hotels, hostels and B&Bs to a point. */
export function nearbyStays(city: CityData, at: [number, number], limit = 3, maxKm = 1): Stay[] {
  const { name, lon, lat, website } = city.lodging;
  const out: Stay[] = [];
  // Cheap prefilter on latitude: 1° of latitude is ~111 km.
  const dLat = maxKm / 111;
  for (let k = 0; k < name.length; k++) {
    if (Math.abs(lat[k] - at[1]) > dLat) continue;
    const km = distanceKm(at, [lon[k], lat[k]]);
    if (km <= maxKm) out.push({ name: name[k], lon: lon[k], lat: lat[k], website: website[k], km, walkMin: walkMinutes(km) });
  }
  out.sort((a, b) => a.km - b.km);
  return out.slice(0, limit);
}
