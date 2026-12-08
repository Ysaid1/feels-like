import type { LayerSpecification, StyleSpecification } from "maplibre-gl";
import { assetUrl } from "./data";

/**
 * Two basemaps, both quiet and grey so the blue match zones are the only color
 * that carries meaning:
 *
 *  - OpenFreeMap's "Positron" (OpenStreetMap data, free, no key): buildings,
 *    street names and neighborhood names, so you can tell where you are.
 *  - A fallback cut from Overture's own tiles (pipeline/extract_basemap.py)
 *    and country outlines (pipeline/extract_world.py), served with the app,
 *    used if OpenFreeMap can't be reached. Streets, water, parks and district
 *    names only, but the app keeps working.
 */
export const OPENFREEMAP_STYLE = "https://tiles.openfreemap.org/styles/positron";

export const INK = {
  land: "#f4f3ef",
  ocean: "#dfe4e7",
  water: "#d6dde1",
  park: "#e4eadf",
  road: "#ffffff",
  roadCase: "#dcd9d3",
  major: "#fdfcfa",
  rail: "#c9c6c0",
  label: "#6f6d69",
  halo: "rgba(255,255,255,0.9)",
  coast: "#cfd3d4",
};

/** Zoom at which the city basemap takes over from the world outline. */
export const CITY_ZOOM = 9.5;

function nameLayer(id: string, subtype: string, minzoom: number): LayerSpecification {
  return {
    id,
    type: "symbol",
    source: "names",
    "source-layer": "division",
    minzoom,
    filter: ["==", ["get", "subtype"], subtype],
    layout: {
      "text-field": ["get", "@name"],
      "text-font": ["Noto Sans Medium"],
      "text-size": ["interpolate", ["linear"], ["zoom"], 11, 10.5, 15, 13],
      "text-max-width": 8,
      "text-padding": 12,
    },
    paint: { "text-color": INK.label, "text-halo-color": INK.halo, "text-halo-width": 1.4 },
  };
}

/** The self-hosted fallback style, from Overture data. */
export function overtureStyle(): StyleSpecification {
  const tiles = `pmtiles://${assetUrl("data/basemap.pmtiles")}`;
  const glyphs = `${assetUrl("fonts/")}{fontstack}/{range}.pbf`;
  const roadWidth = (minor: number, major: number) =>
    ["interpolate", ["exponential", 1.6], ["zoom"], 11, minor, 16, major] as unknown as number;

  return {
    version: 8,
    glyphs,
    sources: {
      // Same archive twice: neighborhood names only exist up to z12, so they
      // get their own source that over-zooms past it.
      city: {
        type: "vector",
        url: tiles,
        minzoom: 10,
        maxzoom: 13,
        attribution: '© <a href="https://overturemaps.org">Overture Maps Foundation</a>, © OpenStreetMap contributors',
      },
      names: { type: "vector", url: tiles, minzoom: 10, maxzoom: 12 },
      world: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
    },
    layers: [
      {
        id: "background",
        type: "background",
        paint: {
          "background-color": ["interpolate", ["linear"], ["zoom"], 8.5, INK.ocean, CITY_ZOOM, INK.land],
        },
      },
      {
        id: "world-land",
        type: "fill",
        source: "world",
        maxzoom: 10.5,
        paint: { "fill-color": INK.land, "fill-outline-color": INK.coast },
      },
      {
        id: "water",
        type: "fill",
        source: "city",
        "source-layer": "water",
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: { "fill-color": INK.water },
      },
      {
        id: "parks",
        type: "fill",
        source: "city",
        "source-layer": "land_use",
        paint: { "fill-color": INK.park },
      },
      {
        id: "rail",
        type: "line",
        source: "city",
        "source-layer": "segment",
        filter: ["==", ["get", "subtype"], "rail"],
        paint: { "line-color": INK.rail, "line-width": ["interpolate", ["linear"], ["zoom"], 11, 0.5, 16, 1.5], "line-dasharray": [3, 2] },
      },
      {
        id: "roads-minor",
        type: "line",
        source: "city",
        "source-layer": "segment",
        minzoom: 12,
        filter: ["all", ["==", ["get", "subtype"], "road"], ["in", ["get", "class"], ["literal", ["residential", "unclassified", "living_street", "pedestrian", "tertiary"]]]],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": INK.roadCase, "line-width": roadWidth(0.4, 3) },
      },
      {
        id: "roads-major-case",
        type: "line",
        source: "city",
        "source-layer": "segment",
        filter: ["all", ["==", ["get", "subtype"], "road"], ["in", ["get", "class"], ["literal", ["motorway", "trunk", "primary", "secondary"]]]],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": INK.roadCase, "line-width": roadWidth(1.4, 7) },
      },
      {
        id: "roads-major",
        type: "line",
        source: "city",
        "source-layer": "segment",
        filter: ["all", ["==", ["get", "subtype"], "road"], ["in", ["get", "class"], ["literal", ["motorway", "trunk", "primary", "secondary"]]]],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": INK.major, "line-width": roadWidth(0.7, 5) },
      },
      // The app adds its hexagon layers here, under the names.
      // Districts first; smaller neighborhoods only once there is room.
      nameLayer("names", "macrohood", 11),
      nameLayer("names-minor", "neighborhood", 12.5),
    ],
  };
}

