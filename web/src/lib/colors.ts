/**
 * The score scale for the swatch on each match card: one sequential hue,
 * light → dark, so "darker means more similar" reads without a key. The steps
 * are the validated blue ramp (100 → 650), the same ramp the match zones on
 * the map are drawn from.
 *
 * The domain is fixed (not stretched per city) so a color means the same
 * score everywhere: across all our cities, the median hexagon scores ~45 and
 * the best twin ~75–88 (see eval.test.ts).
 */
export const SCORE_STOPS: [score: number, color: string][] = [
  [35, "#cce3fd"],
  [50, "#84b9f3"],
  [62, "#338ced"],
  [72, "#2370cd"],
  [82, "#0f4a96"],
];

/** Positron's land color, which the zones are blended over. */
const LAND = "#f2f3f0";

/**
 * The two match zones: steps of the same blue ramp, light for "also
 * similar" and darker for "closest", as soft fills so the streets and names
 * show through, with crisp outlines. The closest zone sits inside the similar
 * one, so its fill stacks on top of it. Swatches are the blended result, so
 * the legend matches what the map shows.
 */
const SIMILAR_FILL = "#84b9f3";
const CLOSEST_FILL = "#2370cd";
const ZONE_OPACITY = 0.3;
const similarOnLand = mix(LAND, SIMILAR_FILL, ZONE_OPACITY);
export const ZONE = {
  similar: { fill: SIMILAR_FILL, opacity: ZONE_OPACITY, line: "#338ced", swatch: similarOnLand },
  closest: { fill: CLOSEST_FILL, opacity: ZONE_OPACITY, line: "#0f4a96", swatch: mix(similarOnLand, CLOSEST_FILL, ZONE_OPACITY) },
} as const;

/** A score's color on that scale, for the score swatches. */
export function scoreColor(score: number): string {
  const s = SCORE_STOPS;
  if (score <= s[0][0]) return s[0][1];
  for (let k = 1; k < s.length; k++) {
    if (score <= s[k][0]) {
      const t = (score - s[k - 1][0]) / (s[k][0] - s[k - 1][0]);
      return mix(s[k - 1][1], s[k][1], t);
    }
  }
  return s[s.length - 1][1];
}

export function mix(a: string, b: string, t: number): string {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return `#${pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
}

/** Plain words for a score, so "74%" means something without a key. */
export function scoreWords(score: number): string {
  if (score >= 80) return "Very similar";
  if (score >= 70) return "Similar";
  if (score >= 60) return "Somewhat similar";
  return "Loosely similar";
}

/**
 * Map dots for what the original area is known for (its standout groups,
 * most distinctive first): orange, aqua, violet. Validated as a set for
 * points on the map (every pair, for color-blind and full-color vision,
 * against the map's land color); blue is left to the match zones. They sit
 * below 3:1 on the land, so every dot has a white ring and a name on hover,
 * and the same colors key the chips in the panel and the legend.
 */
export const KEY_COLORS = ["#f47230", "#00b894", "#6a4ce2"] as const;

/** Every other place: a neutral that recedes behind the keyed ones. */
export const OTHER_PLACE = "#8b877f";
