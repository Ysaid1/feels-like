// What a typed or pasted line refers to, in our cities: a neighborhood, a
// street address, a street, a place to stay, a named place, or a point given
// as coordinates or a map link. Everything comes from our own static data
// (Overture's divisions, addresses, streets and places), so there's no
// geocoding service to call, rate-limit or wait for.
import { KIND } from "./explain";
import { areaLabel, busiestPoint, nearestCell } from "./fingerprint";
import { cityAt, kmFromCity, nearestCity, parseCoords, roughKm } from "./places";
import { normalize, search, type SearchEntry } from "./search";
import { searchStreets, type StreetIndex } from "./streets";
import type { CityData, IndexData } from "./types";

export type OptionKind = "hood" | "address" | "street" | "stay" | "place" | "point";

/** The word shown with each kind of suggestion. */
export const KIND_LABEL: Record<OptionKind, string> = {
  hood: "Neighborhood",
  address: "Address",
  street: "Street",
  stay: "Place to stay",
  place: "Place",
  point: "Map point",
};

export interface LookupOption {
  key: string;
  kind: OptionKind;
  /** "Oranienstraße 12", "Hotel Avenida Palace", "Kreuzberg". */
  title: string;
  /** What kind of thing it is, for the badge: "Address", "Café"… */
  badge: string;
  /** Where it is: "Kreuzberg, Berlin". */
  detail: string;
  city: string;
  lon: number;
  lat: number;
  /** The neighborhood it's in, when known (a neighborhood's own entry: null). */
  area: string | null;
  /** What to call the spot once chosen; null for the hexagon's own neighborhood name. */
  name: string | null;
  /** An address whose number wasn't found, placed by the nearest numbers. */
  approx: boolean;
}

export interface Lookup {
  options: LookupOption[];
  /** The data for this city is still loading; more suggestions will follow. */
  loading: string | null;
  /** Something to say: why nothing was found, or what to try. */
  note: string | null;
}

export interface LookupData {
  index: IndexData;
  entries: SearchEntry[];
  /** Loaded data: undefined while not (yet) loaded, null if loading failed. */
  city: (slug: string) => CityData | null | undefined;
  streets: (slug: string) => StreetIndex | null | undefined;
}

// ------------------------------------------------------------------ cities

/** Other names people use for our cities, normalized. */
const CITY_ALIASES: Record<string, string[]> = {
  "new-york": ["nyc", "new york city", "ny"],
  "los-angeles": ["la"],
  "san-francisco": ["sf", "san fran"],
  "washington-dc": ["washington", "dc", "washington dc", "washington d c"],
  "mexico-city": ["cdmx", "ciudad de mexico", "mexico df", "df"],
  miami: ["miami beach"],
  lisbon: ["lisboa"],
  rome: ["roma"],
  copenhagen: ["kobenhavn", "kbh"],
  tokyo: ["tokio", "東京", "東京都"],
};

/** Short names that count only as a whole part ("…, LA"), never inside a street name. */
const SHORT = 2;

interface CityKey {
  slug: string;
  words: string[];
}

const keyCache = new WeakMap<IndexData, CityKey[]>();

function cityKeys(index: IndexData): CityKey[] {
  let keys = keyCache.get(index);
  if (!keys) {
    keys = [];
    for (const slug of index.order) {
      const names = [index.cities[slug].name, ...(CITY_ALIASES[slug] ?? [])];
      for (const n of new Set(names.map(normalize))) keys.push({ slug, words: n.split(" ") });
    }
    // Longest first: "washington dc" before "washington", "new york city" before "new york".
    keys.sort((a, b) => b.words.join(" ").length - a.words.join(" ").length);
    keyCache.set(index, keys);
  }
  return keys;
}

const isShort = (k: CityKey) => k.words.length === 1 && k.words[0].length <= SHORT;
/** Postcodes, state and district codes: "10999", "nw1", "ny", "gv", "k". */
const isCode = (w: string) => /\d/.test(w) || w.length <= 3;

/** The city a part of an address names ("10999 Berlin", "New York", "NY 10118"), if any. */
function cityOfPart(part: string, index: IndexData): string | null {
  const words = normalize(part).split(" ").filter(Boolean);
  if (!words.length) return null;
  for (const k of cityKeys(index)) {
    const n = k.words.length;
    for (let at = 0; at + n <= words.length; at++) {
      if (!k.words.every((w, j) => words[at + j] === w)) continue;
      const rest = [...words.slice(0, at), ...words.slice(at + n)];
      if (rest.every(isCode) && (!isShort(k) || rest.length <= 1)) return k.slug;
    }
  }
  return null;
}

