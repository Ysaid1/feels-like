import { describe, expect, it } from "vitest";
import { findCity, findNamed, lookupAnywhere, lookupIn, resolveLine, type LookupData } from "./lookup";
import { buildEntries } from "./search";
import { loadCity, loadIndex, loadStreets } from "./testdata";

const index = loadIndex();
const entries = buildEntries(index);
/** Everything loaded, as it is once the app has fetched a city. */
const data: LookupData = { index, entries, city: loadCity, streets: loadStreets };
/** Nothing loaded yet. */
const cold: LookupData = { index, entries, city: () => undefined, streets: () => undefined };

describe("findCity", () => {
  it.each([
    ["350 5th Ave, New York, NY 10118, USA", "new-york", ["350 5th Ave"]],
    ["1600 Pennsylvania Avenue NW, Washington, DC 20500", "washington-dc", ["1600 Pennsylvania Avenue NW"]],
    ["Carrer de Mallorca, 401, 08013 Barcelona", "barcelona", ["Carrer de Mallorca 401"]],
    ["Via del Corso, 1, 00186 Roma RM, Italy", "rome", ["Via del Corso 1"]],
    ["Rua Augusta 100, 1100-053 Lisboa, Portugal", "lisbon", ["Rua Augusta 100"]],
    ["Prinsengracht 263-267, 1016 GV Amsterdam", "amsterdam", ["Prinsengracht 263-267"]],
    ["Nyhavn 17, 1051 København K", "copenhagen", ["Nyhavn 17"]],
    ["221B Baker St, London NW1 6XE", "london", ["221B Baker St"]],
    ["Paseo de la Reforma 50, Ciudad de México", "mexico-city", ["Paseo de la Reforma 50"]],
    ["6925 Hollywood Blvd, LA", "los-angeles", ["6925 Hollywood Blvd"]],
    ["Hotel Lisboa Plaza, Travessa do Salitre 7, Lisboa", "lisbon", ["Hotel Lisboa Plaza", "Travessa do Salitre 7"]],
  ])("%s", (text, slug, parts) => {
    expect(findCity(text, index)).toEqual({ slug, parts });
  });

  it("reads a city typed at the end", () => {
    expect(findCity("oranienstraße 12 berlin", index)).toEqual({ slug: "berlin", parts: ["oranienstrasse 12"] });
    expect(findCity("350 5th ave nyc", index)).toEqual({ slug: "new-york", parts: ["350 5th ave"] });
  });

  it("doesn't take a short name inside a street for a city", () => {
    expect(findCity("Calle de la Paz", index).slug).toBeNull();
    expect(findCity("Kreuzberg", index)).toEqual({ slug: null, parts: ["Kreuzberg"] });
    expect(findCity("Michigan Ave, Chicago, IL", index)).toEqual({ slug: "chicago", parts: ["Michigan Ave"] });
  });
});

