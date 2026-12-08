import type { LayerSpecification, StyleSpecification } from "maplibre-gl";
import { assetUrl } from "./data";

/**
 * A quiet, grey basemap so the blue similarity heatmap is the only color that
 * carries meaning. Streets, water and parks come from our extract of
 * Overture's own tiles (pipeline/extract_basemap.py); the zoomed-out world
 * is Overture's country land areas (pipeline/extract_world.py).
 */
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

export function buildStyle(): StyleSpecification {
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

/** Layer id the app's own layers are inserted below, so names stay on top. */
export const BEFORE_LABELS = "names";
