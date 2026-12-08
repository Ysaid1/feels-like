import { areaLabel, cellCenter, distanceKm, fingerprints } from "./fingerprint";
import type { CityData, Fingerprint } from "./types";

/**
 * Things a person can say matter most. Each one boosts some place groups
 * and/or some character traits when comparing two areas.
 */
export const FOCUS = {
  coffee: { label: "Cafés", groups: ["coffee"], traits: [] },
  food: { label: "Food", groups: ["restaurants", "quick_bites"], traits: [] },
  nightlife: { label: "Nightlife", groups: ["bars", "nightlife"], traits: [] },
  shopping: { label: "Shopping", groups: ["fashion", "indie_shops", "everyday_shops"], traits: [] },
  culture: { label: "Culture", groups: ["culture", "sights"], traits: [] },
  green: { label: "Parks", groups: ["outdoors"], traits: ["green"] },
} as const satisfies Record<string, { label: string; groups: string[]; traits: Trait[] }>;

export type FocusId = keyof typeof FOCUS;
export const FOCUS_IDS = Object.keys(FOCUS) as FocusId[];

export type Trait = "busy" | "indie" | "transit" | "green";
const TRAITS: Trait[] = ["busy", "indie", "transit", "green"];

const FOCUS_BOOST = 3;
/** How much the mix of places counts versus the character traits. */
const MIX_WEIGHT = 0.65;
const TRAIT_WEIGHT = 0.35;
/** Base weights per trait: busyness defines a place's feel the most. */
const TRAIT_BASE: Record<Trait, number> = { busy: 1.5, indie: 0.5, transit: 0.6, green: 0.8 };

export interface Weights {
  groups: number[];
  traits: Record<Trait, number>;
}

export function weightsFor(groupIds: string[], focus: FocusId[] = []): Weights {
  const groups = groupIds.map(() => 1);
  const traits = { ...TRAIT_BASE };
  for (const f of focus) {
    for (const g of FOCUS[f].groups) {
      const i = groupIds.indexOf(g);
      if (i >= 0) groups[i] = FOCUS_BOOST;
    }
    for (const t of FOCUS[f].traits) traits[t] = TRAIT_BASE[t] * FOCUS_BOOST;
  }
  return { groups, traits };
}

/** Parks matter in proportion, but 50% park is already "very green". */
function greenScale(g: number): number {
  return Math.min(1, g * 2);
}

/**
 * Distance between two areas in [0, 1]. 0 means identical.
 *
 * - Mix of places: weighted Hellinger distance between the two category
 *   distributions (the right tool for comparing proportions; robust to one
 *   area simply having more places overall).
 * - Character: weighted mean absolute difference of the within-city
 *   percentiles (busy, independent, transit) and park cover.
 */
export function distance(a: Fingerprint, b: Fingerprint, w: Weights): number {
  let num = 0;
  let sa = 0;
  let sb = 0;
  for (let g = 0; g < a.shares.length; g++) {
    num += w.groups[g] * Math.sqrt(a.shares[g] * b.shares[g]);
    sa += w.groups[g] * a.shares[g];
    sb += w.groups[g] * b.shares[g];
  }
  const affinity = sa > 0 && sb > 0 ? num / Math.sqrt(sa * sb) : 0;
  const mix = Math.sqrt(Math.max(0, 1 - affinity));

  let traitSum = 0;
  let traitW = 0;
  for (const t of TRAITS) {
    const va = t === "green" ? greenScale(a.green) : a[t];
    const vb = t === "green" ? greenScale(b.green) : b[t];
    traitSum += w.traits[t] * Math.abs(va - vb);
    traitW += w.traits[t];
  }
  const traits = traitSum / traitW;
  return MIX_WEIGHT * mix + TRAIT_WEIGHT * traits;
}

/**
 * Turn a distance into the percentage people see. Calibrated on real pairs
 * (see eval.test.ts): a near-identical area scores ~95+, a good cross-city
 * twin 80–90, an unrelated urban area 40–60.
 */
const SCORE_SCALE = 0.55;
export function score(d: number): number {
  return Math.max(0, Math.min(100, Math.round(100 * (1 - d / SCORE_SCALE))));
}

export interface Match {
  index: number;
  score: number;
  distance: number;
  label: string | null;
  center: [number, number];
}

export interface RankResult {
  /** Score of every comparable hexagon in the destination, by index. */
  scores: Float32Array;
  /** The best few distinct areas, best first. */
  top: Match[];
}

/** When searching the original area's own city, skip anything this close to it. */
export const AVOID_KM = 2;

export interface RankOptions {
  /** How many areas to return. */
  count?: number;
  /** Minimum distance between any two returned areas. */
  minKm?: number;
  /** Skip areas near this point (the original area, when searching its own city). */
  avoid?: [number, number] | null;
  avoidKm?: number;
}

/**
 * Score every hexagon in `dest` against `source`, then pick the best few
 * *distinct* areas: each pick must be at least `minKm` from the others and,
 * where possible, carry a different neighborhood name, so the answers are
 * different parts of town rather than neighboring hexagons of one street.
 */
export function rank(source: Fingerprint, dest: CityData, w: Weights, opts: RankOptions = {}): RankResult {
  const { count = 3, minKm = 1.5, avoid = null, avoidKm = AVOID_KM } = opts;
  const fps = fingerprints(dest);
  const n = fps.length;
  const scores = new Float32Array(n);
  const dist = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    dist[i] = distance(source, fps[i], w);
    scores[i] = score(dist[i]);
  }
  const order = Array.from({ length: n }, (_, i) => i).sort((x, y) => dist[x] - dist[y]);

  const pick = (distinctNames: boolean): Match[] => {
    const top: Match[] = [];
    for (const i of order) {
      const center = cellCenter(dest, i);
      if (avoid && distanceKm(avoid, center) < avoidKm) continue;
      if (top.some((m) => distanceKm(m.center, center) < minKm)) continue;
      const label = areaLabel(dest, i);
      if (distinctNames && label && top.some((m) => m.label === label)) continue;
      top.push({ index: i, score: scores[i], distance: dist[i], label, center });
      if (top.length === count) break;
    }
    return top;
  };
  let top = pick(true);
  if (top.length < count) top = pick(false);
  return { scores, top };
}
