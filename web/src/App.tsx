import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { InsetView } from "./components/InsetMap";
import { MapView, type Camera, type CameraMove, type MapMarker, type PlaceKey } from "./components/MapView";
import { MatchCard } from "./components/MatchCard";
import { SearchBox } from "./components/SearchBox";
import { loadCity, loadIndex, loadStreets } from "./lib/data";
import { mapPlaces, walkStays } from "./lib/around";
import { assess, LETTERS, MAX_CHECKS, standing, whereabouts, type Check } from "./lib/checks";
import { KEY_COLORS } from "./lib/colors";
import { describe, explain, KIND, PHRASES, standouts } from "./lib/explain";
import {
  areaLabel,
  cellCenter,
  cellIndex,
  distanceKm,
  fingerprints,
  nearestCell,
  notablePlaces,
} from "./lib/fingerprint";
import { boundsAround, inBBox } from "./lib/geo";
import { mapsSearch, safeWebsite } from "./lib/links";
import { AVOID_KM, FOCUS, FOCUS_IDS, rank, weightsFor, type FocusId } from "./lib/match";
import { lookupAnywhere, lookupIn, resolveLine, type Lookup, type LookupData, type LookupOption } from "./lib/lookup";
import { cityAt, nearestCity, roughKm } from "./lib/places";
import { buildEntries } from "./lib/search";
import type { StreetIndex } from "./lib/streets";
import type { CityData, IndexData } from "./lib/types";
import { EMPTY, parseHash, toHash, type ViewState } from "./lib/url";
import { zones } from "./lib/zones";

/** The well-known neighborhoods offered as one-click starting points. */
const FEATURED = ["Williamsburg", "Shoreditch", "Le Marais", "Kreuzberg", "Shimokitazawa", "Mission District", "Roma Norte", "Gràcia"];

let cameraSeq = 0;
const cam = (c: CameraMove): Camera => ({ ...c, key: String(++cameraSeq) });

const NO_LOOKUP: Lookup = { options: [], loading: null, note: null };
/** Five decimals: about a meter, and what the URL keeps. */
const round5 = (x: number) => Math.round(x * 1e5) / 1e5;
const checkId = (c: Check) => `chk-${Math.round(c.lat * 1e5)}-${Math.round(c.lon * 1e5)}`;
const canLocate = typeof navigator !== "undefined" && "geolocation" in navigator;

