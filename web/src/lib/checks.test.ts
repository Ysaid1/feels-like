import { describe, expect, it } from "vitest";
import { assess, beats, shortDistance, standing, whereabouts, type Assessment } from "./checks";
import { cellCenter, fingerprints, nearestCell } from "./fingerprint";
import { rank, weightsFor } from "./match";
import { loadCity, loadIndex } from "./testdata";
import { zones } from "./zones";

describe("beats", () => {
  it("is the share of scores strictly below", () => {
    expect(beats([10, 20, 30, 40], 30)).toBe(50);
    expect(beats([10, 20, 30, 40], 41)).toBe(100);
    expect(beats([10, 20, 30, 40], 10)).toBe(0);
    expect(beats([], 50)).toBe(0);
  });
});

describe("shortDistance", () => {
  it("rounds the way people say it", () => {
    expect(shortDistance(0.02)).toBe("50 m");
    expect(shortDistance(0.362)).toBe("350 m");
    expect(shortDistance(1.24)).toBe("1.2 km");
    expect(shortDistance(12.4)).toBe("12 km");
  });
});

describe("assessing a place against Kreuzberg, in Lisbon", () => {
  const index = loadIndex();
  const groupIds = index.groups.map((g) => g.id);
  const berlin = loadCity("berlin");
  const lisbon = loadCity("lisbon");
  const src = fingerprints(berlin)[nearestCell(berlin, 13.4233, 52.4986)!];
  const result = rank(src, lisbon, weightsFor(groupIds));
  const z = zones(result.scores, result.top[0].score, { floor: result.top[result.top.length - 1].score });

  it("scores the best match as the best match", () => {
    const [lon, lat] = result.top[0].center;
    const a = assess(lisbon, result.scores, z, result.top, { lon, lat, label: "x" });
    expect(a.index).toBe(result.top[0].index);
    expect(a.score).toBe(result.top[0].score);
    expect(a.beats).toBeGreaterThanOrEqual(99);
    expect(a.zone).toBe("closest");
    expect(a.nearest).toMatchObject({ n: 1, name: result.top[0].label });
    expect(a.nearest!.km).toBeLessThan(0.01);
    expect(whereabouts(a)[1]).toBe(`Right by match 1, ${result.top[0].label}`);
  });

  it("scores the city's weakest spot low", () => {
    let worst = 0;
    result.scores.forEach((s, i) => {
      if (s < result.scores[worst]) worst = i;
    });
    const [lon, lat] = cellCenter(lisbon, worst);
    const a = assess(lisbon, result.scores, z, result.top, { lon, lat, label: "x" });
    expect(a.beats).toBe(0);
    expect(a.zone).toBeNull();
    expect(whereabouts(a)[0]).toBe("Outside the highlighted areas");
    expect(standing(a, "Kreuzberg", "Lisbon")).toBe("More like Kreuzberg than 0% of Lisbon");
  });

  it("can't score the middle of the river", () => {
    const a = assess(lisbon, result.scores, z, result.top, { lon: -9.12, lat: 38.67, label: "Tagus" });
    expect(a).toMatchObject({ index: null, score: null, beats: null, zone: null });
    expect(a.nearest).not.toBeNull();
    expect(standing(a, "Kreuzberg", "Lisbon")).toBe("Too few places on the map around here to compare");
    expect(whereabouts(a)).toHaveLength(1);
  });
});

describe("whereabouts", () => {
  const base: Assessment = { index: 3, score: 70, beats: 90, zone: null, nearest: { n: 2, name: "Chiado", km: 1.24 } };
  it("names the zone and the nearest match", () => {
    expect(whereabouts({ ...base, zone: "similar" })).toEqual(["In an also-similar area", "1.2 km from match 2, Chiado"]);
    expect(whereabouts({ ...base, zone: "closest", nearest: { n: 1, name: "Bairro Alto", km: 0.2 } })).toEqual([
      "In a closest-match area",
      "Right by match 1, Bairro Alto",
    ]);
  });
});