/** "Carrer de Mallorca, 401" and "Prinsengracht, 263-267": a number on its own belongs to the part before it. */
const NUMBER_PART = /^(?:n\.?\s*[º°o]\s*)?\d{1,5}\s*[a-z]?(?:\s*[-–/]\s*\d{1,5}\s*[a-z]?)?$/i;

/**
 * Which of our cities a line names, if any, and the parts of the line to look
 * up there. Copied addresses name the city after the street ("350 5th Ave,
 * New York, NY 10118"; "Rua Augusta 100, 1100-053 Lisboa"); a typed one may
 * just end with it ("oranienstraße 12 berlin").
 */
export function findCity(text: string, index: IndexData): { slug: string | null; parts: string[] } {
  const parts: string[] = [];
  for (const raw of text.split(/[,;\n]+/)) {
    const p = raw.trim();
    if (!p) continue;
    if (parts.length && NUMBER_PART.test(p)) parts[parts.length - 1] += ` ${p}`;
    else parts.push(p);
  }
  if (!parts.length) return { slug: null, parts: [] };
  // A later part that is (mostly) the city: what comes before it is the address.
  for (let k = 1; k < parts.length; k++) {
    const slug = cityOfPart(parts[k], index);
    if (slug) return { slug, parts: parts.slice(0, k) };
  }
  // Or the city typed at the end of the only part.
  const words = normalize(parts[0]).split(" ").filter(Boolean);
  for (const key of cityKeys(index)) {
    if (isShort(key)) continue;
    const n = key.words.length;
    if (words.length > n && key.words.every((w, j) => words[words.length - n + j] === w)) {
      return { slug: key.slug, parts: [words.slice(0, words.length - n).join(" "), ...parts.slice(1)] };
    }
  }
  return { slug: null, parts };
}

// ------------------------------------------------------------------ named places

interface Named {
  kind: "stay" | "place";
  name: string;
  words: string[];
  lon: number;
  lat: number;
  /** "café", "bar"… for places. */
  what: string;
}

const namedCache = new WeakMap<CityData, Named[]>();

/** Every place to stay and named place in a city, with normalized words, made once. */
function namedPlaces(city: CityData): Named[] {
  let out = namedCache.get(city);
  if (!out) {
    out = [];
    const seen = new Set<string>();
    const add = (n: Named) => {
      const key = `${n.words.join(" ")}|${n.lon.toFixed(3)}|${n.lat.toFixed(3)}`;
      if (seen.has(key) || !n.words.length) return;
      seen.add(key);
      out!.push(n);
    };
    const L = city.lodging;
    for (let k = 0; k < L.name.length; k++) {
      add({ kind: "stay", name: L.name[k], words: normalize(L.name[k]).split(" ").filter(Boolean), lon: L.lon[k], lat: L.lat[k], what: "Place to stay" });
    }
    const P = city.places;
    for (let k = 0; k < P.name.length; k++) {
      const what = KIND[city.groups[P.group[k]]] ?? "place";
      add({
        kind: city.groups[P.group[k]] === "hotels" ? "stay" : "place",
        name: P.name[k],
        words: normalize(P.name[k]).split(" ").filter(Boolean),
        lon: P.lon[k],
        lat: P.lat[k],
        what: what[0].toUpperCase() + what.slice(1),
      });
    }
    namedCache.set(city, out);
  }
  return out;
}

/** Places to stay and named places whose names hold every typed word (as word starts). */
export function findNamed(city: CityData, query: string, limit = 4): Named[] {
  const q = normalize(query).split(" ").filter(Boolean);
  if (!q.length || q.join("").length < 3) return [];
  const scored: { n: Named; s: number }[] = [];
  for (const n of namedPlaces(city)) {
    let s = 0;
    let ok = true;
    for (const w of q) {
      const at = n.words.findIndex((x) => x.startsWith(w));
      if (at < 0) {
        ok = false;
        break;
      }
      s += (n.words[at] === w ? 0 : 1) + (at === 0 ? 0 : 0.5);
    }
    if (!ok) continue;
    if (n.words.join(" ") === q.join(" ")) s -= 3;
    if (n.kind === "stay") s -= 0.25; // a listing is more often a place to stay
    s += 0.1 * n.words.length;
    scored.push({ n, s });
  }
  scored.sort((a, b) => a.s - b.s || a.n.name.localeCompare(b.n.name));
  return scored.slice(0, limit).map((x) => x.n);
}

