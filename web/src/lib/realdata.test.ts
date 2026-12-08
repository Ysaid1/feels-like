// Checks on the real generated data in public/data: that the files are
// internally consistent, and that matching behaves sensibly on places whose
// character everyone knows. Regenerate the data with the pipeline first.
import { describe, expect, it } from "vitest";
import { cellCenter, distanceKm, fingerprints, nearestCell, width } from "./fingerprint";
import { rank, weightsFor } from "./match";
import { loadCity, loadIndex } from "./testdata";

const index = loadIndex();
const groupIds = index.groups.map((g) => g.id);
const W = weightsFor(groupIds);

const at = (slug: string, lon: number, lat: number) => {
  const city = loadCity(slug);
  const i = nearestCell(city, lon, lat);
  if (i === null) throw new Error(`${slug}: nothing comparable near ${lon},${lat}`);
  return { city, i, fp: fingerprints(city)[i] };
};

describe("generated data", () => {
  it("covers every city in the index, in order", () => {
    expect(index.order).toHaveLength(20);
    expect(Object.keys(index.cities).sort()).toEqual([...index.order].sort());
    expect(index.baseline).toHaveLength(groupIds.length);
    expect(index.baseline.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 3);
  });

  it.each(index.order)("%s: arrays line up and values are in range", (slug) => {
    const c = loadCity(slug);
    const n = c.cells.length;
    expect(n).toBeGreaterThan(500);
    expect(c.groups).toEqual(groupIds);
    expect(c.features).toHaveLength(n * width(c));
    expect(c.label).toHaveLength(n);
    expect(c.notable.offsets).toHaveLength(n + 1);
    expect(c.notable.offsets[n]).toBe(c.notable.places.length);
    const w = width(c);
    for (let i = 0; i < n; i++) {
      for (let k = groupIds.length; k < w; k++) {
        const v = c.features[i * w + k];
        expect(v >= 0 && v <= 100).toBe(true);
      }
    }
    // Nearly every hexagon has a neighborhood name to show.
    expect(c.label.filter((l) => l >= 0).length / n).toBeGreaterThan(0.95);
    // Lodging lists line up.
    const L = c.lodging;
    expect(new Set([L.name.length, L.lon.length, L.lat.length, L.website.length]).size).toBe(1);
  });

  it.each(index.picks.map((p) => [p.name, p] as const))("%s resolves to a comparable spot", (_, p) => {
    const city = loadCity(p.city);
    const i = nearestCell(city, p.lon, p.lat, 1.2);
    expect(i).not.toBeNull();
    expect(distanceKm([p.lon, p.lat], cellCenter(city, i!))).toBeLessThan(1.2);
  });
});

describe("matching on real places", () => {
  it("finds every famous neighborhood as its own best match", () => {
    for (const p of index.picks) {
      const { city, i, fp } = at(p.city, p.lon, p.lat);
      const r = rank(fp, city, W);
      expect(r.top[0].score, p.name).toBe(100);
      expect(distanceKm(r.top[0].center, cellCenter(city, i)), p.name).toBeLessThan(0.5);
    }
  });

  it("never returns the original area when searching its own city", () => {
    const { city, i, fp } = at("berlin", 13.418, 52.4995); // Kreuzberg
    const home = cellCenter(city, i);
    for (const m of rank(fp, city, W, { avoid: home }).top) expect(distanceKm(m.center, home)).toBeGreaterThanOrEqual(2);
  });

  it("matches a downtown with a downtown", () => {
    const sf = at("san-francisco", -122.4, 37.7946); // Financial District
    expect(sf.fp.busy).toBeGreaterThan(0.9);
    for (const dest of ["new-york", "london", "chicago"]) {
      const best = rank(sf.fp, loadCity(dest), W).top[0];
      expect(fingerprints(loadCity(dest))[best.index].busy, dest).toBeGreaterThan(0.85);
    }
  });

  it("matches a quiet residential street with a quiet residential street", () => {
    const sunset = at("san-francisco", -122.494, 37.752); // Outer Sunset
    expect(sunset.fp.busy).toBeLessThan(0.35);
    for (const dest of ["chicago", "london", "tokyo"]) {
      const top = rank(sunset.fp, loadCity(dest), W).top;
      for (const m of top) expect(fingerprints(loadCity(dest))[m.index].busy, dest).toBeLessThan(0.5);
    }
  });

  it("finds the well-known nightlife twins (regression guard)", () => {
    const wicker = at("chicago", -87.6776, 41.9088);
    const ny = rank(wicker.fp, loadCity("new-york"), W).top.map((m) => m.label);
    expect(ny).toContain("Williamsburg");
    const kreuzberg = at("berlin", 13.418, 52.4995);
    const nyk = rank(kreuzberg.fp, loadCity("new-york"), W).top.map((m) => m.label);
    expect(nyk.some((l) => ["Ridgewood", "Lower East Side", "Greenpoint", "Bushwick", "East Village", "Williamsburg"].includes(l ?? ""))).toBe(true);
  });

  it("scores the best cross-city twin in the calibrated 70–90 band", () => {
    const tops: number[] = [];
    for (const p of index.picks) {
      const src = at(p.city, p.lon, p.lat);
      for (const dest of ["new-york", "lisbon", "tokyo", "berlin"]) {
        if (dest !== p.city) tops.push(rank(src.fp, loadCity(dest), W).top[0].score);
      }
    }
    tops.sort((a, b) => a - b);
    const median = tops[Math.floor(tops.length / 2)];
    expect(median).toBeGreaterThanOrEqual(70);
    expect(median).toBeLessThanOrEqual(90);
  });

  it("ranks the biggest city fast enough to feel instant", () => {
    const src = at("london", -0.0777, 51.5246);
    const ny = loadCity("new-york");
    rank(src.fp, ny, W); // warm the decode cache, as a first visit does
    const t0 = performance.now();
    for (let k = 0; k < 10; k++) rank(src.fp, ny, weightsFor(groupIds, k % 2 ? ["coffee"] : []));
    expect((performance.now() - t0) / 10).toBeLessThan(50);
  });
});
