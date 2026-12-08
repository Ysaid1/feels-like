// Finding a street or a street address in one city, from the index the
// pipeline builds out of Overture's street segments and addresses
// (pipeline/build_streets.py). No geocoding service: the index is a static file.
import { distanceKm } from "./fingerprint";
import { normalize } from "./search";

export interface StreetIndex {
  country: string;
  /** Coordinates are stored as offsets from this corner, in 1/scale degrees. */
  origin: [number, number];
  scale: number;
  /** "350 5th Avenue" (US, CA, GB, FR) rather than "Oranienstraße 12". */
  numberFirst: boolean;
  /** "Carrer d'Aragó, 255" (ES, IT, PT). */
  numberComma: boolean;
  names: string[];
  /** The entries of street s are offsets[s] … offsets[s + 1] - 1. */
  offsets: number[];
  /** One entry per run of house numbers per hexagon: a point and the numbers there (0 = none). */
  x: number[];
  y: number[];
  lo: number[];
  hi: number[];
}

export interface StreetHit {
  kind: "address" | "street";
  /** "Oranienstraße 12", or the street's name. */
  title: string;
  street: string;
  /** The neighborhood it's in, when known. */
  area: string | null;
  lon: number;
  lat: number;
  /** For an address: the number was found (false: placed by the nearest numbers). */
  exact: boolean;
}

/** Abbreviations people type, and the words they stand for in street names. */
const ALIASES: Record<string, string[]> = {
  st: ["street", "saint", "strasse"],
  str: ["strasse"],
  ave: ["avenue", "avenida"],
  av: ["avenue", "avenida", "avinguda"],
  avda: ["avenida"],
  blvd: ["boulevard", "bulevar"],
  bd: ["boulevard"],
  bvd: ["boulevard"],
  rd: ["road"],
  dr: ["drive"],
  ln: ["lane"],
  ct: ["court"],
  pl: ["place", "plaza", "placa", "platz", "plads"],
  sq: ["square"],
  pkwy: ["parkway"],
  hwy: ["highway"],
  ter: ["terrace"],
  cir: ["circle"],
  r: ["rua", "rue"],
  c: ["calle", "carrer"],
  cl: ["calle"],
  pza: ["piazza", "plaza"],
  v: ["via"],
  vle: ["viale"],
  tv: ["travessa"],
  lg: ["largo"],
  n: ["north"],
  s: ["south", "sao", "san", "santa", "santo"],
  e: ["east"],
  w: ["west"],
  ne: ["northeast"],
  nw: ["northwest"],
  se: ["southeast"],
  sw: ["southwest"],
  mt: ["mount"],
};

/** Small words a name may or may not spell out ("Rua de São Bento" / "Rua São Bento"). */
const SMALL = new Set(["de", "del", "dels", "da", "do", "dos", "das", "di", "dei", "della", "la", "le", "les", "el", "the", "of", "d", "l", "a", "y", "i", "e", "van", "der", "von"]);

/** Words that only say what kind of street it is: on their own they find nothing in particular. */
const KINDS = new Set([
  "street", "st", "avenue", "ave", "av", "road", "rd", "boulevard", "blvd", "drive", "dr", "lane", "ln", "place", "pl",
  "court", "ct", "way", "square", "sq", "terrace", "rua", "r", "rue", "calle", "c", "carrer", "via", "viale", "piazza",
  "strasse", "str", "platz", "avenida", "avinguda", "travessa", "largo", "praca", "plaza", "placa", "vej", "gade",
  "straat", "laan", "weg", "allee",
]);

const wordsCache = new WeakMap<StreetIndex, string[][]>();

/** Each street name's words, normalized once per index. */
function nameWords(idx: StreetIndex): string[][] {
  let w = wordsCache.get(idx);
  if (!w) {
    w = idx.names.map((n) => normalize(n).split(" ").filter(Boolean));
    wordsCache.set(idx, w);
  }
  return w;
}

/** How well a typed word fits a word of a name: 2 exactly, 1 as its start, 0 not at all. */
function fit(q: string, t: string): number {
  if (t === q) return 2;
  // One letter starts too many words to mean anything but an abbreviation ("N", "S").
  if (q.length > 1 && t.startsWith(q)) return 1;
  for (const a of ALIASES[q] ?? []) {
    if (t === a) return 2;
    if (t.startsWith(a)) return 1;
  }
  return 0;
}

