import { describe, expect, it } from "vitest";
import { EMPTY, parseHash, toHash, type ViewState } from "./url";

const CITIES = new Set(["berlin", "lisbon"]);
const CELL = "891f18b25b3ffff";

describe("URL state", () => {
  it("round-trips a full view", () => {
    const v: ViewState = { from: { city: "berlin", cell: CELL, name: "Kreuzberg" }, to: "lisbon", focus: ["coffee", "nightlife"], checks: [] };
    const h = toHash(v);
    expect(h).toBe(`#from=berlin&at=${CELL}&name=Kreuzberg&to=lisbon&focus=coffee%2Cnightlife`);
    expect(parseHash(h, CITIES)).toEqual(v);
  });

  it("keeps names with accents and spaces intact", () => {
    const v: ViewState = { from: { city: "berlin", cell: CELL, name: "Gràcia & Co" }, to: null, focus: [], checks: [] };
    expect(parseHash(toHash(v), CITIES)).toEqual(v);
  });

  it("is empty for an empty view", () => {
    expect(toHash(EMPTY)).toBe("");
    expect(parseHash("", CITIES)).toEqual(EMPTY);
  });

  it("drops anything it doesn't recognise", () => {
    expect(parseHash("#from=atlantis&at=" + CELL, CITIES).from).toBeNull();
    expect(parseHash("#from=berlin&at=not-a-cell", CITIES).from).toBeNull();
    expect(parseHash("#to=atlantis", CITIES).to).toBeNull();
    expect(parseHash("#focus=coffee,teleporters,coffee", CITIES).focus).toEqual(["coffee"]);
  });

  it("works without a display name", () => {
    expect(parseHash(`#from=berlin&at=${CELL}`, CITIES).from).toEqual({ city: "berlin", cell: CELL, name: null });
  });

  it("keeps the exact point searched for", () => {
    const v: ViewState = { from: { city: "berlin", cell: CELL, name: "Oranienstraße 12", pt: [13.41875, 52.50111] }, to: null, focus: [], checks: [] };
    const h = toHash(v);
    expect(h).toContain("pt=52.50111%2C13.41875");
    expect(parseHash(h, CITIES)).toEqual(v);
    expect(parseHash(`#from=berlin&at=${CELL}&pt=999,1`, CITIES).from).toEqual({ city: "berlin", cell: CELL, name: null });
  });

  it("round-trips the places being checked, commas in their names and all", () => {
    const v: ViewState = {
      from: { city: "berlin", cell: CELL, name: null },
      to: "lisbon",
      focus: [],
      checks: [
        { lon: -9.13812, lat: 38.71041, label: "Rua Augusta, 100" },
        { lon: -9.14, lat: 38.715, label: "Hotel Avenida Palace" },
      ],
    };
    const h = toHash(v);
    expect(h).toContain("check=38.71041%2C-9.13812%2CRua+Augusta%2C+100");
    expect(parseHash(h, CITIES)).toEqual(v);
  });

  it("keeps at most five checks, only with a destination, and skips broken ones", () => {
    const six = Array.from({ length: 6 }, (_, k) => `check=38.7${k},-9.1,Place ${k}`).join("&");
    expect(parseHash(`#to=lisbon&${six}`, CITIES).checks.map((c) => c.label)).toEqual(["Place 0", "Place 1", "Place 2", "Place 3", "Place 4"]);
    expect(parseHash(`#${six}`, CITIES).checks).toEqual([]);
    expect(parseHash("#to=lisbon&check=north,south,X&check=95,10,Y&check=38.7,-9.1", CITIES).checks).toEqual([
      { lon: -9.1, lat: 38.7, label: "38.70000, -9.10000" },
    ]);
  });
});
