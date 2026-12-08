import { cellToLatLng, gridDisk, latLngToCell } from "h3-js";
import { describe, expect, it } from "vitest";
import { distanceKm } from "./fingerprint";
import type { CityData } from "./types";
import { boundsAround, FLY_KM, flightMs, hexFeatures, metersPerPixel, sameScaleZoom, walkArea, zoneFeatures } from "./geo";

describe("boundsAround", () => {
  it("pads a box by the same distance in every direction", () => {
    const [w, s, e, n] = boundsAround([[13.4, 52.5]], 1);
    expect(distanceKm([w, 52.5], [13.4, 52.5])).toBeCloseTo(1, 1);
    expect(distanceKm([e, 52.5], [13.4, 52.5])).toBeCloseTo(1, 1);
    expect(distanceKm([13.4, s], [13.4, 52.5])).toBeCloseTo(1, 1);
    expect(distanceKm([13.4, n], [13.4, 52.5])).toBeCloseTo(1, 1);
  });

  it("spans every point", () => {
    const b = boundsAround(
      [
        [-9.15, 38.71],
        [-9.12, 38.75],
      ],
      0,
    );
    expect(b).toEqual([-9.15, 38.71, -9.12, 38.75]);
  });
});

describe("map geometry", () => {
  const origin = latLngToCell(52.5, 13.4, 9);
  const ring = walkArea(origin);
  // Only the cells matter here: the origin, then its six neighbors.
  const city = { cells: gridDisk(origin, 1) } as CityData;
  const shapes = (g: GeoJSON.Geometry) => (g as GeoJSON.MultiPolygon).coordinates;

  it("a walk area is one hexagon plus two rings, about a 10-minute walk across", () => {
    expect(ring.coordinates).toHaveLength(1); // one shape, no holes
    expect(ring.coordinates[0]).toHaveLength(1);
    const [lat, lon] = cellToLatLng(origin);
    const far = Math.max(...ring.coordinates[0][0].map((p) => distanceKm([lon, lat], p as [number, number])));
    expect(far).toBeGreaterThan(0.6);
    expect(far).toBeLessThan(1.1);
  });

  it("hexagon features carry their index as id and their score", () => {
    const fc = hexFeatures(city, Float32Array.from([10, 20, 30, 40, 50, 60, 70]));
    expect(fc.features).toHaveLength(7);
    expect(fc.features.map((f) => [f.id, f.properties?.s])[2]).toEqual([2, 30]);
    expect(hexFeatures(city, null).features.every((f) => f.properties?.s === 0)).toBe(true);
  });

  it("zones merge neighboring hexagons into one outline, similar around closest", () => {
    const fc = zoneFeatures(city, { closest: [0], similar: [1, 2, 3, 4, 5, 6] });
    expect(fc.features.map((f) => f.properties?.tier)).toEqual(["similar", "closest"]);
    // Seven touching hexagons make one shape (not seven), with no holes.
    expect(shapes(fc.features[0].geometry)).toHaveLength(1);
    expect(shapes(fc.features[0].geometry)[0]).toHaveLength(1);
    expect(shapes(fc.features[1].geometry)).toHaveLength(1);
  });

  it("zones that don't touch stay separate, and no zones draw nothing", () => {
    const far = { cells: [origin, latLngToCell(52.6, 13.5, 9)] } as CityData;
    const fc = zoneFeatures(far, { closest: [], similar: [0, 1] });
    expect(fc.features).toHaveLength(1);
    expect(shapes(fc.features[0].geometry)).toHaveLength(2);
    expect(zoneFeatures(city, { closest: [], similar: [] }).features).toHaveLength(0);
  });
});

describe("same scale", () => {
  it("meters per pixel match MapLibre's 512-pixel tiles", () => {
    expect(metersPerPixel(0, 0)).toBeCloseTo(78271.517, 2);
    expect(metersPerPixel(1, 0)).toBeCloseTo(metersPerPixel(0, 0) / 2, 6);
    expect(metersPerPixel(13, 60)).toBeCloseTo(metersPerPixel(13, 0) / 2, 6);
  });

  it.each([
    ["Berlin to Lisbon", 52.5, 38.7],
    ["Tokyo to Copenhagen", 35.7, 55.7],
    ["Mexico City to Toronto", 19.4, 43.7],
    ["the same city", 48.85, 48.85],
  ])("%s: a block is as many pixels wide in both maps", (_, from, to) => {
    for (const zoom of [11, 13.5, 15]) {
      const z = sameScaleZoom(zoom, from, to);
      expect(metersPerPixel(z, to)).toBeCloseTo(metersPerPixel(zoom, from), 6);
    }
  });

  it("zooms in further toward the equator, where Mercator stretches least", () => {
    expect(sameScaleZoom(13, 52.5, 38.7)).toBeGreaterThan(13);
    expect(sameScaleZoom(13, 38.7, 52.5)).toBeLessThan(13);
    expect(sameScaleZoom(13, 40, 40)).toBe(13);
  });
});

describe("flights", () => {
  it("take longer the farther they go, between two and four seconds", () => {
    const kms = [FLY_KM, 100, 500, 1_000, 2_300, 9_000, 18_000];
    const ms = kms.map(flightMs);
    expect(ms).toEqual([...ms].sort((a, b) => a - b));
    expect(Math.min(...ms)).toBe(2000);
    expect(Math.max(...ms)).toBe(3800);
    expect(flightMs(0)).toBe(2000);
    expect(flightMs(2_300)).toBeGreaterThan(3000); // Berlin to Lisbon
  });
});