// ------------------------------------------------------------------ lookups

const HOUSE_NUMBER = /(?:^|\s)\d{1,5}[a-z]?(?:\s|$)/i;
const LINK = /^[a-z][a-z0-9+.-]*:|^www\./i;
const AREA_KM = 0.5;

function areaOfIn(city: CityData | null | undefined) {
  return (lon: number, lat: number) => {
    if (!city) return null;
    const i = nearestCell(city, lon, lat, AREA_KM);
    return i === null ? null : areaLabel(city, i);
  };
}

const where = (area: string | null, cityName: string) => (area ? `${area}, ${cityName}` : cityName);
const coordsTitle = (lon: number, lat: number) => `${lat.toFixed(5)}, ${lon.toFixed(5)}`;

/** A point from pasted coordinates or a map link, if it lands in one of our cities. */
function pointOptions(text: string, data: LookupData, only: string | null): { options: LookupOption[]; note: string | null } | null {
  const pts = parseCoords(text);
  if (!pts.length) {
    if (LINK.test(text.trim())) {
      return { options: [], note: "That link doesn't say where the place is. Paste its address, or the coordinates from a map pin." };
    }
    return null;
  }
  const { index } = data;
  for (const [lon, lat] of pts) {
    const slug = cityAt(index, lon, lat);
    if (!slug || (only && slug !== only)) continue;
    const name = index.cities[slug].name;
    const area = areaOfIn(data.city(slug))(lon, lat);
    return {
      options: [{ key: `pt|${lon}|${lat}`, kind: "point", title: coordsTitle(lon, lat), badge: KIND_LABEL.point, detail: where(area, name), city: slug, lon, lat, area, name: null, approx: false }],
      note: null,
    };
  }
  const [lon, lat] = pts[0];
  if (only) {
    const other = cityAt(index, lon, lat);
    if (other) return { options: [], note: `That point is in ${index.cities[other].name}, not ${index.cities[only].name}.` };
    return { options: [], note: `That point is about ${roughKm(kmFromCity(index, only, lon, lat))} outside ${index.cities[only].name}.` };
  }
  const near = nearestCity(index, lon, lat);
  return { options: [], note: `That point is about ${roughKm(near.km)} from ${index.cities[near.slug].name}. Feels Like covers 20 cities so far.` };
}

/** Addresses, streets and named places in one city, for the parts of a line. */
function inCity(parts: string[], slug: string, data: LookupData) {
  const city = data.city(slug);
  const streets = data.streets(slug);
  const name = data.index.cities[slug].name;
  const areaOf = areaOfIn(city);
  const addresses: LookupOption[] = [];
  const streetOpts: LookupOption[] = [];
  const named: LookupOption[] = [];
  if (streets) {
    // The first part with a street in it: "Hotel X, Rua Y 12, Lisboa" is at Rua Y 12.
    for (const part of parts) {
      const hits = searchStreets(streets, part, areaOf, 6, city ? busiestPoint(city) : null);
      if (!hits.length) continue;
      for (const h of hits) {
        const opt: LookupOption = {
          key: `${h.kind}|${slug}|${h.title}|${h.lon}|${h.lat}`,
          kind: h.kind,
          title: h.title,
          badge: h.kind === "address" && !h.exact ? "Address, near" : KIND_LABEL[h.kind],
          detail: where(h.area, name),
          area: h.area,
          city: slug,
          lon: h.lon,
          lat: h.lat,
          name: h.title,
          approx: h.kind === "address" && !h.exact,
        };
        (h.kind === "address" ? addresses : streetOpts).push(opt);
      }
      break;
    }
  }
  if (city && parts.length) {
    for (const n of findNamed(city, parts[0])) {
      const area = areaOf(n.lon, n.lat);
      named.push({
        key: `${n.kind}|${slug}|${n.name}|${n.lon}|${n.lat}`,
        kind: n.kind,
        title: n.name,
        badge: n.what,
        detail: where(area, name),
        area,
        city: slug,
        lon: n.lon,
        lat: n.lat,
        name: n.name,
        approx: false,
      });
    }
  }
  return { addresses, streets: streetOpts, named, loading: city === undefined || streets === undefined ? slug : null };
}

