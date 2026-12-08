import { describe, expect, it } from "vitest";
import {
  areaLabel,
  cellCenter,
  cellIndex,
  distanceKm,
  fingerprintAt,
  fingerprints,
  nearbyStays,
  nearestCell,
  notablePlaces,
  walkMinutes,
  width,
} from "./fingerprint";
import { GROUPS, makeCity } from "./fixtures";

const city = makeCity("testville", [
  { counts: { coffee: 10, bars: 30 }, busy: 0.9, indie: 0.25, transit: 0.5, green: 0.12, label: "Old Town" },
  { counts: { restaurants: 40 }, busy: 0.2, label: null },
  { counts: { groceries: 20, family: 20 } },
]);

describe("decoding", () => {
  it("reads counts and traits back from the flat array", () => {
    expect(width(city)).toBe(GROUPS.length + 4);
    const f = fingerprintAt(city, 0);
    expect(f.total).toBe(40);
    expect(f.counts[GROUPS.indexOf("bars")]).toBe(30);
    expect(f.shares.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    expect(f.busy).toBeCloseTo(0.9);
    expect(f.indie).toBeCloseTo(0.25);
    expect(f.green).toBeCloseTo(0.12);
  });

  it("caches decoded fingerprints per city", () => {
    expect(fingerprints(city)).toBe(fingerprints(city));
    expect(fingerprints(city)[1].total).toBe(40);
  });

  it("knows each hexagon's name, or that it has none", () => {
    expect(areaLabel(city, 0)).toBe("Old Town");
    expect(areaLabel(city, 1)).toBeNull();
  });

  it("indexes cells by id", () => {
    expect(cellIndex(city).get(city.cells[2])).toBe(2);
  });
});

describe("nearestCell", () => {
  it("finds the hexagon under a point", () => {
    const [lon, lat] = cellCenter(city, 1);
    expect(nearestCell(city, lon, lat)).toBe(1);
  });

  it("falls back to the closest comparable hexagon nearby", () => {
    const [lon, lat] = cellCenter(city, 0);
    expect(nearestCell(city, lon, lat - 0.004)).toBe(0); // ~450 m south
  });

  it("gives up when nothing is close", () => {
    expect(nearestCell(city, 0, 0)).toBeNull();
  });
});

describe("places around a hexagon", () => {
  it("lists its example places", () => {
    expect(notablePlaces(city, 0).map((p) => p.name)).toEqual(["Café Un", "Bar Deux"]);
  });

  it("finds the closest stays, nearest first, within reach", () => {
    const at = cellCenter(city, 0);
    const stays = nearbyStays(city, at, 3, 1);
    expect(stays.map((s) => s.name)).toEqual(["Near Hotel", "Middle Hostel"]);
    expect(stays[0].km).toBeLessThan(stays[1].km);
    expect(stays.every((s) => distanceKm(at, [s.lon, s.lat]) <= 1)).toBe(true);
    expect(nearbyStays(city, at, 1, 1)).toHaveLength(1);
  });

  it("turns distance into walking minutes", () => {
    expect(walkMinutes(0)).toBe(1);
    expect(walkMinutes(0.8)).toBe(13);
    expect(walkMinutes(1)).toBeGreaterThan(walkMinutes(0.5));
  });
});
