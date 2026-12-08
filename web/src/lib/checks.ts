// "Check a place": how an address or listing the user has in mind scores
// against the original neighborhood, and where it stands among the city's
// hexagons and the highlighted matches.
import { areaLabel, distanceKm, nearestCell } from "./fingerprint";
import type { Match } from "./match";
import type { CityData } from "./types";
import type { Zones } from "./zones";

export interface Check {
  lon: number;
  lat: number;
  /** What the user picked: "Rua Augusta 100", "Hotel Avenida Palace"… */
  label: string;
}

/** At most this many places checked at once, lettered A–E. */
export const MAX_CHECKS = 5;
export const LETTERS = "ABCDE";

/**
 * A place is scored by its own hexagon, or the nearest comparable one within
 * this distance (a hexagon with too few places around it has no score).
 */
export const CHECK_KM = 0.6;

export interface Assessment {
  /** The hexagon scored, or null when there's too little on the map nearby. */
  index: number | null;
  score: number | null;
  /** The share of the city's hexagons it scores higher than, 0–100. */
  beats: number | null;
  /** Inside a highlighted match area. */
  zone: "closest" | "similar" | null;
  /** The nearest of the numbered matches. */
  nearest: { n: number; name: string; km: number } | null;
}

/** The share of `scores` strictly below `s`, as a whole percentage. */
export function beats(scores: ArrayLike<number>, s: number): number {
  let below = 0;
  for (let i = 0; i < scores.length; i++) if (scores[i] < s) below++;
  return scores.length ? Math.round((100 * below) / scores.length) : 0;
}

export function assess(city: CityData, scores: ArrayLike<number>, zones: Zones | null, top: Match[], c: Check): Assessment {
  const index = nearestCell(city, c.lon, c.lat, CHECK_KM);
  let nearest: Assessment["nearest"] = null;
  top.forEach((m, k) => {
    const km = distanceKm([c.lon, c.lat], m.center);
    if (!nearest || km < nearest.km) nearest = { n: k + 1, name: m.label ?? areaLabel(city, m.index) ?? "Unnamed area", km };
  });
  if (index === null) return { index: null, score: null, beats: null, zone: null, nearest };
  const score = scores[index];
  const zone = zones?.closest.includes(index) ? "closest" : zones?.similar.includes(index) ? "similar" : null;
  return { index, score, beats: beats(scores, score), zone, nearest };
}

/** "350 m", "1.2 km", "12 km". */
export function shortDistance(km: number): string {
  if (km < 1) return `${Math.max(50, Math.round((km * 1000) / 50) * 50)} m`;
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
}

/** One line on where a checked place stands, for its card. */
export function standing(a: Assessment, sourceName: string, cityName: string): string {
  if (a.score === null || a.beats === null) return "Too few places on the map around here to compare";
  return `More like ${sourceName} than ${a.beats}% of ${cityName}`;
}

/** Where a checked place is relative to the highlighted areas and the numbered matches. */
export function whereabouts(a: Assessment): string[] {
  const out: string[] = [];
  if (a.zone === "closest") out.push("In a closest-match area");
  else if (a.zone === "similar") out.push("In an also-similar area");
  else if (a.index !== null) out.push("Outside the highlighted areas");
  if (a.nearest) {
    out.push(a.nearest.km < 0.4 ? `Right by match ${a.nearest.n}, ${a.nearest.name}` : `${shortDistance(a.nearest.km)} from match ${a.nearest.n}, ${a.nearest.name}`);
  }
  return out;
}
