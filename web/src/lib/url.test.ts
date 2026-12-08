import { describe, expect, it } from "vitest";
import { EMPTY, parseHash, toHash, type ViewState } from "./url";

const CITIES = new Set(["berlin", "lisbon"]);
const CELL = "891f18b25b3ffff";

describe("URL state", () => {
  it("round-trips a full view", () => {
    const v: ViewState = { from: { city: "berlin", cell: CELL, name: "Kreuzberg" }, to: "lisbon", focus: ["coffee", "nightlife"] };
    const h = toHash(v);
    expect(h).toBe(`#from=berlin&at=${CELL}&name=Kreuzberg&to=lisbon&focus=coffee%2Cnightlife`);
    expect(parseHash(h, CITIES)).toEqual(v);
  });

  it("keeps names with accents and spaces intact", () => {
    const v: ViewState = { from: { city: "berlin", cell: CELL, name: "Gràcia & Co" }, to: null, focus: [] };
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
});
