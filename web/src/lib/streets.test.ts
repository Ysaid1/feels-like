import { describe, expect, it } from "vitest";
import { areaLabel, busiestPoint, distanceKm, nearestCell } from "./fingerprint";
import { findStreets, formatAddress, hasNumbers, locate, searchStreets, streetSpots, type StreetIndex } from "./streets";
import { loadCity, loadStreets } from "./testdata";

/** A tiny hand-made index: coordinates in 1/1000 degree steps from (0, 0). */
function index(streets: { name: string; runs: [lo: number, hi: number, x: number, y: number][] }[], opts: Partial<StreetIndex> = {}): StreetIndex {
  const idx: StreetIndex = { country: "DE", origin: [0, 0], scale: 1000, numberFirst: false, numberComma: false, names: [], offsets: [0], x: [], y: [], lo: [], hi: [], ...opts };
  for (const s of streets) {
    idx.names.push(s.name);
    for (const [lo, hi, x, y] of s.runs) {
      idx.lo.push(lo);
      idx.hi.push(hi);
      idx.x.push(x);
      idx.y.push(y);
    }
    idx.offsets.push(idx.lo.length);
  }
  return idx;
}

const city = index([
  { name: "Oranienstraße", runs: [[1, 19, 0, 0], [20, 40, 2, 0], [186, 205, 0, 1], [91, 118, 9, 0]] },
  { name: "Oranienplatz", runs: [[1, 10, 5, 5]] },
  { name: "Rua de São Bento", runs: [[1, 50, 20, 20]] },
  { name: "Abbey Road", runs: [[0, 0, 30, 30], [0, 0, 40, 30], [0, 0, 41, 30]] },
  { name: "5th Avenue", runs: [[300, 360, 50, 50], [340, 380, 80, 80]] },
  { name: "West 45th Street", runs: [[1, 99, 60, 60]] },
]);
const nowhere = () => null;

describe("findStreets", () => {
  it("matches typed words to the starts of a name's words, accents and ß optional", () => {
    expect(findStreets(city, ["oranienstrasse"]).map((s) => city.names[s])).toEqual(["Oranienstraße"]);
    expect(findStreets(city, ["oranien"]).map((s) => city.names[s])).toEqual(["Oranienplatz", "Oranienstraße"]);
    expect(findStreets(city, ["rua", "sao", "bento"]).map((s) => city.names[s])).toEqual(["Rua de São Bento"]);
  });

  it("knows the usual abbreviations", () => {
    expect(findStreets(city, ["w", "45th", "st"]).map((s) => city.names[s])).toEqual(["West 45th Street"]);
    expect(findStreets(city, ["5th", "ave"]).map((s) => city.names[s])).toEqual(["5th Avenue"]);
    expect(findStreets(city, ["abbey", "rd"]).map((s) => city.names[s])).toEqual(["Abbey Road"]);
  });

  it("lets small words be left out or added", () => {
    expect(findStreets(city, ["rua", "de", "sao", "bento"])).toHaveLength(1);
    expect(findStreets(city, ["rua", "sao", "bento"])).toHaveLength(1);
    expect(findStreets(city, ["de", "la"])).toEqual([]);
  });

  it("finds nothing when any real word is missing", () => {
    expect(findStreets(city, ["oranienstrasse", "berlin"])).toEqual([]);
  });
});

describe("locate", () => {
  const ora = city.names.indexOf("Oranienstraße");

  it("finds the run of numbers that holds the house number", () => {
    expect(locate(city, ora, 12)).toEqual([{ lon: 0, lat: 0, exact: true }]);
    expect(locate(city, ora, 100)).toEqual([{ lon: 0.009, lat: 0, exact: true }]);
    // Horseshoe numbering: 190 is across the street from the start, not at the far end.
    expect(locate(city, ora, 190)).toEqual([{ lon: 0, lat: 0.001, exact: true }]);
  });

  it("falls back to the nearest numbers when the number isn't known", () => {
    expect(locate(city, ora, 60)).toEqual([{ lon: 0.002, lat: 0, exact: false }]);
  });

  it("gives every distinct place a number exists on streets sharing a name", () => {
    const fifth = city.names.indexOf("5th Avenue");
    expect(locate(city, fifth, 350).map((p) => [p.lon, p.lat])).toEqual([
      [0.08, 0.08], // the narrower run first
      [0.05, 0.05],
    ]);
  });

  it("has nothing to say about streets without numbers", () => {
    const abbey = city.names.indexOf("Abbey Road");
    expect(hasNumbers(city, abbey)).toBe(false);
    expect(locate(city, abbey, 3)).toEqual([]);
  });
});

