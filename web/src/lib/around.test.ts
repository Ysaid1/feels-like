// What the map draws inside the walk around a hexagon, checked on real data
// (public/data) so the dots match what the cards list.
import { gridDisk, latLngToCell } from "h3-js";
import { describe, expect, it } from "vitest";
import { mapPlaces, placeFeatures, placeKeyOf, WALK_KM, walkPlaces, walkStays, type MapPlace } from "./around";
import { KIND } from "./explain";
import { cellCenter, distanceKm, nearestCell } from "./fingerprint";
import { WALK_RINGS } from "./geo";
import { loadCity } from "./testdata";

// Kreuzberg (Berlin) and Alfama (Lisbon): busy, with plenty around them.
const spots = [
  { slug: "berlin", lon: 13.4233, lat: 52.4986 },
  { slug: "lisbon", lon: -9.1305, lat: 38.7118 },
];

const at = (slug: string, lon: number, lat: number) => {
  const city = loadCity(slug);
  const i = nearestCell(city, lon, lat);
  if (i === null) throw new Error(`${slug}: nothing near ${lon},${lat}`);
  return { city, i };
};

describe.each(spots)("the walk around $slug", ({ slug, lon, lat }) => {
  const { city, i } = at(slug, lon, lat);
  const center = cellCenter(city, i);
  const disk = new Set(gridDisk(city.cells[i], WALK_RINGS));
  const inside = (p: { lon: number; lat: number }) => disk.has(latLngToCell(p.lat, p.lon, 9));

  it("lists the places of every hexagon in the walk, not just the middle one", () => {
    const places = walkPlaces(city, i);
    const own = city.notable.offsets[i + 1] - city.notable.offsets[i];
    expect(places.length).toBeGreaterThan(own);
    expect(places.length).toBeGreaterThan(20);
  });

  it("keeps every place inside the outline, nearest first, each once", () => {
    const places = walkPlaces(city, i);
    const km = places.map((p) => distanceKm(center, [p.lon, p.lat]));
    expect(km.every((d) => d <= WALK_KM)).toBe(true);
    expect(places.every(inside)).toBe(true);
    expect(km).toEqual([...km].sort((a, b) => a - b));
    expect(new Set(places.map(placeKeyOf)).size).toBe(places.length);
  });

  it("keeps places to stay inside the outline too, at most a handful", () => {
    const stays = walkStays(city, i);
    expect(stays.length).toBeGreaterThan(0);
    expect(stays.length).toBeLessThanOrEqual(15);
    expect(stays.every(inside)).toBe(true);
    expect(stays.map((s) => s.km)).toEqual(stays.map((s) => s.km).sort((a, b) => a - b));
    expect(walkStays(city, i, 3)).toEqual(stays.slice(0, 3));
  });

  it("makes one dot per place and per stay, colored only where asked", () => {
    const cafe = city.groups.indexOf("coffee");
    const dots = mapPlaces(city, i, (g) => (g === cafe ? "#f47230" : null), {
      place: (name) => `search:${name}`,
      stay: (s) => `stay:${s.name}`,
    });
    const places = walkPlaces(city, i);
    const stays = walkStays(city, i);
    expect(dots).toHaveLength(places.length + stays.length);

    const placeDots = dots.filter((d) => !d.hotel);
    expect(placeDots.map((d) => d.name)).toEqual(places.map((p) => p.name));
    placeDots.forEach((d, k) => {
      const group = city.groups[places[k].group];
      expect(d.kind).toBe(KIND[group]);
      expect(d.color).toBe(group === "coffee" ? "#f47230" : null);
      expect(d.url).toBe(`search:${d.name}`);
    });
    expect(placeDots.some((d) => d.color)).toBe(true);

    const stayDots = dots.filter((d) => d.hotel);
    expect(stayDots.map((d) => d.name)).toEqual(stays.map((s) => s.name));
    expect(stayDots.every((d) => d.kind === "hotel" && d.color === null && d.url === `stay:${d.name}`)).toBe(true);
  });
});

describe("placeFeatures", () => {
  const dots: MapPlace[] = [
    { name: "Café A", kind: "café", lon: 1, lat: 2, color: "#f47230", hotel: false, url: "https://a" },
    { name: "Hotel B", kind: "hotel", lon: 3, lat: 4, color: null, hotel: true, url: "https://b" },
  ];

  it("numbers features by position, so hover state can find them", () => {
    const fc = placeFeatures(dots);
    expect(fc.features.map((f) => f.id)).toEqual([0, 1]);
    expect(fc.features[1].geometry).toEqual({ type: "Point", coordinates: [3, 4] });
  });

  it("marks colored dots as keyed and never hands the map a null color", () => {
    const [a, b] = placeFeatures(dots).features.map((f) => f.properties);
    expect(a).toMatchObject({ name: "Café A", kind: "café", color: "#f47230", keyed: true, hotel: false, url: "https://a" });
    expect(b).toMatchObject({ color: "", keyed: false, hotel: true });
  });

  it("matches a card's place to its dot by name and position", () => {
    expect(placeKeyOf(dots[0])).toBe("Café A|1");
    expect(placeKeyOf({ name: "Café A", lon: 1.5 })).not.toBe(placeKeyOf(dots[0]));
  });
});
