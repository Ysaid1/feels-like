/**
 * The similarity heatmap uses one sequential hue, light → dark, so "darker
 * means more similar" reads without a key. The steps are the validated blue
 * ramp (100 → 650). Low scores also fade out, so the basemap shows through
 * where nothing is similar and the eye lands on the dark patches.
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

export const OPACITY_STOPS: [score: number, opacity: number][] = [
  [30, 0.04],
  [50, 0.35],
  [65, 0.62],
  [80, 0.82],
];

/** Same scale as the map, for the legend and the score badges. */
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

function mix(a: string, b: string, t: number): string {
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
