// What's inside a ~10-minute walk, for drawing on the map: the named example
// places and the places to stay, for the open match and for the original.
import { getResolution, gridDisk, latLngToCell } from "h3-js";
import { KIND } from "./explain";
import { cellCenter, cellIndex, distanceKm, nearbyStays, type Place, type Stay } from "./fingerprint";
import { WALK_RINGS } from "./geo";
import type { CityData } from "./types";

/**
 * How far the walk outline reaches from the center of its hexagon: two rings
 * of resolution-9 hexagons (~0.3 km center to center) plus the outer half
 * hexagon. Dots are kept to the outline's hexagons and to this radius, so
 * every dot on the map sits inside the outline drawn around it.
 */
export const WALK_KM = 0.8;

/** The named example places within the walk around a hexagon, nearest first, each once. */
export function walkPlaces(city: CityData, i: number): Place[] {
  const idx = cellIndex(city);
  const center = cellCenter(city, i);
  const { offsets, places } = city.notable;
  const seen = new Set<number>();
  const out: (Place & { km: number })[] = [];
  for (const cell of gridDisk(city.cells[i], WALK_RINGS)) {
    const j = idx.get(cell);
    if (j === undefined) continue;
    for (let k = offsets[j]; k < offsets[j + 1]; k++) {
      const p = places[k];
      if (seen.has(p)) continue;
      seen.add(p);
      const place = { name: city.places.name[p], group: city.places.group[p], lon: city.places.lon[p], lat: city.places.lat[p] };
      const km = distanceKm(center, [place.lon, place.lat]);
      if (km <= WALK_KM) out.push({ ...place, km });
    }
  }
  out.sort((a, b) => a.km - b.km);
  return out.map(({ km: _, ...p }) => p);
}

/** Places to stay within the walk around a hexagon, nearest first (a handful: they're a pointer, not a listing). */
export function walkStays(city: CityData, i: number, limit = 15): Stay[] {
  const cell = city.cells[i];
  const res = getResolution(cell);
  const disk = new Set(gridDisk(cell, WALK_RINGS));
  return nearbyStays(city, cellCenter(city, i), Infinity, WALK_KM)
    .filter((s) => disk.has(latLngToCell(s.lat, s.lon, res)))
    .slice(0, limit);
}

/** How a place is identified between a card's list and its dot on the map. */
export const placeKeyOf = (p: { name: string; lon: number }) => `${p.name}|${p.lon}`;

/** One dot on the map. `color` is set for the places behind what the original area is known for. */
export interface MapPlace {
  name: string;
  /** "café", "bar"… or "hotel". */
  kind: string;
  lon: number;
  lat: number;
  color: string | null;
  hotel: boolean;
  /** Where clicking it leads: the place's website, or a map search. */
  url: string;
}

export function placeFeatures(places: MapPlace[]): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: places.map((p, id) => ({
      type: "Feature",
      id,
      properties: {
        name: p.name,
        kind: p.kind,
        url: p.url,
        hotel: p.hotel,
        color: p.color ?? "",
        keyed: p.color !== null,
      },
      geometry: { type: "Point", coordinates: [p.lon, p.lat] },
    })),
  };
}

/** The dots for one walk area: example places (colored when keyed) and places to stay. */
export function mapPlaces(
  city: CityData,
  i: number,
  colorOf: (group: number) => string | null,
  links: { place: (name: string) => string; stay: (s: Stay) => string },
): MapPlace[] {
  const places: MapPlace[] = walkPlaces(city, i).map((p) => ({
    name: p.name,
    kind: KIND[city.groups[p.group]] ?? "place",
    lon: p.lon,
    lat: p.lat,
    color: colorOf(p.group),
    hotel: false,
    url: links.place(p.name),
  }));
  const stays: MapPlace[] = walkStays(city, i).map((s) => ({
    name: s.name,
    kind: "hotel",
    lon: s.lon,
    lat: s.lat,
    color: null,
    hotel: true,
    url: links.stay(s),
  }));
  return [...places, ...stays];
}
