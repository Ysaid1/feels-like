/**
 * Which parts of the destination to highlight. Painting every hexagon makes a
 * wall of color that hides the streets underneath, so by default the map only
 * outlines the areas worth a look:
 *
 *  - "closest": within a few points of the best match,
 *  - "similar": a bit further, but still among the city's best,
 *
 * and never more than a small share of the city, so a city where everything
 * is alike still gets a focused map. Measured on the featured neighborhoods
 * against every other city: ~5–50 "closest" and ~50–130 "similar" hexagons.
 */
export const CLOSEST_WITHIN = 5;
export const SIMILAR_WITHIN = 12;
export const MAX_SHARE = 0.08;

export interface Zones {
  closest: number[];
  similar: number[];
}

export interface ZoneOptions {
  /** Also include anything scoring at least this (the weakest numbered pick), so every pin sits in a zone. */
  floor?: number;
  /** Areas never to highlight (the original area, when searching its own city). */
  exclude?: (i: number) => boolean;
}

export function zones(scores: ArrayLike<number>, best: number, opts: ZoneOptions = {}): Zones {
  const { floor = Infinity, exclude } = opts;
  const n = scores.length;
  const cut = Math.min(best - SIMILAR_WITHIN, floor);
  const cap = Math.max(1, Math.floor(n * MAX_SHARE));
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => scores[b] - scores[a]);
  const closest: number[] = [];
  const similar: number[] = [];
  for (const i of order) {
    const s = scores[i];
    if (s < cut || closest.length + similar.length >= cap) break; // sorted: nothing further qualifies
    if (exclude?.(i)) continue;
    if (s >= best - CLOSEST_WITHIN) closest.push(i);
    else similar.push(i);
  }
  return { closest, similar };
}
