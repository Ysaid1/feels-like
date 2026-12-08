import { describe, expect, it } from "vitest";
import { buildEntries, normalize, search } from "./search";
import type { IndexData } from "./types";

const index = {
  release: "test",
  order: ["barcelona", "berlin", "london", "new-york"],
  cities: {
    barcelona: { name: "Barcelona" },
    berlin: { name: "Berlin" },
    london: { name: "London" },
    "new-york": { name: "New York" },
  },
  hoods: {
    barcelona: [
      ["Gràcia", 2.157, 41.403],
      ["Gràcia Nova", 2.15, 41.4],
      ["el Camp d'en Grassot i Gràcia Nova", 2.16, 41.41],
    ],
    berlin: [
      ["Kreuzberg", 13.41, 52.5],
      ["Friedrichshain-Kreuzberg", 13.43, 52.51],
    ],
    london: [
      ["Soho", -0.135, 51.513],
      ["Shoreditch", -0.078, 51.525],
    ],
    "new-york": [
      ["SoHo", -74.0, 40.723],
      ["Williamsburg", -73.957, 40.718],
    ],
  },
  picks: [
    { city: "berlin", name: "Kreuzberg", lon: 13.418, lat: 52.4995 },
    { city: "london", name: "Shoreditch", lon: -0.0777, lat: 51.5246 },
  ],
} as unknown as IndexData;

const entries = buildEntries(index);

describe("normalize", () => {
  it("ignores accents, case and punctuation", () => {
    expect(normalize("Gràcia")).toBe("gracia");
    expect(normalize("  Saint-Germain-des-Prés ")).toBe("saint germain des pres");
    expect(normalize("Earl’s Court")).toBe("earls court");
    expect(normalize("下北沢")).toBe("下北沢");
  });
});

describe("buildEntries", () => {
  it("lists picks once, first, ahead of other neighborhoods", () => {
    expect(entries.filter((e) => e.name === "Kreuzberg")).toHaveLength(1);
    expect(entries[0]).toMatchObject({ name: "Kreuzberg", pick: true, cityName: "Berlin" });
    // The pick's own coordinates win over the neighborhood point.
    expect(entries[0].lon).toBe(13.418);
  });
});

describe("search", () => {
  const names = (q: string) => search(entries, q).map((e) => `${e.name}/${e.city}`);

  it("finds names without their accents, exact names first", () => {
    expect(names("gracia")[0]).toBe("Gràcia/barcelona");
    expect(names("gracia")).toHaveLength(3);
  });

  it("matches the start of words as you type", () => {
    expect(names("kreuz")[0]).toBe("Kreuzberg/berlin");
    expect(names("kreuz")).toContain("Friedrichshain-Kreuzberg/berlin");
    expect(names("reuz")).toEqual([]);
  });

  it("uses the city to tell namesakes apart", () => {
    expect(names("soho")).toHaveLength(2);
    expect(names("soho london")).toEqual(["Soho/london"]);
    expect(names("soho new y")).toEqual(["SoHo/new-york"]);
  });

  it("suggests the well-known neighborhood for a bare city name", () => {
    expect(names("london")).toEqual(["Shoreditch/london"]);
  });

  it("returns nothing for nothing", () => {
    expect(search(entries, "   ")).toEqual([]);
    expect(search(entries, "zzzz")).toEqual([]);
  });

  it("respects the limit", () => {
    expect(search(entries, "g", 1)).toHaveLength(1);
  });
});
