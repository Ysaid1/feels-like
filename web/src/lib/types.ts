/** Shapes of the static files written by pipeline/build_cities.py. */

export interface GroupInfo {
  id: string;
  label: string;
}

export interface CitySummary {
  name: string;
  country: string;
  bbox: [number, number, number, number];
  stats: { places: number; cells: number; labelled: number; lodging: number };
  bytes: number;
}

export interface Pick {
  city: string;
  name: string;
  lon: number;
  lat: number;
}

export interface IndexData {
  release: string;
  order: string[];
  cities: Record<string, CitySummary>;
  /** Per city: [name, lon, lat] for every searchable neighborhood. */
  hoods: Record<string, [string, number, number][]>;
  groups: GroupInfo[];
  /** Average share of each group across all comparable hexagons, all cities. */
  baseline: number[];
  picks: Pick[];
}

export interface CityData {
  slug: string;
  name: string;
  country: string;
  release: string;
  groups: string[];
  /** H3 resolution-9 cell ids, one per comparable hexagon. */
  cells: string[];
  /** Per cell: group counts…, then busy, indie, transit, green (each 0–100). */
  features: number[];
  label: number[];
  labels: string[];
  notable: { offsets: number[]; places: number[] };
  places: { name: string[]; group: number[]; lon: number[]; lat: number[] };
  lodging: { name: string[]; lon: number[]; lat: number[]; website: string[] };
}

/** One hexagon's description, decoded from CityData. */
export interface Fingerprint {
  counts: number[];
  total: number;
  /** Shares of each group in [0, 1]; sums to 1. */
  shares: number[];
  /** Within-city percentiles in [0, 1]. */
  busy: number;
  indie: number;
  transit: number;
  /** Fraction of the area that is park, [0, 1]. */
  green: number;
}
