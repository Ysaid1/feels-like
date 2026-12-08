// Small hand-made cities for unit tests: every number is chosen, nothing is real.
import { cellToLatLng, gridDisk, latLngToCell } from "h3-js";
import type { CityData, Fingerprint } from "./types";

export const GROUPS = [
  "coffee",
  "restaurants",
  "quick_bites",
  "bars",
  "nightlife",
  "fashion",
  "indie_shops",
  "everyday_shops",
  "groceries",
  "culture",
  "sights",
  "fitness",
  "services",
  "outdoors",
  "family",
  "hotels",
];

/** A flat baseline: every group is 1/16 of an average area. */
export const BASELINE = GROUPS.map(() => 1 / GROUPS.length);

export function fp(counts: Partial<Record<string, number>>, traits: Partial<Omit<Fingerprint, "counts" | "total" | "shares">> = {}): Fingerprint {
  const c = GROUPS.map((g) => counts[g] ?? 0);
  const total = c.reduce((a, b) => a + b, 0);
  return {
    counts: c,
    total,
    shares: c.map((v) => (total ? v / total : 0)),
    busy: traits.busy ?? 0.5,
    indie: traits.indie ?? 0.5,
    transit: traits.transit ?? 0.5,
    green: traits.green ?? 0.1,
  };
}

interface CellSpec {
  counts: Partial<Record<string, number>>;
  busy?: number;
  indie?: number;
  transit?: number;
  green?: number;
  label?: string | null;
}

/**
 * A city whose cells walk east from `origin` in steps of `stepKm` (roughly),
 * one per spec. Lodging and notable places are attached to the first cell.
 */
export function makeCity(slug: string, specs: CellSpec[], origin: [number, number] = [2.35, 48.85], stepKm = 1): CityData {
  const [lon0, lat0] = origin;
  const dLon = stepKm / (111.32 * Math.cos((lat0 * Math.PI) / 180));
  const cells: string[] = [];
  for (let i = 0; i < specs.length; i++) {
    let c = latLngToCell(lat0, lon0 + i * dLon, 9);
    // Never two specs on one cell.
    if (cells.includes(c)) c = gridDisk(c, 1).find((x) => !cells.includes(x))!;
    cells.push(c);
  }
  const labels: string[] = [];
  const label = specs.map((s) => {
    if (!s.label) return -1;
    let k = labels.indexOf(s.label);
    if (k < 0) {
      labels.push(s.label);
      k = labels.length - 1;
    }
    return k;
  });
  const features = specs.flatMap((s) => [
    ...GROUPS.map((g) => s.counts[g] ?? 0),
    Math.round((s.busy ?? 0.5) * 100),
    Math.round((s.indie ?? 0.5) * 100),
    Math.round((s.transit ?? 0.5) * 100),
    Math.round((s.green ?? 0.1) * 100),
  ]);
  const [lat1, lon1] = cellToLatLng(cells[0]);
  return {
    slug,
    name: slug[0].toUpperCase() + slug.slice(1),
    country: "XX",
    release: "test",
    groups: GROUPS,
    cells,
    features,
    label,
    labels,
    notable: { offsets: [0, 2, ...specs.slice(1).map(() => 2)], places: [0, 1] },
    places: { name: ["Café Un", "Bar Deux"], group: [0, 3], lon: [lon1, lon1 + 0.001], lat: [lat1, lat1] },
    lodging: {
      name: ["Near Hotel", "Far Hotel", "Middle Hostel"],
      lon: [lon1 + 0.001, lon1 + 0.05, lon1 + 0.004],
      lat: [lat1, lat1, lat1],
      website: ["https://near.example", "", "middle.example/rooms"],
    },
  };
}