describe("streetSpots", () => {
  it("gives one spot per neighborhood, the longest stretch first", () => {
    const ora = city.names.indexOf("Oranienstraße");
    const areaOf = (lon: number) => (lon < 0.005 ? "Kreuzberg" : "Mitte");
    expect(streetSpots(city, ora, areaOf).map((s) => s.area)).toEqual(["Kreuzberg", "Mitte"]);
  });

  it("puts each spot on the street, not between its ends", () => {
    const ora = city.names.indexOf("Oranienstraße");
    const [spot] = streetSpots(city, ora, () => "Kreuzberg");
    const pts = [[0, 0], [0.002, 0], [0, 0.001], [0.009, 0]];
    expect(pts).toContainEqual([spot.lon, spot.lat]);
  });
});

describe("formatAddress", () => {
  it("writes the number the local way", () => {
    expect(formatAddress(city, "Oranienstraße", 12)).toBe("Oranienstraße 12");
    expect(formatAddress({ ...city, numberFirst: true }, "5th Avenue", 350)).toBe("350 5th Avenue");
    expect(formatAddress({ ...city, numberComma: true }, "Carrer de Mallorca", 401)).toBe("Carrer de Mallorca, 401");
  });
});

describe("searchStreets", () => {
  it("reads a number anywhere as the house number", () => {
    expect(searchStreets(city, "Oranienstraße 12", nowhere)[0]).toMatchObject({ kind: "address", title: "Oranienstraße 12", exact: true });
    expect(searchStreets(city, "12 oranienstr", nowhere)[0]).toMatchObject({ kind: "address", title: "Oranienstraße 12" });
  });

  it("reads a range, a postcode or a word for 'number' around the house number", () => {
    expect(searchStreets(city, "Oranienstraße 12-14", nowhere)[0]).toMatchObject({ title: "Oranienstraße 12", exact: true });
    expect(searchStreets(city, "Oranienstraße 12 10999", nowhere)[0]).toMatchObject({ title: "Oranienstraße 12", exact: true });
    expect(searchStreets(city, "Rua de São Bento, n.º 30", nowhere)[0]).toMatchObject({ title: "Rua de São Bento 30" });
    expect(searchStreets(city, "Oranienstr. Nr. 12", nowhere)[0]).toMatchObject({ title: "Oranienstraße 12" });
  });

  it("offers a guess from the nearest numbers only when no street has the number", () => {
    const two = index([
      { name: "Rua Castilho", runs: [[1, 50, 0, 0]] },
      { name: "Rua Jorge Castilho", runs: [[100, 120, 9, 9]] },
    ]);
    expect(searchStreets(two, "castilho 39", nowhere).filter((h) => h.kind === "address").map((h) => h.title)).toEqual(["Rua Castilho 39"]);
    // Nobody has a 90: each street's nearest numbers, marked as guesses.
    expect(searchStreets(two, "castilho 90", nowhere).filter((h) => h.kind === "address")).toEqual([
      expect.objectContaining({ title: "Rua Castilho 90", exact: false }),
      expect.objectContaining({ title: "Rua Jorge Castilho 90", exact: false }),
    ]);
  });

  it("lists the street itself after its addresses", () => {
    const hits = searchStreets(city, "oranienstrasse 12", nowhere);
    expect(hits.map((h) => h.kind)).toEqual(["address", "street"]);
  });

  it("keeps numbers that are part of a name ('West 45th Street')", () => {
    expect(searchStreets(city, "west 45", nowhere)[0]).toMatchObject({ kind: "street", title: "West 45th Street" });
    expect(searchStreets(city, "12 w 45th st", nowhere)[0]).toMatchObject({ kind: "address", title: "West 45th Street 12" });
  });

  it("won't take a kind of street alone as a name", () => {
    expect(searchStreets(city, "12 street", nowhere)).toEqual([]);
  });

  it("finds a street without numbers by name, by neighborhood", () => {
    const areaOf = (lon: number) => (lon < 0.035 ? "St John's Wood" : "Kilburn");
    expect(searchStreets(city, "abbey road", areaOf).map((h) => `${h.title} · ${h.area}`)).toEqual([
      "Abbey Road · Kilburn",
      "Abbey Road · St John's Wood",
    ]);
  });

  it("puts the place nearest the busiest area first when an address is in two places", () => {
    const at = (focus: [number, number]) =>
      searchStreets(city, "350 5th ave", nowhere, 6, focus)
        .filter((h) => h.kind === "address")
        .map((h) => [h.lon, h.lat]);
    expect(at([0.05, 0.05])).toEqual([[0.05, 0.05], [0.08, 0.08]]);
    expect(at([0.09, 0.09])).toEqual([[0.08, 0.08], [0.05, 0.05]]);
  });

  it("returns nothing for nothing", () => {
    expect(searchStreets(city, "  ", nowhere)).toEqual([]);
    expect(searchStreets(city, "zzzz", nowhere)).toEqual([]);
  });
});

