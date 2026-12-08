import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { InsetView } from "./components/InsetMap";
import { MapView, type Camera, type CameraMove, type MapMarker, type PlaceKey } from "./components/MapView";
import { MatchCard } from "./components/MatchCard";
import { SearchBox } from "./components/SearchBox";
import { loadCity, loadIndex } from "./lib/data";
import { mapPlaces, walkStays } from "./lib/around";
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
import { buildEntries, type SearchEntry } from "./lib/search";
import type { CityData, IndexData } from "./lib/types";
import { EMPTY, parseHash, toHash, type ViewState } from "./lib/url";
import { zones } from "./lib/zones";

/** The well-known neighborhoods offered as one-click starting points. */
const FEATURED = ["Williamsburg", "Shoreditch", "Le Marais", "Kreuzberg", "Shimokitazawa", "Mission District", "Roma Norte", "Gràcia"];

let cameraSeq = 0;
const cam = (c: CameraMove): Camera => ({ ...c, key: String(++cameraSeq) });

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
    const t = setTimeout(() => setNotice(null), 4500);
    return () => clearTimeout(t);
  }, [notice]);

  // ------------------------------------------------------------ derived
  const entries = useMemo(() => (index ? buildEntries(index) : []), [index]);
  const groupIds = useMemo(() => index?.groups.map((g) => g.id) ?? [], [index]);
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
    setCamera(cam({ kind: "bounds", bounds: boundsAround(result.top.map((m) => m.center), 0.9), maxZoom: 14 }));
  }, [showResults, result, frameKey]);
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

  const chooseEntry = useCallback(
    async (e: SearchEntry) => {
      try {
        const city = await ensureCity(e.city);
        const i = nearestCell(city, e.lon, e.lat, 1.2);
        if (i === null) {
          setNotice(`There aren't enough places on the map around ${e.name} to compare. Try a livelier area nearby.`);
          setCamera(cam({ kind: "point", center: [e.lon, e.lat], zoom: 13 }));
          return;
        }
        chooseSource(city, i, e.name, !view.to);
        if (view.to && index) setCamera(cam({ kind: "bounds", bounds: index.cities[view.to].bbox, maxZoom: 12.5 }));
      } catch {
        setNotice(`Couldn't load ${e.cityName}. Check your connection and try again.`);
      }
    },
    [ensureCity, chooseSource, view.to, index],
  );

  const chooseDest = useCallback(
    (slug: string) => {
      if (!index) return;
      setView((v) => ({ ...v, to: slug }));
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

  const haveCards = cards.length > 0;
  useEffect(() => {
    if (!haveCards || !fromLink.current) return;
    fromLink.current = false;
    if (window.matchMedia("(max-width: 860px)").matches) resultsRef.current?.scrollIntoView({ block: "start" });
  }, [haveCards]);

  const markers: MapMarker[] = showResults
    ? cards.map((c) => ({
        id: c.id,
        n: c.n ?? "•",
        center: c.center,
        label: `${c.n ? `Match ${c.n}` : "Your spot"}: ${c.name}, ${c.score}% similar`,
        tag: `${c.name} · ${c.score}%`,
        selected: c.id === selected,
      }))
    : [];

  const selectedCard = cards.find((c) => c.id === selected);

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
  if (mapMode === "results" && destCity && selectedCard) areas.push({ cell: destCity.cells[selectedCard.index], kind: "selected" });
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
              entries={entries}
              current={view.from && srcCity ? `${srcName}, ${srcCity.name}` : ""}
              onChoose={chooseEntry}
            />
          ) : (
            <div className="skeleton" style={{ height: 44 }} />
          )}

          {!view.from && (
            <>
              <div className="chips" aria-label="Popular neighborhoods">
                {featured.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    className="chip"
                    onClick={() =>
                      chooseEntry({
                        name: p.name,
                        city: p.city,
                        cityName: index!.cities[p.city].name,
                        lon: p.lon,
                        lat: p.lat,
                        pick: true,
                        nameWords: [],
                        cityWords: [],
                      })
                    }
                  >
                    {p.name}
                    <span className="chip-sub"> · {index!.cities[p.city].name}</span>
                  </button>
                ))}
              </div>
              <p className="hint">…or zoom into one of the 20 cities on the map and click a spot.</p>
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
                />
              ))}
            </div>
            {cards.length > 0 && inspect === null && (
              <p className="hint">Curious about another spot? Click anywhere on the map to see how it compares.</p>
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
            Places © <a href="https://overturemaps.org">Overture Maps Foundation</a>. Street map ©{" "}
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
              const c = cards.find((x) => x.id === id);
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