export interface Basemap {
  kind: "openfreemap" | "overture";
  style: StyleSpecification;
  /** The app's own fills and outlines go below this layer, so the basemap's labels stay readable on top. */
  beforeId: string | undefined;
  /** A font the style's glyph server has, for the app's own labels. */
  font: string;
}

export function firstSymbolLayer(style: StyleSpecification): string | undefined {
  return style.layers.find((l) => l.type === "symbol")?.id;
}

/** Positron's own city names, which would duplicate our 20 city dots when zoomed out. */
const CITY_LABELS = new Set(["label_city", "label_city_capital"]);
/** Country names land on top of our dots at world zoom ("Denm●rk"); they return at continent zoom. */
const COUNTRY_LABELS = /^label_country_/;
const COUNTRY_ZOOM = 3;

/**
 * Small changes to Positron:
 *
 *  - When zoomed out, the world map is a picker for our 20 cities, so only
 *    their names show; countries appear from continent zoom, other cities'
 *    names once you are in a city.
 *  - Road shields test a number many roads don't have, which logs a warning
 *    per road; they check that it exists first.
 *  - Sources no layer uses (a shaded-relief raster) are dropped so they never load.
 */
export function adaptPositron(style: StyleSpecification): StyleSpecification {
  const used = new Set(style.layers.map((l) => ("source" in l ? l.source : null)));
  const layers = style.layers.map((l): LayerSpecification => {
    if (CITY_LABELS.has(l.id)) return { ...l, minzoom: Math.max(l.minzoom ?? 0, CITY_ZOOM) };
    if (COUNTRY_LABELS.test(l.id)) return { ...l, minzoom: Math.max(l.minzoom ?? 0, COUNTRY_ZOOM) };
    if ("filter" in l && Array.isArray(l.filter) && l.filter[0] === "all" && JSON.stringify(l.filter).includes('["get","ref_length"]')) {
      return { ...l, filter: ["all", ["has", "ref_length"], ...l.filter.slice(1)] } as LayerSpecification;
    }
    return l;
  });
  return {
    ...style,
    sources: Object.fromEntries(Object.entries(style.sources).filter(([id]) => used.has(id))),
    layers,
  };
}

export function overtureBasemap(): Basemap {
  return { kind: "overture", style: overtureStyle(), beforeId: "names", font: "Noto Sans Medium" };
}

/**
 * Fetch the OpenFreeMap style, or fall back to the self-hosted one if it
 * fails or takes too long: a third-party outage should cost detail, not the
 * app.
 */
export async function loadBasemap(opts: { fetch?: typeof fetch; timeoutMs?: number } = {}): Promise<Basemap> {
  const get = opts.fetch ?? globalThis.fetch.bind(globalThis);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 6000);
  try {
    const res = await get(OPENFREEMAP_STYLE, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = (await res.json()) as StyleSpecification;
    if (raw?.version !== 8 || !Array.isArray(raw.layers) || !raw.layers.length) throw new Error("not a style");
    const style = adaptPositron(raw);
    return { kind: "openfreemap", style, beforeId: firstSymbolLayer(style), font: "Noto Sans Bold" };
  } catch {
    return overtureBasemap();
  } finally {
    clearTimeout(timer);
  }
}
