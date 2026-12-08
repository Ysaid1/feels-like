import { describe, expect, it } from "vitest";
import { cellCenter, distanceKm } from "./fingerprint";
import { GROUPS, fp, makeCity } from "./fixtures";
import { distance, FOCUS, FOCUS_IDS, rank, score, weightsFor } from "./match";

const W = weightsFor(GROUPS);

describe("distance", () => {
  const a = fp({ coffee: 20, restaurants: 40, bars: 15, fashion: 10 }, { busy: 0.9, indie: 0.7 });
  const b = fp({ coffee: 5, restaurants: 30, groceries: 30, services: 30 }, { busy: 0.3, indie: 0.4 });

  it("is zero for identical areas and positive otherwise", () => {
    expect(distance(a, a, W)).toBe(0);
    expect(distance(a, b, W)).toBeGreaterThan(0);
  });

  it("is symmetric and bounded", () => {
    expect(distance(a, b, W)).toBeCloseTo(distance(b, a, W), 12);
    const opposite = fp({ coffee: 50 }, { busy: 1, indie: 1, transit: 1, green: 1 });
    const other = fp({ family: 50 }, { busy: 0, indie: 0, transit: 0, green: 0 });
    const d = distance(opposite, other, W);
    expect(d).toBeLessThanOrEqual(1);
    expect(d).toBeCloseTo(1, 5); // nothing in common at all
  });

  it("compares the mix of places, not how many there are", () => {
    const doubled = fp(Object.fromEntries(GROUPS.map((g, i) => [g, a.counts[i] * 2])), { busy: 0.9, indie: 0.7 });
    expect(distance(a, doubled, W)).toBeCloseTo(0, 12);
  });

  it("grows as the mix drifts apart", () => {
    const near = fp({ coffee: 18, restaurants: 42, bars: 15, fashion: 10 }, { busy: 0.9, indie: 0.7 });
    const far = fp({ coffee: 2, restaurants: 42, bars: 2, fashion: 40 }, { busy: 0.9, indie: 0.7 });
    expect(distance(a, near, W)).toBeLessThan(distance(a, far, W));
  });

  it("counts how busy an area is", () => {
    const calm = { ...a, busy: 0.1 };
    expect(distance(a, calm, W)).toBeGreaterThan(0.1);
  });
});

describe("weightsFor", () => {
  it("weighs everything equally without a focus", () => {
    expect(W.groups.every((w) => w === 1)).toBe(true);
  });

  it("boosts the groups and traits a focus names", () => {
    const w = weightsFor(GROUPS, ["nightlife", "green"]);
    for (const g of FOCUS.nightlife.groups) expect(w.groups[GROUPS.indexOf(g)]).toBeGreaterThan(1);
    expect(w.groups[GROUPS.indexOf("outdoors")]).toBeGreaterThan(1);
    expect(w.groups[GROUPS.indexOf("coffee")]).toBe(1);
    expect(w.traits.green).toBeGreaterThan(W.traits.green);
    expect(w.traits.busy).toBe(W.traits.busy);
  });

  it("knows every focus it offers", () => {
    for (const f of FOCUS_IDS) expect(() => weightsFor(GROUPS, [f])).not.toThrow();
  });
});

describe("score", () => {
  it("maps distance to a 0–100 percentage, best first", () => {
    expect(score(0)).toBe(100);
    expect(score(0.55)).toBe(0);
    expect(score(2)).toBe(0);
    expect(score(0.1)).toBeGreaterThan(score(0.2));
  });
});

describe("rank", () => {
  // A source with both cafés and bars, and a city with a café street, a bar
  // street, a mixed street and some unrelated places.
  const source = fp({ coffee: 30, bars: 30, restaurants: 40 }, { busy: 0.8 });
  const city = makeCity(
    "testville",
    [
      { counts: { coffee: 60, restaurants: 40 }, busy: 0.8, label: "Café Row" },
      { counts: { bars: 60, restaurants: 40 }, busy: 0.8, label: "Bar Row" },
      { counts: { coffee: 30, bars: 30, restaurants: 40 }, busy: 0.8, label: "Twin Town" },
      { counts: { coffee: 31, bars: 29, restaurants: 40 }, busy: 0.8, label: "Twin Town" },
      { counts: { groceries: 50, family: 50 }, busy: 0.1, label: "Suburbia" },
      { counts: { everyday_shops: 80, services: 20 }, busy: 0.5, label: "Mall Land" },
    ],
    [2.35, 48.85],
    2,
  );

  it("scores every hexagon and puts the closest twin first", () => {
    const r = rank(source, city, W);
    expect(r.scores).toHaveLength(city.cells.length);
    expect(r.top[0].label).toBe("Twin Town");
    expect(r.top[0].score).toBe(100);
    const sorted = [...r.top].map((m) => m.distance);
    expect(sorted).toEqual([...sorted].sort((x, y) => x - y));
  });

  it("returns different neighborhoods, spaced apart", () => {
    const r = rank(source, city, W, { count: 3, minKm: 1 });
    const labels = r.top.map((m) => m.label);
    expect(new Set(labels).size).toBe(labels.length);
    for (let i = 0; i < r.top.length; i++)
      for (let j = i + 1; j < r.top.length; j++) expect(distanceKm(r.top[i].center, r.top[j].center)).toBeGreaterThanOrEqual(1);
  });

  it("falls back to repeating a name rather than returning too few", () => {
    const r = rank(source, city, W, { count: 6, minKm: 0 });
    expect(r.top).toHaveLength(6);
  });

  it("lets a focus decide between two half-matches", () => {
    const cafes = rank(source, city, weightsFor(GROUPS, ["coffee"]), { count: 6, minKm: 0 }).top.map((m) => m.label);
    const bars = rank(source, city, weightsFor(GROUPS, ["nightlife"]), { count: 6, minKm: 0 }).top.map((m) => m.label);
    expect(cafes.indexOf("Café Row")).toBeLessThan(cafes.indexOf("Bar Row"));
    expect(bars.indexOf("Bar Row")).toBeLessThan(bars.indexOf("Café Row"));
  });

  it("skips the area around the original when searching its own city", () => {
    const at = cellCenter(city, 2);
    const r = rank(source, city, W, { avoid: at, avoidKm: 1 });
    for (const m of r.top) expect(distanceKm(m.center, at)).toBeGreaterThanOrEqual(1);
  });
});