export default function App() {
  const [index, setIndex] = useState<IndexData | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [view, setView] = useState<ViewState>(EMPTY);
  const [cities, setCities] = useState<Record<string, CityData>>({});
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const [viewCity, setViewCity] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [selected, setSelected] = useState("m0");
  const [inspect, setInspect] = useState<number | null>(null);
  const [camera, setCamera] = useState<Camera | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  /** Bumped to ask for the matches to be framed again, even if they are unchanged. */
  const [frameReq, setFrameReq] = useState(0);
  /** A place pointed at in a card, lit up on the map. */
  const [hoverPlace, setHoverPlace] = useState<string | null>(null);
  /** Each city's street and address index, once loaded (null: failed). */
  const [streets, setStreets] = useState<Record<string, StreetIndex | null>>({});
  const [locating, setLocating] = useState(false);
  const resultsRef = useRef<HTMLElement>(null);
  /** Opened from a shared link: show the matches first on small screens. */
  const fromLink = useRef(false);

  // ------------------------------------------------------------ data
  const ensureCity = useCallback((slug: string) => {
    return loadCity(slug).then(
      (data) => {
        setCities((m) => (m[slug] ? m : { ...m, [slug]: data }));
        setFailed((f) => ({ ...f, [slug]: false }));
        return data;
      },
      (err) => {
        setFailed((f) => ({ ...f, [slug]: true }));
        throw err;
      },
    );
  }, []);

  const ensureStreets = useCallback((slug: string) => {
    loadStreets(slug).then(
      (data) => setStreets((m) => (m[slug] ? m : { ...m, [slug]: data })),
      () => setStreets((m) => ({ ...m, [slug]: null })),
    );
  }, []);

  /** What a search needs to finish its suggestions: the city's places and its streets. */
  const needCity = useCallback(
    (slug: string) => {
      ensureCity(slug).catch(() => {});
      ensureStreets(slug);
    },
    [ensureCity, ensureStreets],
  );

  const start = useCallback(() => {
    setFatal(null);
    loadIndex()
      .then((idx) => {
        setIndex(idx);
        const v = parseHash(location.hash, new Set(idx.order));
        setView(v);
        fromLink.current = Boolean(v.from && v.to);
        if (v.from && v.to) setCamera(cam({ kind: "bounds", bounds: idx.cities[v.to].bbox, maxZoom: 12.5 }));
        else if (v.from) setCamera(cam({ kind: "bounds", bounds: idx.cities[v.from.city].bbox, maxZoom: 12.5 }));
      })
      .catch(() => setFatal("Couldn't load the city data."));
  }, []);
  useEffect(start, [start]);

  // Follow links pasted into the same tab.
  useEffect(() => {
    if (!index) return;
    const onHash = () => {
      const v = parseHash(location.hash, new Set(index.order));
      setView((cur) => (toHash(cur) === toHash(v) ? cur : v));
      if (v.to) setCamera(cam({ kind: "bounds", bounds: index.cities[v.to].bbox, maxZoom: 12.5 }));
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [index]);

  // Keep the URL in step, so any view can be shared.
  useEffect(() => {
    if (!index) return;
    const h = toHash(view);
    if (h !== location.hash && !(h === "" && location.hash === "")) {
      history.replaceState(null, "", h || location.pathname + location.search);
    }
  }, [index, view]);

  const fromCity = view.from?.city ?? null;
  useEffect(() => {
    if (fromCity) ensureCity(fromCity).catch(() => {});
  }, [fromCity, ensureCity]);
  useEffect(() => {
    if (view.to) ensureCity(view.to).catch(() => {});
  }, [view.to, ensureCity]);
  useEffect(() => {
    if (viewCity) ensureCity(viewCity).catch(() => {});
  }, [viewCity, ensureCity]);

  useEffect(() => {
    if (!notice) return;
    // Long enough to read.
    const t = setTimeout(() => setNotice(null), Math.max(4500, notice.length * 70));
    return () => clearTimeout(t);
  }, [notice]);

  // ------------------------------------------------------------ derived
  const entries = useMemo(() => (index ? buildEntries(index) : []), [index]);
  const groupIds = useMemo(() => index?.groups.map((g) => g.id) ?? [], [index]);
  const lookupData: LookupData | null = useMemo(
    () =>
      index && {
        index,
        entries,
        city: (slug: string) => cities[slug] ?? (failed[slug] ? null : undefined),
        streets: (slug: string) => streets[slug],
      },
    [index, entries, cities, failed, streets],
  );
  const groupLabels = useMemo(() => index?.groups.map((g) => g.label) ?? [], [index]);

  const srcCity = fromCity ? cities[fromCity] ?? null : null;
  const srcIdx = srcCity && view.from ? cellIndex(srcCity).get(view.from.cell) ?? null : null;
  const srcFp = srcCity && srcIdx !== null ? fingerprints(srcCity)[srcIdx] : null;
  const srcCenter = srcCity && srcIdx !== null ? cellCenter(srcCity, srcIdx) : null;
  const srcName = view.from?.name ?? (srcCity && srcIdx !== null ? areaLabel(srcCity, srcIdx) : null) ?? "Your spot";

  // A link to an area that no longer exists (e.g. after a data update).
  useEffect(() => {
    if (srcCity && view.from && srcIdx === null) {
      setNotice("That link's neighborhood isn't in the current data. Pick another one.");
      setView((v) => ({ ...v, from: null }));
    }
  }, [srcCity, srcIdx, view.from]);

  const destCity = view.to ? cities[view.to] ?? null : null;
  const weights = useMemo(() => weightsFor(groupIds, view.focus), [groupIds, view.focus]);
  const result = useMemo(() => {
    if (!srcFp || !destCity) return null;
    const sameCity = destCity.slug === fromCity;
    return rank(srcFp, destCity, weights, { avoid: sameCity ? srcCenter : null });
  }, [srcFp, destCity, weights, fromCity, srcCenter]);

  // The parts of the destination worth a look, outlined on the map.
  const highlight = useMemo(() => {
    if (!result || !destCity || !result.top.length) return null;
    const near = destCity.slug === fromCity ? srcCenter : null;
    return zones(result.scores, result.top[0].score, {
      floor: result.top[result.top.length - 1].score,
      exclude: near ? (i) => distanceKm(near, cellCenter(destCity, i)) < AVOID_KM : undefined,
    });
  }, [result, destCity, fromCity, srcCenter]);

  const showResults = Boolean(view.from && view.to && !picking);

  // Addresses are looked up in the city on the map (or the one typed).
  const hereCity = showResults ? (fromCity ?? viewCity) : (viewCity ?? fromCity);
  const lookupSource = useCallback((t: string) => (lookupData ? lookupAnywhere(t, lookupData, hereCity) : NO_LOOKUP), [lookupData, hereCity]);
  const lookupCheck = useCallback((t: string) => (lookupData && view.to ? lookupIn(t, lookupData, view.to) : NO_LOOKUP), [lookupData, view.to]);
  const cityName = useCallback((slug: string) => index?.cities[slug]?.name ?? slug, [index]);
  // Places to check are looked up in the destination's streets: load them with the results.
  useEffect(() => {
    if (showResults && view.to) needCity(view.to);
  }, [showResults, view.to, needCity]);

  // What the original is known for (up to three groups) keys the map's dots,
  // with the same colors in the panel, the cards and the legend.
  const keyGroups = useMemo(() => (srcFp && index ? standouts(srcFp, groupIds, index.baseline) : []), [srcFp, groupIds, index]);
  const colorOf = useCallback((g: number) => KEY_COLORS[keyGroups.indexOf(g)] ?? null, [keyGroups]);
  const keyColor = useCallback(
    (text: string) => {
      const k = keyGroups.findIndex((g) => PHRASES[groupIds[g]]?.lots === text);
      return k >= 0 ? KEY_COLORS[k] : undefined;
    },
    [keyGroups, groupIds],
  );
  const placeKey: PlaceKey[] = keyGroups.map((g, k) => {
    const short = PHRASES[groupIds[g]].short;
    return { label: short[0].toUpperCase() + short.slice(1), color: KEY_COLORS[k] };
  });

  // Once the matches are known, frame them (with room for their 10-minute
  // walks) rather than the whole city; again whenever they change or a city
  // is chosen again.
  const framed = useRef("");
  const frameKey = `${frameReq}|${result?.top.map((m) => m.index).join() ?? ""}`;
  useEffect(() => {
    if (!showResults || !result?.top.length || framed.current === frameKey) return;
    framed.current = frameKey;
    // The places being checked too, when a shared link has some.
    const points = [...result.top.map((m) => m.center), ...view.checks.map((c): [number, number] => [c.lon, c.lat])];
    setCamera(cam({ kind: "bounds", bounds: boundsAround(points, 0.9), maxZoom: 14 }));
  }, [showResults, result, frameKey, view.checks]);
  const mapMode = showResults ? "results" : "pick";
  const pickCity = (viewCity && cities[viewCity]) || srcCity;
  const mapCity = showResults ? destCity : pickCity;

  // Reset per-result selection when the comparison changes.
  const resultKey = `${view.from?.city}|${view.from?.cell}|${view.to}`;
  useEffect(() => {
    setInspect(null);
    setSelected("m0");
  }, [resultKey]);

  // ------------------------------------------------------------ actions
  const chooseSource = useCallback(
    (city: CityData, i: number, name: string | null, fly: boolean) => {
      setView((v) => ({ ...v, from: { city: city.slug, cell: city.cells[i], name } }));
      setPicking(false);
      setNotice(null);
      if (fly) setCamera(cam({ kind: "point", center: cellCenter(city, i), zoom: 13 }));
    },
    [],
  );

  /**
   * Start from a point: a neighborhood's center, or an exact spot (an address,
   * a place, your location), which is then pinned on the map.
   */
  const choosePlace = useCallback(
    async (p: { city: string; lon: number; lat: number; name: string | null; exact: boolean }) => {
      if (!index) return;
      try {
        const city = await ensureCity(p.city);
        const i = nearestCell(city, p.lon, p.lat, 1.2);
        if (i === null) {
          setNotice(`There aren't enough places on the map around ${p.name ?? "there"} to compare. Try a livelier area nearby.`);
          setCamera(cam({ kind: "point", center: [p.lon, p.lat], zoom: 13 }));
          return;
        }
        const pt: [number, number] | null = p.exact ? [round5(p.lon), round5(p.lat)] : null;
        setView((v) => ({ ...v, from: { city: city.slug, cell: city.cells[i], name: p.name, ...(pt && { pt }) } }));
        setPicking(false);
        setNotice(null);
        if (view.to) setCamera(cam({ kind: "bounds", bounds: index.cities[view.to].bbox, maxZoom: 12.5 }));
        else setCamera(cam({ kind: "point", center: pt ?? cellCenter(city, i), zoom: pt ? 14 : 13 }));
      } catch {
        setNotice(`Couldn't load ${index.cities[p.city].name}. Check your connection and try again.`);
      }
    },
    [ensureCity, view.to, index],
  );

  const chooseOption = (o: LookupOption) => choosePlace({ city: o.city, lon: o.lon, lat: o.lat, name: o.name, exact: o.kind !== "hood" });

  const locateMe = () => {
    if (!index || !canLocate) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const { longitude: lon, latitude: lat } = pos.coords;
        const slug = cityAt(index, lon, lat);
        if (slug) {
          choosePlace({ city: slug, lon, lat, name: null, exact: true });
          return;
        }
        const near = nearestCity(index, lon, lat);
        setNotice(`You're about ${roughKm(near.km)} from ${index.cities[near.slug].name}, the nearest of our 20 cities. Search one of them, or pick a city on the map.`);
      },
      (err) => {
        setLocating(false);
        setNotice(
          err.code === err.PERMISSION_DENIED
            ? "Location is turned off for this site. Search an address or a neighborhood instead."
            : "Couldn't tell where you are. Search an address or a neighborhood instead.",
        );
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 },
    );
  };

  const chooseDest = useCallback(
    (slug: string) => {
      if (!index) return;
      // Checked places belong to the city they're in.
      setView((v) => ({ ...v, to: slug, checks: v.to === slug ? v.checks : [] }));
      setPicking(false);
      // The camera moves once the matches are known, straight to them: a flight
      // started now would stutter while the city's data is read and ranked.
      setFrameReq((n) => n + 1);
      // On small screens the results are below the fold.
      requestAnimationFrame(() => resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    },
    [index],
  );

  const toggleFocus = (f: FocusId | null) =>
    setView((v) => ({
      ...v,
      focus: f === null ? [] : v.focus.includes(f) ? v.focus.filter((x) => x !== f) : [...v.focus, f],
    }));

  const onHexClick = (i: number, zoom: number) => {
    if (mapMode === "pick" && mapCity) {
      chooseSource(mapCity, i, null, false);
      // Come in close enough to see the 10-minute-walk outline.
      if (zoom < 12.5) setCamera(cam({ kind: "point", center: cellCenter(mapCity, i), zoom: 12.5 }));
    } else if (mapMode === "results") {
      setInspect(i);
      setSelected("inspect");
    }
  };

  const onMapClick = (lon: number, lat: number) => {
    if (!index || mapMode !== "pick") return;
    const slug = index.order.find((s) => inBBox(index.cities[s].bbox, lon, lat));
    if (!slug) setNotice("We cover 20 cities so far. Click a dot to zoom in.");
    else setNotice("Not enough places right here to compare. Try a busier spot.");
  };

  const selectCard = (id: string, center: [number, number]) => {
    setSelected(id);
    setCamera(cam({ kind: "point", center, zoom: 14 }));
  };

  // ------------------------------------------------------------ checking places
  /** Add places to check (up to five in all), skipping ones already there. */
  const addChecks = (list: Check[]) => {
    const next = [...view.checks];
    const fresh: Check[] = [];
    let full = false;
    let already: Check | null = null;
    for (const raw of list) {
      const c = { lon: round5(raw.lon), lat: round5(raw.lat), label: raw.label.slice(0, 120) };
      const dup = next.find((x) => checkId(x) === checkId(c));
      if (dup) {
        already ??= dup;
        continue;
      }
      if (next.length >= MAX_CHECKS) {
        full = true;
        continue;
      }
      next.push(c);
      fresh.push(c);
    }
    if (fresh.length) setView((v) => ({ ...v, checks: next }));
    return { fresh, full, already };
  };

  const showCheck = (c: Check) => {
    const id = checkId(c);
    setSelected(id);
    setCamera(cam({ kind: "point", center: [c.lon, c.lat], zoom: 14.5 }));
    requestAnimationFrame(() => document.getElementById(`card-${id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  };

  const checkLabel = (o: LookupOption) => (o.kind === "point" ? (o.area ? `Map pin in ${o.area}` : o.title) : o.title);

  const chooseCheck = (o: LookupOption) => {
    const { fresh, full, already } = addChecks([{ lon: o.lon, lat: o.lat, label: checkLabel(o) }]);
    if (fresh.length) showCheck(fresh[0]);
    else if (already) showCheck(already);
    else if (full) setNotice(`You can check ${MAX_CHECKS} places at once. Remove one to check another.`);
  };

  /** A pasted list: each line becomes a check, if it can be placed. */
  const pasteChecks = (lines: string[]) => {
    if (!lookupData || !view.to) return;
    const hits: Check[] = [];
    const misses: string[] = [];
    for (const line of lines.slice(0, 20)) {
      const r = resolveLine(line, lookupData, view.to);
      if (typeof r === "string") misses.push(line);
      else hits.push({ lon: r.lon, lat: r.lat, label: checkLabel(r) });
    }
    const { fresh, full } = addChecks(hits);
    const notes: string[] = [];
    if (misses.length) {
      const first = misses[0].length > 40 ? `${misses[0].slice(0, 39)}…` : misses[0];
      notes.push(`Couldn't place ${misses.length} of ${lines.length}: “${first}”${misses.length > 1 ? ` and ${misses.length - 1} more` : ""}.`);
    }
    if (full) notes.push(`Only ${MAX_CHECKS} places can be checked at once.`);
    if (notes.length) setNotice(notes.join(" "));
    if (fresh.length === 1) showCheck(fresh[0]);
    else if (fresh.length > 1) {
      setSelected(checkId(fresh[0]));
      setCamera(cam({ kind: "bounds", bounds: boundsAround(fresh.map((c): [number, number] => [c.lon, c.lat]), 0.4), maxZoom: 15 }));
    }
  };

  const removeCheck = (id: string) => {
    setView((v) => ({ ...v, checks: v.checks.filter((c) => checkId(c) !== id) }));
    if (selected === id) setSelected("m0");
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copy this link:", location.href);
    }
  };

  // ------------------------------------------------------------ view model
  const cards = useMemo(() => {
    if (!result || !srcFp || !destCity || !index) return [];
    const make = (id: string, n: string | null, i: number, score: number) => {
      const fp = fingerprints(destCity)[i];
      const center = cellCenter(destCity, i);
      return {
        id,
        kind: (n ? "match" : "inspect") as "match" | "inspect",
        n,
        index: i,
        name: areaLabel(destCity, i) ?? "Unnamed area",
        score,
        center,
        why: explain(srcFp, fp, groupIds, groupLabels, index.baseline),
        places: notablePlaces(destCity, i).map((place) => ({ place, kind: KIND[groupIds[place.group]] ?? "" })),
        // The same stays the map marks, nearest first.
        stays: walkStays(destCity, i, 3),
      };
    };
    const out = result.top.map((m, k) => make(`m${k}`, String(k + 1), m.index, m.score));
    if (inspect !== null) out.unshift(make("inspect", null, inspect, result.scores[inspect]));
    return out;
  }, [result, srcFp, destCity, index, groupIds, groupLabels, inspect]);

  // The places being checked, lettered A–E, each scored where it is.
  const checkCards = useMemo(() => {
    if (!result || !srcFp || !destCity || !index) return [];
    return view.checks.map((c, k) => {
      const a = assess(destCity, result.scores, highlight, result.top, c);
      const i = a.index;
      const area = i !== null ? areaLabel(destCity, i) : null;
      return {
        id: checkId(c),
        letter: LETTERS[k],
        label: c.label,
        index: i,
        score: a.score,
        center: [c.lon, c.lat] as [number, number],
        sub: standing(a, srcName, destCity.name),
        facts: [...(area && !c.label.includes(area) ? [area] : []), ...whereabouts(a)],
        why: i !== null ? explain(srcFp, fingerprints(destCity)[i], groupIds, groupLabels, index.baseline) : null,
        places: i !== null ? notablePlaces(destCity, i).map((place) => ({ place, kind: KIND[groupIds[place.group]] ?? "" })) : [],
        stays: i !== null ? walkStays(destCity, i, 3) : [],
      };
    });
  }, [result, srcFp, destCity, index, view.checks, highlight, srcName, groupIds, groupLabels]);

  const haveCards = cards.length > 0;
  useEffect(() => {
    if (!haveCards || !fromLink.current) return;
    fromLink.current = false;
    if (window.matchMedia("(max-width: 860px)").matches) resultsRef.current?.scrollIntoView({ block: "start" });
  }, [haveCards]);

  const markers: MapMarker[] = showResults
    ? [
        ...cards.map((c) => ({
          id: c.id,
          kind: c.n ? ("match" as const) : ("own" as const),
          n: c.n ?? "•",
          center: c.center,
          label: `${c.n ? `Match ${c.n}` : "Your spot"}: ${c.name}, ${c.score}% similar`,
          tag: `${c.name} · ${c.score}%`,
          selected: c.id === selected,
        })),
        ...checkCards.map((c) => ({
          id: c.id,
          kind: "check" as const,
          n: c.letter,
          center: c.center,
          label: `Checking ${c.letter}: ${c.label}${c.score !== null ? `, ${c.score}% similar` : ""}`,
          tag: c.score !== null ? `${c.label} · ${c.score}%` : c.label,
          selected: c.id === selected,
        })),
      ]
    : [];
  // The exact spot searched for (an address, your location), where its city is on the map.
  const startPt = view.from?.pt;
  if (startPt && srcCity && ((mapMode === "pick" && mapCity === srcCity) || (mapMode === "results" && destCity === srcCity))) {
    markers.push({ id: "start", kind: "home", n: "", center: startPt, label: `${srcName}: where you started`, tag: srcName, selected: false });
  }

  const selectedCard = cards.find((c) => c.id === selected) ?? checkCards.find((c) => c.id === selected);

  // The open match's places and places to stay, on the map.
  const selectedIndex = selectedCard?.index ?? null;
  const mapDots = useMemo(() => {
    if (!showResults || !destCity || selectedIndex === null) return [];
    return mapPlaces(destCity, selectedIndex, colorOf, {
      place: (name) => mapsSearch(`${name}, ${destCity.name}`),
      stay: (s) => safeWebsite(s.website) ?? mapsSearch(`${s.name}, ${destCity.name}`),
    });
  }, [showResults, destCity, selectedIndex, colorOf]);

  // The original neighborhood beside it, at the same scale, when it's in another city.
  const inset: InsetView | null = useMemo(() => {
    if (!showResults || !srcCity || srcIdx === null || !srcCenter || !destCity || destCity === srcCity || !view.from) return null;
    return {
      title: `${srcName}, ${srcCity.name}`,
      cell: view.from.cell,
      center: srcCenter,
      places: mapPlaces(srcCity, srcIdx, colorOf, { place: () => "", stay: () => "" }).filter((p) => !p.hotel),
    };
    // srcCenter is derived from srcCity and srcIdx.
  }, [showResults, srcCity, srcIdx, destCity, view.from, srcName, colorOf]);
  const areas: { cell: string; kind: "source" | "selected" }[] = [];
  if (mapMode === "pick" && srcCity && mapCity === srcCity && view.from) areas.push({ cell: view.from.cell, kind: "source" });
  if (mapMode === "results" && destCity && selectedCard && selectedCard.index !== null) areas.push({ cell: destCity.cells[selectedCard.index], kind: "selected" });
  if (mapMode === "results" && destCity && destCity === srcCity && view.from) areas.push({ cell: view.from.cell, kind: "source" });

  const tooltip = (i: number) => {
    if (!mapCity) return "";
    const name = areaLabel(mapCity, i) ?? "Unnamed area";
    if (mapMode === "results" && result) return `${name} · ${result.scores[i]}% similar`;
    return `${name} — click to compare`;
  };

  // A tab title that says what a shared link shows.
  const titleDest = view.to && index ? index.cities[view.to].name : null;
  useEffect(() => {
    const base = "Feels Like";
    if (view.from && titleDest && srcFp) document.title = `${srcName} → ${titleDest} · ${base}`;
    else if (view.from && srcFp) document.title = `${srcName} · ${base}`;
    else document.title = `${base} — find your neighborhood's twin in another city`;
  }, [view.from, titleDest, srcFp, srcName]);

  // ------------------------------------------------------------ render
  if (fatal) {
    return (
      <main className="fatal">
        <h1>Feels Like</h1>
        <p>{fatal}</p>
        <button type="button" className="btn" onClick={start}>
          Try again
        </button>
      </main>
    );
  }

  const srcDescription = srcFp && index ? describe(srcFp, groupIds, index.baseline) : [];
  const destName = view.to && index ? index.cities[view.to].name : null;
  const featured = index ? FEATURED.map((n) => index.picks.find((p) => p.name === n)).filter((p) => p !== undefined) : [];

  return (
    <div className="app">
      <aside className="panel">
        <header className="brand">
          <h1>Feels Like</h1>
          <p>Love a neighborhood? Find the places that feel like it in another city.</p>
        </header>

        <section className="step" aria-labelledby="step1">
          <h2 id="step1">
            <span className="step-n" aria-hidden="true">
              1
            </span>
            A neighborhood you love
          </h2>
          {index ? (
            <SearchBox
              label="Search for a neighborhood, an address or a place"
              placeholder="Neighborhood, address or place"
              current={view.from && srcCity ? `${srcName}, ${srcCity.name}` : ""}
              lookup={lookupSource}
              onChoose={chooseOption}
              onNeed={needCity}
              cityName={cityName}
              testId="source-search"
            />
          ) : (
            <div className="skeleton" style={{ height: 44 }} />
          )}
          {index && canLocate && (
            <button type="button" className="linkish locate" onClick={locateMe} disabled={locating}>
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <circle cx="10" cy="10" r="5" fill="none" stroke="currentColor" strokeWidth="2" />
                <circle cx="10" cy="10" r="1.6" fill="currentColor" />
                <path d="M10 1.5v3M10 15.5v3M1.5 10h3M15.5 10h3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
              {locating ? "Finding where you are…" : "Use my location"}
            </button>
          )}

          {!view.from && (
            <>
              <div className="chips" aria-label="Popular neighborhoods">
                {featured.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    className="chip"
                    onClick={() => choosePlace({ city: p.city, lon: p.lon, lat: p.lat, name: p.name, exact: false })}
                  >
                    {p.name}
                    <span className="chip-sub"> · {index!.cities[p.city].name}</span>
                  </button>
                ))}
              </div>
              <p className="hint">…or type an address with its city, or zoom into one of the 20 cities on the map and click a spot.</p>
            </>
          )}

          {view.from && !srcFp && !failed[view.from.city] && <div className="skeleton" style={{ height: 64 }} />}
          {view.from && failed[view.from.city] && (
            <p className="error">
              Couldn't load {index?.cities[view.from.city].name}.{" "}
              <button type="button" className="linkish" onClick={() => ensureCity(view.from!.city).catch(() => {})}>
                Retry
              </button>
            </p>
          )}
          {srcFp && srcCity && (
            <div className="source" data-testid="source">
              <p className="source-line">
                <strong>{srcFp.total.toLocaleString()} places</strong> within a 10-minute walk of {srcName}
              </p>
              {srcDescription.length > 0 && (
                <ul className="tags" aria-label={`What ${srcName} is like`}>
                  {srcDescription.map((t) => {
                    const color = keyColor(t);
                    return (
                      <li key={t} className="tag">
                        {color && <span className="dot dot-key" style={{ background: color }} aria-hidden="true" />}
                        {t}
                      </li>
                    );
                  })}
                </ul>
              )}
              {!picking && view.to ? (
                <button
                  type="button"
                  className="linkish"
                  onClick={() => {
                    setPicking(true);
                    setCamera(cam({ kind: "point", center: srcCenter!, zoom: 13 }));
                  }}
                >
                  Adjust the spot on the map
                </button>
              ) : (
                <p className="hint">Not quite the right spot? Click elsewhere on the map to move it.</p>
              )}
            </div>
          )}
        </section>

        <section className="step" aria-labelledby="step2">
          <h2 id="step2">
            <span className="step-n" aria-hidden="true">
              2
            </span>
            Where are you going?
          </h2>
          <div className="chips" role="group" aria-label="Destination city">
            {index?.order.map((slug) => (
              <button
                key={slug}
                type="button"
                className="chip"
                aria-pressed={view.to === slug}
                disabled={!view.from}
                onClick={() => chooseDest(slug)}
              >
                {slug === fromCity ? `Elsewhere in ${index.cities[slug].name}` : index.cities[slug].name}
              </button>
            ))}
          </div>
          {!view.from && <p className="hint">Choose a neighborhood first.</p>}
          {picking && view.to && (
            <button type="button" className="btn" onClick={() => chooseDest(view.to!)}>
              Show matches in {destName}
            </button>
          )}
        </section>

        {view.from && view.to && !picking && (
          <section className="step results" aria-labelledby="results-title" ref={resultsRef} aria-live="polite">
            <div className="results-head">
              <h2 id="results-title">
                In {destName}, {srcName} feels most like…
              </h2>
              <button type="button" className="btn btn-quiet" onClick={copyLink}>
                {copied ? "Link copied" : "Copy link"}
              </button>
            </div>

            <div className="focus">
              <span className="focus-label" id="focus-label">
                What matters most?
              </span>
              <div className="chips chips-small" role="group" aria-labelledby="focus-label">
                <button type="button" className="chip" aria-pressed={view.focus.length === 0} onClick={() => toggleFocus(null)}>
                  Everything
                </button>
                {FOCUS_IDS.map((f) => (
                  <button key={f} type="button" className="chip" aria-pressed={view.focus.includes(f)} onClick={() => toggleFocus(f)}>
                    {FOCUS[f].label}
                  </button>
                ))}
              </div>
            </div>

            {!destCity && !failed[view.to] && (
              <>
                <div className="skeleton" style={{ height: 120 }} />
                <div className="skeleton" style={{ height: 120 }} />
              </>
            )}
            {failed[view.to] && (
              <p className="error">
                Couldn't load {destName}.{" "}
                <button type="button" className="linkish" onClick={() => ensureCity(view.to!).catch(() => {})}>
                  Retry
                </button>
              </p>
            )}
            {destCity && !srcFp && <div className="skeleton" style={{ height: 120 }} />}

            <div className="cards">
              {cards.map((c) => (
                <MatchCard
                  key={c.id + c.index}
                  id={c.id}
                  kind={c.kind}
                  n={c.n}
                  name={c.name}
                  score={c.score}
                  sourceName={srcName}
                  cityName={destName ?? ""}
                  center={c.center}
                  why={c.why}
                  places={c.places}
                  stays={c.stays}
                  expanded={c.id === selected}
                  keyColor={keyColor}
                  onPlaceHover={setHoverPlace}
                  onSelect={() => selectCard(c.id, c.center)}
                  onClose={
                    c.id === "inspect"
                      ? () => {
                          setInspect(null);
                          setSelected("m0");
                        }
                      : undefined
                  }
                  closeLabel="Remove the spot you clicked"
                />
              ))}
            </div>
            {cards.length > 0 && inspect === null && (
              <p className="hint">Curious about another spot? Click anywhere on the map to see how it compares.</p>
            )}

            {cards.length > 0 && (
              <div className="checks" role="group" aria-labelledby="checks-title">
                <h3 id="checks-title">Have a place in mind?</h3>
                <p className="hint">
                  See how an address, a hotel or a map link in {destName} compares. Paste a list to check up to {MAX_CHECKS} at
                  once. Each is scored on what's within a 10-minute walk, so places close together score alike.
                </p>
                <SearchBox
                  label={`Check a place in ${destName}`}
                  placeholder={view.checks.length >= MAX_CHECKS ? `Checking ${MAX_CHECKS} places: remove one to add another` : "Address, hotel or map link"}
                  current=""
                  lookup={lookupCheck}
                  onChoose={chooseCheck}
                  onNeed={needCity}
                  onPasteLines={pasteChecks}
                  cityName={cityName}
                  disabled={view.checks.length >= MAX_CHECKS}
                  testId="check-search"
                />
                {checkCards.length > 0 && (
                  <div className="cards">
                    {checkCards.map((c) => (
                      <MatchCard
                        key={c.id}
                        id={c.id}
                        kind="check"
                        n={c.letter}
                        name={c.label}
                        score={c.score}
                        sub={c.sub}
                        facts={c.facts}
                        sourceName={srcName}
                        cityName={destName ?? ""}
                        center={c.center}
                        why={c.why}
                        places={c.places}
                        stays={c.stays}
                        expanded={c.id === selected}
                        keyColor={keyColor}
                        onPlaceHover={setHoverPlace}
                        onSelect={() => selectCard(c.id, c.center)}
                        onClose={() => removeCheck(c.id)}
                        closeLabel={`Stop checking ${c.label}`}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        <footer className="about">
          <details>
            <summary>How does this work?</summary>
            <p>
              For every spot in 20 cities we count what's within about a 10-minute walk: cafés, bars, restaurants,
              galleries, shops, parks and more, from {index ? `Overture Maps (release ${index.release})` : "Overture Maps"}.
              Two spots feel alike when their mix of places is alike and they're similarly busy, independent, green and
              well connected.
            </p>
            <p>
              "Busy" is measured within each city, so the liveliest streets of Lisbon compare with the liveliest of
              Chicago. It doesn't know about rents, safety, schools or noise, and map coverage varies by city, so treat
              matches as places to explore, not verdicts.
            </p>
          </details>
          <p className="credit">
            Places, streets and addresses © <a href="https://overturemaps.org">Overture Maps Foundation</a>. Street map ©{" "}
            <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, via{" "}
            <a href="https://openfreemap.org">OpenFreeMap</a>.
          </p>
        </footer>
      </aside>

      <main className="map-area" aria-label="Map">
        {index && (
          <MapView
            index={index}
            city={mapCity}
            mode={mapMode}
            scores={showResults && result ? result.scores : null}
            zones={showResults ? highlight : null}
            areas={areas}
            markers={markers}
            places={mapDots}
            placeKey={placeKey}
            highlight={hoverPlace}
            inset={inset}
            camera={camera}
            tooltip={tooltip}
            onHexClick={onHexClick}
            onMapClick={onMapClick}
            onMarkerClick={(id) => {
              const c = cards.find((x) => x.id === id) ?? checkCards.find((x) => x.id === id);
              if (c) selectCard(c.id, c.center);
            }}
            onCityDot={(slug) => {
              ensureCity(slug).catch(() => {});
              setCamera(cam({ kind: "bounds", bounds: index.cities[slug].bbox, maxZoom: 12.5 }));
            }}
            onViewCity={setViewCity}
            legendTitle={showResults ? `Similarity to ${srcName}` : null}
          />
        )}
        {notice && (
          <div className="notice" role="status">
            {notice}
          </div>
        )}
      </main>
    </div>
  );
}