/** Streets whose names have every typed word (small words optional), best fit first. */
export function findStreets(idx: StreetIndex, words: string[], limit = 5): number[] {
  const need = words.filter(Boolean);
  if (!need.some((w) => !SMALL.has(w))) return [];
  const all = nameWords(idx);
  const scored: { s: number; score: number }[] = [];
  for (let s = 0; s < all.length; s++) {
    const tokens = all[s];
    let score = 0;
    let ok = true;
    for (const q of need) {
      let best = 0;
      for (const t of tokens) {
        best = Math.max(best, fit(q, t));
        if (best === 2) break;
      }
      if (best === 0) {
        if (SMALL.has(q)) continue;
        ok = false;
        break;
      }
      score += best;
    }
    if (!ok) continue;
    // Among equal fits: the name that starts with the first word typed, then the shorter one.
    if (tokens.length && fit(need[0], tokens[0])) score += 0.5;
    score -= 0.1 * tokens.length;
    scored.push({ s, score });
  }
  scored.sort((a, b) => b.score - a.score || idx.names[a.s].localeCompare(idx.names[b.s]));
  return scored.slice(0, limit).map((x) => x.s);
}

const point = (idx: StreetIndex, k: number): [number, number] => [
  idx.origin[0] + idx.x[k] / idx.scale,
  idx.origin[1] + idx.y[k] / idx.scale,
];

export function hasNumbers(idx: StreetIndex, s: number): boolean {
  for (let k = idx.offsets[s]; k < idx.offsets[s + 1]; k++) if (idx.lo[k] > 0) return true;
  return false;
}

/** Runs of the same number this far apart are different streets with one name. */
const APART_KM = 1.5;

/**
 * Where house number n is on street s. Usually one place: the narrowest run
 * of numbers that holds it. One name can belong to several streets, though
 * (New York has a 5th Avenue in Manhattan and in Brooklyn), so every distinct
 * place that has the number is returned, the most precise first. With no run
 * holding n, the run nearest to it (exact: false). Empty if the street has no
 * numbers at all.
 */
export function locate(idx: StreetIndex, s: number, n: number): { lon: number; lat: number; exact: boolean }[] {
  const holding: { k: number; span: number }[] = [];
  let near = -1;
  let nearGap = Infinity;
  for (let k = idx.offsets[s]; k < idx.offsets[s + 1]; k++) {
    const lo = idx.lo[k];
    const hi = idx.hi[k];
    if (lo <= 0) continue;
    if (lo <= n && n <= hi) holding.push({ k, span: hi - lo });
    else {
      const gap = n < lo ? lo - n : n - hi;
      if (gap < nearGap) [near, nearGap] = [k, gap];
    }
  }
  if (!holding.length) {
    if (near < 0) return [];
    const [lon, lat] = point(idx, near);
    return [{ lon, lat, exact: false }];
  }
  holding.sort((a, b) => a.span - b.span);
  const out: { lon: number; lat: number; exact: boolean }[] = [];
  for (const { k } of holding) {
    const [lon, lat] = point(idx, k);
    if (out.every((o) => distanceKm([o.lon, o.lat], [lon, lat]) > APART_KM)) out.push({ lon, lat, exact: true });
  }
  return out;
}

/**
 * Where a street runs, one spot per neighborhood it crosses (the main stretch
 * first): "Broadway" is in SoHo, Midtown, the Upper West Side…
 */
export function streetSpots(
  idx: StreetIndex,
  s: number,
  areaOf: (lon: number, lat: number) => string | null,
  max = 4,
): { area: string | null; lon: number; lat: number }[] {
  const groups = new Map<string, [number, number][]>();
  for (let k = idx.offsets[s]; k < idx.offsets[s + 1]; k++) {
    const p = point(idx, k);
    const area = areaOf(p[0], p[1]) ?? "";
    const g = groups.get(area);
    if (g) g.push(p);
    else groups.set(area, [p]);
  }
  const spots = [...groups.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([area, pts]) => {
      // The point nearest the middle of this stretch: on the street, not between its ends.
      const mx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
      const my = pts.reduce((a, p) => a + p[1], 0) / pts.length;
      const mid = pts.reduce((a, p) => (Math.hypot(p[0] - mx, p[1] - my) < Math.hypot(a[0] - mx, a[1] - my) ? p : a));
      return { area: area || null, lon: mid[0], lat: mid[1] };
    });
  // A stretch with a name beats one without.
  const named = spots.filter((x) => x.area);
  return (named.length ? named : spots).slice(0, max);
}

