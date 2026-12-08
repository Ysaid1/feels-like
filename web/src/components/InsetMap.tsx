import maplibregl, { type GeoJSONSource } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { placeFeatures, type MapPlace } from "../lib/around";
import { OTHER_PLACE } from "../lib/colors";
import { metersPerPixel, sameScaleZoom, walkArea } from "../lib/geo";
import type { Basemap } from "../lib/style";

/** The original neighborhood, for side-by-side reading with the match. */
export interface InsetView {
  /** "Kreuzberg, Berlin". */
  title: string;
  cell: string;
  center: [number, number];
  places: MapPlace[];
}

export interface InsetMapProps {
  base: Basemap;
  view: InsetView;
  /** The main map's zoom and center latitude: the inset matches its meters per pixel. */
  mainZoom: number;
  mainLat: number;
  /** Folded or not: kept by the parent, so the choice outlives a flight or a new city. */
  open: boolean;
  onToggle: () => void;
}

const MIN_ZOOM = 9;
const MAX_ZOOM = 16.5;

/**
 * A small, still map of the original neighborhood in the corner of the main
 * one, at the same scale (meters per pixel), with its 10-minute walk outlined
 * and its places drawn exactly like the match's. Zoom the main map and the
 * inset follows, so streets, blocks and the spread of places compare by eye.
 */
export function InsetMap({ base, view, mainZoom, mainLat, open, onToggle }: InsetMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, sameScaleZoom(mainZoom, mainLat, view.center[1])));

  useEffect(() => {
    if (!open || !container.current) return;
    const map = new maplibregl.Map({
      container: container.current,
      // Each map owns its style object.
      style: structuredClone(base.style),
      center: view.center,
      zoom,
      interactive: false,
      attributionControl: false,
      renderWorldCopies: false,
      fadeDuration: 0,
    });
    mapRef.current = map;
    map.on("load", () => {
      map.addSource("walk", { type: "geojson", data: { type: "Feature", properties: {}, geometry: walkArea(view.cell) } });
      map.addSource("places", { type: "geojson", data: placeFeatures(view.places) });
      map.addLayer({ id: "walk-halo", type: "line", source: "walk", paint: { "line-color": "#ffffff", "line-width": 5, "line-opacity": 0.85 } });
      map.addLayer({ id: "walk-line", type: "line", source: "walk", paint: { "line-color": "#191919", "line-width": 2.5 } });
      map.addLayer({
        id: "place-dots",
        type: "circle",
        source: "places",
        filter: ["!", ["get", "hotel"]],
        layout: { "circle-sort-key": ["case", ["get", "keyed"], 1, 0] },
        paint: {
          "circle-color": ["case", ["get", "keyed"], ["get", "color"], OTHER_PLACE],
          "circle-radius": [
            "interpolate",
            ["linear"],
            ["zoom"],
            11,
            ["case", ["get", "keyed"], 2.5, 1.5],
            14,
            ["case", ["get", "keyed"], 4.5, 3],
            16,
            ["case", ["get", "keyed"], 6.5, 4.5],
          ],
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 1.25,
        },
      });
      setReady(true);
    });
    return () => {
      map.remove();
      mapRef.current = null;
      setReady(false);
    };
    // The map is made once per open; the effects below keep it current.
  }, [base, open]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    (map.getSource("walk") as GeoJSONSource).setData({ type: "Feature", properties: {}, geometry: walkArea(view.cell) });
    (map.getSource("places") as GeoJSONSource).setData(placeFeatures(view.places));
  }, [ready, view]);

  useEffect(() => {
    mapRef.current?.jumpTo({ center: view.center, zoom });
  }, [view.center, zoom]);

  const mpp = metersPerPixel(zoom, view.center[1]);
  return (
    <section className={`inset${open ? "" : " inset-closed"}`} aria-label={`${view.title}, at the same scale`}>
      <header className="inset-head">
        <span className="inset-title">
          <strong>{view.title}</strong> <span className="inset-sub">· same scale</span>
        </span>
        <button
          type="button"
          className="inset-toggle"
          aria-expanded={open}
          aria-label={open ? `Hide ${view.title}` : `Show ${view.title} at the same scale`}
          onClick={onToggle}
        >
          {open ? "−" : "+"}
        </button>
      </header>
      {open && <div ref={container} className="inset-map" data-testid="inset" data-zoom={zoom.toFixed(3)} data-mpp={mpp.toFixed(3)} />}
    </section>
  );
}