function hoodOption(e: SearchEntry): LookupOption {
  return { key: `hood|${e.city}|${e.name}`, kind: "hood", title: e.name, badge: KIND_LABEL.hood, detail: e.cityName, city: e.city, lon: e.lon, lat: e.lat, area: null, name: e.name, approx: false };
}

/**
 * One list from the kinds of suggestion: anything named exactly what was
 * typed first, then by kind in the given order (each kind keeps its own
 * order), at most `per` of a kind unless it's the only kind found.
 */
function merge(groups: LookupOption[][], typed: string[], limit: number, per = 4): LookupOption[] {
  const exact = new Set(typed.map(normalize).filter(Boolean));
  const first = groups.flat().filter((o) => exact.has(normalize(o.title)));
  const nonEmpty = groups.filter((list) => list.length).length;
  const rest = groups.flatMap((list) => list.filter((o) => !first.includes(o)).slice(0, nonEmpty > 1 ? per : limit));
  return [...first, ...rest].slice(0, limit);
}

/**
 * Suggestions for "a neighborhood you love", anywhere in our cities: its name,
 * an address or street (in the city the line names, else `here`, the city on
 * the map), a place, or coordinates.
 */
export function lookupAnywhere(query: string, data: LookupData, here: string | null, limit = 8): Lookup {
  const text = query.trim();
  if (!text) return { options: [], loading: null, note: null };
  const pt = pointOptions(text, data, null);
  if (pt) return { options: pt.options, loading: null, note: pt.note };

  const hoods = search(data.entries, text, limit).map(hoodOption);
  const { slug, parts } = findCity(text, data.index);
  const city = slug ?? here;
  const looked = slug ? parts : [text];
  const found = city ? inCity(looked, city, data) : { addresses: [], streets: [], named: [], loading: null };
  const options = merge(
    [
      found.addresses,
      hoods,
      found.named,
      found.streets,
    ],
    [text, ...looked],
    limit,
  );

  let note: string | null = null;
  if (!options.length && !found.loading) {
    note = city
      ? `No neighborhood called “${text}”, and no street or place by that name in ${data.index.cities[city].name}. Try an address with its city, or click the map.`
      : HOUSE_NUMBER.test(text) || /\s/.test(text)
        ? `Nothing called “${text}” in our 20 cities. For a street or address, add the city: “Oranienstraße 12, Berlin”.`
        : `No neighborhood called “${text}” in our 20 cities. Try a nearby area, an address with its city, or click the map.`;
  }
  return { options, loading: found.loading, note };
}

/** Suggestions for a place to check in the destination city: an address, a place to stay, a neighborhood, a point. */
export function lookupIn(query: string, data: LookupData, slug: string, limit = 8): Lookup {
  const text = query.trim();
  if (!text) return { options: [], loading: null, note: null };
  const pt = pointOptions(text, data, slug);
  if (pt) return { options: pt.options, loading: null, note: pt.note };

  const { slug: named, parts } = findCity(text, data.index);
  const looked = named === slug ? parts : [text];
  const found = inCity(looked, slug, data);
  const hoods = search(
    data.entries.filter((e) => e.city === slug),
    looked[0] ?? text,
    3,
  ).map(hoodOption);
  const options = merge(
    [
      found.addresses,
      found.named,
      hoods,
      found.streets,
    ],
    [text, ...looked],
    limit,
  );

  let note: string | null = null;
  const cityName = data.index.cities[slug].name;
  if (!options.length && !found.loading) {
    note =
      named && named !== slug
        ? `That's in ${data.index.cities[named].name}. Only places in ${cityName} can be checked here.`
        : `Nothing called “${text}” in ${cityName}. Try the street and number, or paste the coordinates from a map pin.`;
  }
  return { options, loading: found.loading, note };
}

/** The best guess for one pasted line, or why there isn't one. */
export function resolveLine(line: string, data: LookupData, slug: string): LookupOption | string {
  const r = lookupIn(line, data, slug, 1);
  if (r.options.length) return r.options[0];
  if (r.loading) return `“${line}”: still loading ${data.index.cities[slug].name}'s streets.`;
  return r.note ?? `Nothing found for “${line}”.`;
}
