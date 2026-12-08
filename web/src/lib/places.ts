// Turning what a person pastes or types into a point we can score: coordinates
// in any common form (plain, with N/S/E/W, or inside a map link), and which of
// our cities a point falls in, or how far it is from the nearest one.
import { distanceKm } from "./fingerprint";
import { inBBox } from "./geo";
import type { IndexData } from "./types";

export type LonLat = [lon: number, lat: number];

const valid = (lon: number, lat: number) => Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

const NUM = String.raw`[-+]?\d{1,3}(?:\.\d+)?`;
const PAIR = new RegExp(String.raw`(${NUM}),\s*(${NUM})`);

/** Coordinates inside map links: the place itself first, then the view's center. */
const LINKS: { re: RegExp; order: "latlon" | "lonlat" }[] = [
  // Google Maps place links carry the place's own position as !3d<lat>!4d<lon>.
  { re: new RegExp(String.raw`!3d(${NUM})!4d(${NUM})`), order: "latlon" },
  // ?q=, ?query=, ?ll=, ?destination=, ?center= (Google Maps, Apple Maps).
  { re: new RegExp(String.raw`[?&](?:q|query|ll|sll|daddr|destination|center)=(?:loc:)?(${NUM}),\s*(${NUM})`), order: "latlon" },
  // OpenStreetMap: ?mlat=..&mlon=.. and #map=zoom/lat/lon.
  { re: new RegExp(String.raw`mlat=(${NUM})&mlon=(${NUM})`), order: "latlon" },
  { re: new RegExp(String.raw`#map=\d+(?:\.\d+)?/(${NUM})/(${NUM})`), order: "latlon" },
  // geo: URIs.
  { re: new RegExp(String.raw`^geo:(${NUM}),(${NUM})`), order: "latlon" },
  // Google Maps view links: /@lat,lon,zoom.
  { re: new RegExp(String.raw`/@(${NUM}),(${NUM})`), order: "latlon" },
];

/** "52.4986° N, 13.4233° E" or "52.4986 N 13.4233 E": hemisphere letters say which is which. */
const HEMI = new RegExp(String.raw`^(\d{1,3}(?:\.\d+)?)\s*°?\s*([NSEW])[\s,;]+(\d{1,3}(?:\.\d+)?)\s*°?\s*([NSEW])$`, "i");

/**
 * Coordinates in a pasted text, as [lon, lat] candidates in order of
 * preference, or [] if there are none. Plain pairs are read as "lat, lon" (the
 * way map apps copy them); when the other order is also a valid position it is
 * offered second, so the caller can pick the one that lands in a city.
 */
export function parseCoords(text: string): LonLat[] {
  let t = text.trim();
  try {
    t = decodeURIComponent(t);
  } catch {
    // Not URL-encoded; use as is.
  }
  if (!t) return [];

  if (/^[a-z]+:|^www\.|\//i.test(t)) {
    for (const { re, order } of LINKS) {
      const m = t.match(re);
      if (!m) continue;
      const [a, b] = [Number(m[1]), Number(m[2])];
      const [lon, lat] = order === "latlon" ? [b, a] : [a, b];
      if (valid(lon, lat)) return [[lon, lat]];
    }
    return [];
  }

  const h = t.match(HEMI);
  if (h) {
    let lat: number | null = null;
    let lon: number | null = null;
    for (const [v, d] of [
      [Number(h[1]), h[2].toUpperCase()],
      [Number(h[3]), h[4].toUpperCase()],
    ] as [number, string][]) {
      if (d === "N" || d === "S") lat = d === "S" ? -v : v;
      else lon = d === "W" ? -v : v;
    }
    return lat !== null && lon !== null && valid(lon, lat) ? [[lon, lat]] : [];
  }

  const m = t.replace(/[°;]/g, (c) => (c === ";" ? "," : "")).match(new RegExp(String.raw`^${PAIR.source}$`)) ?? t.match(new RegExp(String.raw`^(${NUM})\s+(${NUM})$`));
  if (!m) return [];
  const [a, b] = [Number(m[1]), Number(m[2])];
  const out: LonLat[] = [];
  if (valid(b, a)) out.push([b, a]);
  if (valid(a, b) && a !== b) out.push([a, b]);
  return out;
}

/** The city whose box contains a point, if any. */
export function cityAt(index: IndexData, lon: number, lat: number): string | null {
  return index.order.find((s) => inBBox(index.cities[s].bbox, lon, lat)) ?? null;
}

/** How far a point is from a city's box (0 inside it). */
export function kmFromCity(index: IndexData, slug: string, lon: number, lat: number): number {
  const [w, s, e, n] = index.cities[slug].bbox;
  return distanceKm([lon, lat], [Math.min(e, Math.max(w, lon)), Math.min(n, Math.max(s, lat))]);
}

/** The nearest of our cities to a point outside them all, and how far its box is. */
export function nearestCity(index: IndexData, lon: number, lat: number): { slug: string; km: number } {
  let best = { slug: index.order[0], km: Infinity };
  for (const slug of index.order) {
    const km = kmFromCity(index, slug, lon, lat);
    if (km < best.km) best = { slug, km };
  }
  return best;
}

/** "340 km", "1,200 km": rounded to what a person would say. */
export function roughKm(km: number): string {
  const r = km < 20 ? Math.round(km) : km < 200 ? Math.round(km / 5) * 5 : Math.round(km / 10) * 10;
  return `${r.toLocaleString("en-US")} km`;
}
