import type { StreetIndex } from "./streets";
import type { CityData, IndexData } from "./types";

/** Where the static data lives, relative to the page (works under any sub-path). */
export function assetUrl(path: string): string {
  const base = document.baseURI.replace(/[?#].*$/, "").replace(/[^/]*$/, "");
  return base + path;
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(assetUrl(path));
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

const cache = new Map<string, Promise<unknown>>();

/** Fetch once; a failed fetch is forgotten so that a retry can succeed. */
function once<T>(path: string): Promise<T> {
  let p = cache.get(path) as Promise<T> | undefined;
  if (!p) {
    p = getJson<T>(path);
    cache.set(path, p);
    p.catch(() => cache.delete(path));
  }
  return p;
}

export const loadIndex = () => once<IndexData>("data/index.json");
export const loadCity = (slug: string) => once<CityData>(`data/cities/${slug}.json`);
export const loadWorld = () => once<GeoJSON.FeatureCollection>("data/world.json");
export const loadStreets = (slug: string) => once<StreetIndex>(`data/streets/${slug}.json`);
