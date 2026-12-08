import { describe, expect, it } from "vitest";
import { CLOSEST_WITHIN, MAX_SHARE, SIMILAR_WITHIN, zones } from "./zones";

const city = (head: number[], size = 100, rest = 10) => [...head, ...Array(size - head.length).fill(rest)];

describe("zones", () => {
  it("splits the best areas into closest and similar", () => {
    const z = zones(city([80, 78, 70, 60, 40]), 80);
    expect(z.closest.sort()).toEqual([0, 1]);
    expect(z.similar).toEqual([2]);
  });

  it("uses the documented thresholds", () => {
    const best = 80;
    const z = zones(city([best, best - CLOSEST_WITHIN, best - CLOSEST_WITHIN - 1, best - SIMILAR_WITHIN, best - SIMILAR_WITHIN - 1]), best);
    expect(z).toEqual({ closest: [0, 1], similar: [2, 3] });
  });

  it("never highlights more than a small share of the city", () => {
    const z = zones(Array(1000).fill(90), 90);
    expect(z.closest.length + z.similar.length).toBe(1000 * MAX_SHARE);
  });

  it("reaches down to the weakest pick so every pin sits in a zone", () => {
    const z = zones(city([85, 70, 66, 50]), 85, { floor: 66 });
    expect(z.similar).toEqual([1, 2]);
  });

  it("skips excluded areas without counting them against the cap", () => {
    const z = zones(city([95, 94, 80, 79]), 80, { exclude: (i) => i < 2 });
    expect(z.closest).toEqual([2, 3]);
  });

  it("always keeps the single best area, and copes with an empty city", () => {
    expect(zones([50, 10], 50).closest).toEqual([0]);
    expect(zones([], 0)).toEqual({ closest: [], similar: [] });
  });
});
