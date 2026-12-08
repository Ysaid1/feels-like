import type { IndexData } from "./types";

/** One thing a person can search for: a named neighborhood in one of our cities. */
export interface SearchEntry {
  name: string;
  city: string;
  cityName: string;
  lon: number;
  lat: number;
  /** One of the hand-picked, well-known neighborhoods. */
  pick: boolean;
  /** Normalized words of the name, then of the city. */
  nameWords: string[];
  cityWords: string[];
}

// Letters that Unicode decomposition leaves alone but people type plainly.
const PLAIN: Record<string, string> = { ß: "ss", æ: "ae", ø: "o", œ: "oe", ł: "l", đ: "d", ı: "i" };

/** Lowercase, strip accents and punctuation: "Gràcia" → "gracia", "Saint-Germain" → "saint germain", "Straße" → "strasse". */
export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[ßæøœłđı]/g, (c) => PLAIN[c])
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[’'`]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function words(s: string): string[] {
  const n = normalize(s);
  return n ? n.split(" ") : [];
}

export function buildEntries(index: IndexData): SearchEntry[] {
  const out: SearchEntry[] = [];
  const seen = new Set<string>();
  const add = (name: string, city: string, lon: number, lat: number, pick: boolean) => {
    const key = `${city}|${normalize(name)}`;
    if (seen.has(key)) return;
    seen.add(key);
    const cityName = index.cities[city]?.name ?? city;
    out.push({ name, city, cityName, lon, lat, pick, nameWords: words(name), cityWords: words(cityName) });
  };
  for (const p of index.picks) add(p.name, p.city, p.lon, p.lat, true);
  for (const city of index.order) {
    for (const [name, lon, lat] of index.hoods[city] ?? []) add(name, city, lon, lat, false);
  }
  return out;
}

/**
 * Rank entries for a query. Every query word must start a word of the
 * neighborhood's name or its city's name ("kreuz", "soho london",
 * "gracia"). Matches on the name beat matches on the city; well-known
 * picks and shorter names come first among equals.
 */
export function search(entries: SearchEntry[], query: string, limit = 8): SearchEntry[] {
  const q = words(query);
  if (q.length === 0) return [];
  const scored: { e: SearchEntry; s: number }[] = [];
  for (const e of entries) {
    let s = 0;
    let ok = true;
    let onName = 0;
    for (const w of q) {
      const ni = e.nameWords.findIndex((x) => x.startsWith(w));
      if (ni >= 0) {
        onName++;
        s += ni === 0 ? 0 : 1; // matching the first word of the name is best
        if (e.nameWords[ni] === w) s -= 0.5; // whole-word match
        continue;
      }
      if (e.cityWords.some((x) => x.startsWith(w))) {
        s += 3;
        continue;
      }
      ok = false;
      break;
    }
    if (!ok || onName === 0) {
      // A bare city name ("lisbon") lists that city's well-known picks.
      if (ok && e.pick) scored.push({ e, s: 10 });
      continue;
    }
    if (e.nameWords.length === q.length && onName === q.length && e.nameWords.join(" ") === q.join(" ")) s -= 2;
    if (e.pick) s -= 1.5;
    s += e.nameWords.length * 0.1;
    scored.push({ e, s });
  }
  scored.sort((a, b) => a.s - b.s || a.e.name.length - b.e.name.length || a.e.name.localeCompare(b.e.name));
  return scored.slice(0, limit).map((x) => x.e);
}
