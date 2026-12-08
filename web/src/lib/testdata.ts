// Test helpers: read the real generated data from public/data (Node only).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { StreetIndex } from "./streets";
import type { CityData, IndexData } from "./types";

const dataDir = fileURLToPath(new URL("../../public/data/", import.meta.url));
const cache = new Map<string, CityData>();

export function loadIndex(): IndexData {
  return JSON.parse(readFileSync(dataDir + "index.json", "utf8"));
}

export function loadCity(slug: string): CityData {
  let c = cache.get(slug);
  if (!c) {
    c = JSON.parse(readFileSync(`${dataDir}cities/${slug}.json`, "utf8")) as CityData;
    cache.set(slug, c);
  }
  return c;
}

const streetCache = new Map<string, StreetIndex>();

export function loadStreets(slug: string): StreetIndex {
  let s = streetCache.get(slug);
  if (!s) {
    s = JSON.parse(readFileSync(`${dataDir}streets/${slug}.json`, "utf8")) as StreetIndex;
    streetCache.set(slug, s);
  }
  return s;
}
