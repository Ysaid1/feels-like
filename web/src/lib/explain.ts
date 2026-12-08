import type { Fingerprint } from "./types";

/** How each group reads in a sentence ("Known for …", "Fewer …"). */
export const PHRASES: Record<string, { lots: string; short: string }> = {
  coffee: { lots: "Café culture", short: "cafés" },
  restaurants: { lots: "Lots of restaurants", short: "restaurants" },
  quick_bites: { lots: "Bakeries & quick bites", short: "bakeries & quick bites" },
  bars: { lots: "A bar scene", short: "bars" },
  nightlife: { lots: "Clubs & live music", short: "clubs & venues" },
  fashion: { lots: "Fashion boutiques", short: "boutiques" },
  indie_shops: { lots: "Bookshops, vintage & gifts", short: "bookshops & vintage" },
  everyday_shops: { lots: "Everyday shopping", short: "big stores" },
  groceries: { lots: "Groceries & markets", short: "grocery stores" },
  culture: { lots: "Galleries, museums & theaters", short: "galleries & venues" },
  sights: { lots: "Historic sights", short: "historic sights" },
  fitness: { lots: "Gyms & studios", short: "gyms & studios" },
  services: { lots: "Salons, laundries & everyday services", short: "everyday services" },
  outdoors: { lots: "Parks & playgrounds", short: "parks" },
  family: { lots: "Schools & libraries", short: "schools" },
  hotels: { lots: "Lots of hotels", short: "hotels" },
};

/** What one place of each group is called, for "Café Bleu · café". */
export const KIND: Record<string, string> = {
  coffee: "café",
  restaurants: "restaurant",
  quick_bites: "bakery & quick bites",
  bars: "bar",
  nightlife: "club & live music",
  fashion: "boutique",
  indie_shops: "shop",
  everyday_shops: "store",
  groceries: "market",
  culture: "culture",
  sights: "sight",
  fitness: "gym & studio",
  services: "service",
  outdoors: "park",
  family: "school & library",
  hotels: "hotel",
};

/** A group stands out when its share is this many times the all-cities average. */
const STANDOUT = 1.25;
const MIN_COUNT = 5;

export function lift(fp: Fingerprint, g: number, baseline: number[]): number {
  return baseline[g] > 0 ? fp.shares[g] / baseline[g] : 0;
}

function traitTags(fp: Fingerprint): string[] {
  const tags: string[] = [];
  if (fp.busy >= 0.8) tags.push("Busy, lively streets");
  else if (fp.busy <= 0.3) tags.push("Calm and residential");
  if (fp.indie >= 0.75) tags.push("Mostly independent businesses");
  if (fp.green >= 0.2) tags.push("Lots of park space");
  if (fp.transit >= 0.85) tags.push("Great transit");
  return tags;
}

/** The groups an area is known for (indices into groupIds), most distinctive first. */
export function standouts(fp: Fingerprint, groupIds: string[], baseline: number[], max = 3): number[] {
  return groupIds
    .map((id, g) => ({ id, g, l: lift(fp, g, baseline), n: fp.counts[g] }))
    .filter((x) => x.l >= STANDOUT && x.n >= MIN_COUNT && PHRASES[x.id])
    .sort((a, b) => b.l - a.l)
    .slice(0, max)
    .map((x) => x.g);
}

/** What makes an area itself: its standout groups, then its character. */
export function describe(fp: Fingerprint, groupIds: string[], baseline: number[], max = 4): string[] {
  const known = standouts(fp, groupIds, baseline).map((g) => PHRASES[groupIds[g]].lots);
  return [...known, ...traitTags(fp)].slice(0, max);
}

/** Differences a visitor notices less get mentioned less (schools vs. bars). */
const DIFF_SALIENCE: Record<string, number> = { family: 0.5, services: 0.6, fitness: 0.7, everyday_shops: 0.8 };

export interface Explanation {
  /** Things both areas have going for them. */
  shared: string[];
  /** The most noticeable ways the match differs from the original. */
  different: string[];
  /** Side-by-side counts for the groups that matter most here. */
  counts: { id: string; label: string; source: number; match: number }[];
}

export function explain(
  source: Fingerprint,
  match: Fingerprint,
  groupIds: string[],
  groupLabels: string[],
  baseline: number[],
): Explanation {
  const groups = groupIds.map((id, g) => ({
    id,
    g,
    ls: lift(source, g, baseline),
    lm: lift(match, g, baseline),
    ns: source.counts[g],
    nm: match.counts[g],
  }));

  const sharedGroups = groups
    .filter((x) => Math.min(x.ls, x.lm) >= STANDOUT && Math.min(x.ns, x.nm) >= MIN_COUNT && PHRASES[x.id])
    .sort((a, b) => Math.min(b.ls, b.lm) - Math.min(a.ls, a.lm))
    .map((x) => PHRASES[x.id].lots);

  const srcTags = new Set(traitTags(source));
  const sharedTraits = traitTags(match).filter((t) => srcTags.has(t));
  const shared = [...sharedGroups.slice(0, 3), ...sharedTraits].slice(0, 4);

  const diffs: { text: string; size: number }[] = [];
  for (const x of groups) {
    if (Math.max(x.ns, x.nm) < 8 || !PHRASES[x.id] || x.ls === 0 || x.lm === 0) continue;
    const ratio = x.lm / x.ls;
    const salience = DIFF_SALIENCE[x.id] ?? 1;
    if (ratio >= 1.8) diffs.push({ text: `More ${PHRASES[x.id].short}`, size: Math.log(ratio) * salience });
    else if (ratio <= 1 / 1.8) diffs.push({ text: `Fewer ${PHRASES[x.id].short}`, size: -Math.log(ratio) * salience });
  }
  const busyDelta = match.busy - source.busy;
  if (Math.abs(busyDelta) >= 0.3) diffs.push({ text: busyDelta > 0 ? "Busier" : "Quieter", size: Math.abs(busyDelta) * 3 });
  const greenDelta = match.green - source.green;
  if (Math.abs(greenDelta) >= 0.15) diffs.push({ text: greenDelta > 0 ? "Greener" : "Less green", size: Math.abs(greenDelta) * 4 });
  const different = diffs.sort((a, b) => b.size - a.size).slice(0, 2).map((d) => d.text);

  // The three groups that best characterize the pair, with real numbers.
  const counts = groups
    .filter((x) => x.ns + x.nm > 0)
    .sort((a, b) => (b.ls + b.lm) * Math.sqrt(b.ns + b.nm) - (a.ls + a.lm) * Math.sqrt(a.ns + a.nm))
    .slice(0, 3)
    .map((x) => ({ id: x.id, label: groupLabels[x.g], source: x.ns, match: x.nm }));

  return { shared, different, counts };
}