/** A street and number written the local way. */
export function formatAddress(idx: StreetIndex, street: string, n: number): string {
  if (idx.numberFirst) return `${n} ${street}`;
  if (idx.numberComma) return `${street}, ${n}`;
  return `${street} ${n}`;
}

const NUMBER = /^\d{1,5}[a-z]?$/;

/**
 * "west 45": the 45 belongs to the street's name ("West 45th Street") rather
 * than being a house number, when it fits a word of the name no other typed
 * word accounts for.
 */
function numberInName(idx: StreetIndex, s: number, t: string, words: string[]): boolean {
  return nameWords(idx)[s].some((tok) => fit(t, tok) > 0 && !words.some((w) => fit(w, tok) > 0));
}

/**
 * Addresses and streets for what someone typed, in one city: "Oranienstraße 12",
 * "350 5th ave", "rua castilho 169", or just "oxford street". A typed number is
 * tried as the house number (in any position); the words without it must name
 * something more than a kind of street. Exact addresses first, then the streets
 * themselves, by neighborhood. One address on two streets of the same name
 * comes nearest `focus` first.
 */
export function searchStreets(
  idx: StreetIndex,
  query: string,
  areaOf: (lon: number, lat: number) => string | null,
  limit = 6,
  /** Where people most likely mean, when one address is in two places (the city's busiest area). */
  focus: [number, number] | null = null,
): StreetHit[] {
  // "Rua Augusta, n.º 100", "Hauptstr. Nr. 5": the word for "number" isn't part of the name.
  const cleaned = query.replace(/(?:^|\s)(?:n\.?\s*[º°o]\.?|nr\.?|no\.|num\.?|número|numero)\s*(?=\d)/gi, " ");
  const tokens = normalize(cleaned).split(" ").filter(Boolean);
  if (!tokens.length) return [];
  const addresses: StreetHit[] = [];
  const streets: StreetHit[] = [];
  const seen = new Set<string>();
  const add = (list: StreetHit[], h: StreetHit) => {
    // The same name in the same area once; the same name a kilometer or more away is another place.
    const key = `${h.title}|${h.area}|${h.lon.toFixed(2)}|${h.lat.toFixed(2)}`;
    if (seen.has(key)) return;
    seen.add(key);
    list.push(h);
  };

  tokens.forEach((t, j) => {
    if (!NUMBER.test(t)) return;
    let words = tokens.filter((_, i) => i !== j);
    if (!words.some((w) => !KINDS.has(w) && !SMALL.has(w))) return;
    const n = parseInt(t, 10);
    let found = findStreets(idx, words, 3);
    // "Prinsengracht 263-267", "…12 10999": the other numbers are a range or a postcode.
    if (!found.length && words.some((w) => NUMBER.test(w))) {
      words = words.filter((w) => !NUMBER.test(w));
      if (words.some((w) => !KINDS.has(w) && !SMALL.has(w))) found = findStreets(idx, words, 3);
    }
    for (const s of found) {
      if (numberInName(idx, s, t, words)) continue;
      const street = idx.names[s];
      const places = locate(idx, s, n);
      if (focus) places.sort((a, b) => Number(b.exact) - Number(a.exact) || distanceKm(focus, [a.lon, a.lat]) - distanceKm(focus, [b.lon, b.lat]));
      for (const at of places) {
        add(addresses, { kind: "address", title: formatAddress(idx, street, n), street, area: areaOf(at.lon, at.lat), ...at });
      }
    }
  });

  const plain = tokens.filter((t) => !NUMBER.test(t));
  const tries = [tokens, ...(plain.length && plain.length < tokens.length ? [plain] : [])];
  for (const words of tries) {
    if (!words.some((w) => !KINDS.has(w) && !SMALL.has(w))) continue;
    for (const s of findStreets(idx, words, 3)) {
      for (const spot of streetSpots(idx, s, areaOf, 3)) {
        add(streets, { kind: "street", title: idx.names[s], street: idx.names[s], area: spot.area, lon: spot.lon, lat: spot.lat, exact: true });
      }
    }
  }
  // Found numbers first; a guess from the nearest numbers only when nothing has the number.
  const found = addresses.filter((a) => a.exact);
  return [...(found.length ? found : addresses), ...streets].slice(0, limit);
}