describe("lookupAnywhere: a neighborhood you love", () => {
  it("finds neighborhoods by name, as before", () => {
    const r = lookupAnywhere("kreuzberg", data, null);
    expect(r.options[0]).toMatchObject({ kind: "hood", title: "Kreuzberg", city: "berlin" });
  });

  it("finds an address in the city it names", () => {
    const r = lookupAnywhere("Oranienstraße 12, Berlin", data, null);
    expect(r.options[0]).toMatchObject({ kind: "address", title: "Oranienstraße 12", city: "berlin", name: "Oranienstraße 12" });
    expect(r.options[0].detail).toMatch(/Berlin$/);
  });

  it("offers the Manhattan 5th Avenue before Brooklyn's, and downtown Boston's Beacon Street before Cambridge's", () => {
    const fifth = lookupAnywhere("350 5th Avenue, New York", data, null).options.filter((o) => o.kind === "address");
    expect(fifth.length).toBeGreaterThanOrEqual(2);
    expect(fifth[0].detail).not.toMatch(/Park Slope/);
    expect(fifth.map((o) => o.detail)).toContainEqual(expect.stringMatching(/Park Slope/));
    const beacon = lookupAnywhere("1 Beacon Street, Boston", data, null).options[0];
    expect(beacon.detail).not.toMatch(/Inman/);
  });

  it("finds an address in the city on the map when none is named", () => {
    const r = lookupAnywhere("350 5th avenue", data, "new-york");
    expect(r.options[0]).toMatchObject({ kind: "address", title: "350 5th Avenue", city: "new-york" });
  });

  it("asks for the city when an address could be anywhere", () => {
    const r = lookupAnywhere("350 5th avenue", data, null);
    expect(r.options).toEqual([]);
    expect(r.note).toContain("add the city");
  });

  it("finds a street without house numbers, by neighborhood", () => {
    const r = lookupAnywhere("Abbey Road, London", data, null);
    expect(r.options.length).toBeGreaterThan(0);
    // The street itself before places named after it, one per neighborhood it runs through.
    const streets = r.options.filter((o) => o.kind === "street" && o.title === "Abbey Road");
    expect(r.options.slice(0, streets.length)).toEqual(streets);
    expect(streets.map((o) => o.detail)).toContain("St. John's Wood, London");
  });

  it("takes coordinates and map links", () => {
    expect(lookupAnywhere("52.4986, 13.4233", data, null).options[0]).toMatchObject({ kind: "point", city: "berlin", name: null });
    const link = lookupAnywhere("https://www.google.com/maps/@38.7118,-9.1305,17z", data, null);
    expect(link.options[0]).toMatchObject({ kind: "point", city: "lisbon" });
  });

  it("says how far a point outside our cities is", () => {
    const r = lookupAnywhere("53.55, 9.99", data, null); // Hamburg
    expect(r.options).toEqual([]);
    expect(r.note).toMatch(/^That point is about 2\d0 km from Berlin\./);
  });

  it("says when a link has no location in it", () => {
    expect(lookupAnywhere("https://www.airbnb.com/rooms/12345", data, null).note).toContain("doesn't say where");
  });

  it("says when a city's streets are still loading", () => {
    const r = lookupAnywhere("Oranienstraße 12, Berlin", cold, null);
    expect(r.loading).toBe("berlin");
    expect(r.note).toBeNull();
  });
});

describe("lookupIn: checking a place in the destination", () => {
  it("finds an address", () => {
    // Written the Portuguese way.
    expect(lookupIn("Rua Augusta 100", data, "lisbon").options[0]).toMatchObject({ kind: "address", title: "Rua Augusta, 100", city: "lisbon" });
    expect(lookupIn("Rua Augusta 100, 1100-053 Lisboa", data, "lisbon").options[0]).toMatchObject({ kind: "address", title: "Rua Augusta, 100" });
  });

  it("finds a place to stay by its name", () => {
    const r = lookupIn("hyatt regency", data, "lisbon");
    expect(r.options[0]).toMatchObject({ kind: "stay", badge: "Place to stay" });
    expect(r.options[0].title).toMatch(/^Hyatt Regency Lisbo[an]$/);
  });

  it("says when a place is in another city", () => {
    expect(lookupIn("Oranienstraße 12, Berlin", data, "lisbon").note).toBe("That's in Berlin. Only places in Lisbon can be checked here.");
    expect(lookupIn("52.4986, 13.4233", data, "lisbon").note).toBe("That point is in Berlin, not Lisbon.");
    expect(lookupIn("41.15, -8.61", data, "lisbon").note).toMatch(/^That point is about \d+ km outside Lisbon\.$/); // Porto
  });

  it("resolves pasted lines one by one", () => {
    const hit = resolveLine("Rua Augusta 100", data, "lisbon");
    expect(typeof hit === "string" ? hit : hit.title).toBe("Rua Augusta, 100");
    expect(resolveLine("zzqq xyzzy", data, "lisbon")).toMatch(/^Nothing called “zzqq xyzzy” in Lisbon/);
  });
});

describe("findNamed", () => {
  it("matches the starts of words, accents optional, and prefers places to stay", () => {
    const lisbon = loadCity("lisbon");
    expect(findNamed(lisbon, "charming house bel")[0]?.name).toBe("Charming House Belém");
    expect(findNamed(lisbon, "ab")).toEqual([]); // too short to mean anything
  });
});