describe("real addresses land where they are", () => {
  // [city, what someone types, where it really is (lon, lat)]
  const cases: [string, string, number, number][] = [
    ["washington-dc", "1600 Pennsylvania Avenue NW", -77.0365, 38.8977], // the White House
    ["new-york", "350 5th Avenue", -73.9857, 40.7484], // the Empire State Building
    ["amsterdam", "Prinsengracht 263", 4.884, 52.3752], // the Anne Frank House
    ["barcelona", "Carrer de Mallorca 401", 2.1744, 41.4036], // the Sagrada Família
    ["paris", "99 rue de Rivoli", 2.3338, 48.8622], // the Carrousel du Louvre
    ["berlin", "Platz der Republik 1", 13.3762, 52.5186], // the Reichstag
    ["copenhagen", "Nyhavn 17", 12.5906, 55.6797],
    ["rome", "via del corso 1", 12.4768, 41.9104], // Piazza del Popolo
    ["chicago", "233 S Wacker Dr", -87.6359, 41.8789], // Willis Tower
    ["seattle", "400 Broad St", -122.3493, 47.6205], // the Space Needle
    ["los-angeles", "6925 Hollywood Blvd", -118.3409, 34.1022], // TCL Chinese Theatre
    ["lisbon", "Rua Augusta 100", -9.1381, 38.7104],
    ["boston", "1 Beacon Street", -71.061, 42.358],
    ["miami", "1111 Lincoln Road", -80.14, 25.7907],
    ["london", "Abbey Road", -0.183, 51.532], // no house numbers in London: the street, by area
  ];

  it.each(cases)("%s: %s", (slug, query, lon, lat) => {
    const c = loadCity(slug);
    const areaOf = (x: number, y: number) => {
      const i = nearestCell(c, x, y, 0.5);
      return i === null ? null : areaLabel(c, i);
    };
    const hits = searchStreets(loadStreets(slug), query, areaOf, 6, busiestPoint(c));
    expect(hits.length).toBeGreaterThan(0);
    if (hits[0].kind === "address") {
      // The first suggestion is the right place, within a hexagon or two, even
      // when the address exists twice (5th Avenue in Brooklyn, Beacon Street in Cambridge).
      expect(hits[0].exact).toBe(true);
      expect(distanceKm([lon, lat], [hits[0].lon, hits[0].lat])).toBeLessThan(0.4);
    } else {
      // A street without numbers: one spot per neighborhood, the right one among them.
      expect(Math.min(...hits.slice(0, 3).map((h) => distanceKm([lon, lat], [h.lon, h.lat])))).toBeLessThan(0.4);
    }
  });

  it("finds each city's busiest area where you'd expect", () => {
    const near = (slug: string, lon: number, lat: number, km: number) =>
      expect(distanceKm(busiestPoint(loadCity(slug)), [lon, lat])).toBeLessThan(km);
    near("new-york", -73.99, 40.74, 4); // Midtown and below, not Brooklyn
    near("london", -0.13, 51.51, 3); // the West End
    near("boston", -71.06, 42.355, 2.5); // downtown, not Cambridge
  });

  it("names where an address is", () => {
    const c = loadCity("barcelona");
    const areaOf = (x: number, y: number) => {
      const i = nearestCell(c, x, y, 0.5);
      return i === null ? null : areaLabel(c, i);
    };
    expect(searchStreets(loadStreets("barcelona"), "Carrer de Mallorca 401", areaOf)[0]).toMatchObject({
      title: "Carrer de Mallorca, 401",
      area: "la Sagrada Família",
      exact: true,
    });
  });

  it("searching the biggest city stays fast", () => {
    const idx = loadStreets("los-angeles");
    searchStreets(idx, "warm up", () => null);
    const t = performance.now();
    for (let k = 0; k < 20; k++) searchStreets(idx, "6925 hollywood blvd", () => null);
    expect((performance.now() - t) / 20).toBeLessThan(30);
  });
});
