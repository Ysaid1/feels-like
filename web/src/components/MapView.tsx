import maplibregl, { type GeoJSONSource, type MapGeoJSONFeature } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Protocol } from "pmtiles";
import { useEffect, useRef, useState } from "react";
import { OPACITY_STOPS, SCORE_STOPS } from "../lib/colors";
import { loadWorld } from "../lib/data";
import { bboxBounds, hexFeatures, walkArea } from "../lib/geo";
import { BEFORE_LABELS, CITY_ZOOM, buildStyle } from "../lib/style";
import type { CityData, IndexData } from "../lib/types";

let protocolAdded = false;
function ensureProtocol() {
  if (protocolAdded) return;
  maplibregl.addProtocol("pmtiles", new Protocol().tile);
  protocolAdded = true;
}

export type CameraMove =
  | { kind: "bounds"; bounds: [number, number, number, number]; maxZoom?: number }
  | { kind: "point"; center: [number, number]; zoom: number }
  | { kind: "world" };

/** A camera move; a new key means "do it again" even if the target is the same. */
export type Camera = CameraMove & { key: string };

export interface MapMarker {
  id: string;
  n: string;
  center: [number, number];
  label: string;
  selected: boolean;
}

export interface MapViewProps {
  index: IndexData;
  /** The city whose hexagons are drawn and clickable. */
  city: CityData | null;
  /** "pick": choosing the neighborhood you love. "results": exploring matches. */
  mode: "pick" | "results";
  scores: Float32Array | null;
  /** Walk-area outlines: the original area, the selected match… */
  areas: { cell: string; kind: "source" | "selected" }[];
  markers: MapMarker[];
  camera: Camera | null;
  tooltip: (i: number) => string;
  /** A hexagon was clicked, at this map zoom. */
  onHexClick: (i: number, zoom: number) => void;
  onMapClick: (lon: number, lat: number) => void;
  onMarkerClick: (id: string) => void;
  onCityDot: (slug: string) => void;
  /** The city under the center of the map when zoomed in, else null. */
  onViewCity: (slug: string | null) => void;
  legendTitle: string | null;
}

const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

function interpolate(stops: [number, number | string][]): unknown[] {
  return ["interpolate", ["linear"], ["get", "s"], ...stops.flat()];
}

export function MapView(props: MapViewProps) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const latest = useRef(props);
  latest.current = props;
  const hovered = useRef<number | null>(null);
  const popup = useRef<maplibregl.Popup | null>(null);
  const markerObjs = useRef<maplibregl.Marker[]>([]);

  // Create the map once.
  useEffect(() => {
    ensureProtocol();
    const map = new maplibregl.Map({
      container: container.current!,
      style: buildStyle(),
      bounds: [
        [-125, 15],
        [142, 58],
      ],
      fitBoundsOptions: { padding: 30 },
      // Full credits on wide maps; a collapsed (i) button on phones, where the
      // panel footer carries the credits too.
      attributionControl: {},
      dragRotate: false,
      pitchWithRotate: false,
      maxPitch: 0,
      renderWorldCopies: false,
      minZoom: 1,
      maxZoom: 16.5,
    });
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    mapRef.current = map;
    popup.current = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 10, className: "map-tip", maxWidth: "260px" });

    map.once("idle", () => {
      const attrib = container.current?.querySelector(".maplibregl-ctrl-attrib.maplibregl-compact");
      attrib?.classList.remove("maplibregl-compact-show");
      attrib?.removeAttribute("open");
    });

    map.on("load", () => {
      const { index } = latest.current;
      loadWorld()
        .then((w) => (map.getSource("world") as GeoJSONSource | undefined)?.setData(w))
        .catch(() => {}); // the zoomed-out outline is decoration; the app works without it

      map.addSource("hexes", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addSource("areas", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addSource("hover-area", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addSource("cities", {
        type: "geojson",
        data: {
          type: "FeatureCollection",
          features: index.order.map((slug) => {
            const b = index.cities[slug].bbox;
            return {
              type: "Feature",
              properties: { slug, name: index.cities[slug].name },
              geometry: { type: "Point", coordinates: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] },
            };
          }),
        },
      });

      map.addLayer(
        {
          id: "hex-fill",
          type: "fill",
          source: "hexes",
          minzoom: 8,
          paint: { "fill-color": "#257de0", "fill-opacity": 0 },
        },
        BEFORE_LABELS,
      );
      map.addLayer(
        {
          id: "hex-hover",
          type: "line",
          source: "hexes",
          minzoom: 8,
          paint: {
            "line-color": "#191919",
            "line-width": 1.5,
            "line-opacity": ["case", ["boolean", ["feature-state", "hover"], false], 0.9, 0],
          },
        },
        BEFORE_LABELS,
      );
      map.addLayer(
        {
          id: "hover-area",
          type: "line",
          source: "hover-area",
          paint: { "line-color": "#191919", "line-width": 1.5, "line-dasharray": [2, 2], "line-opacity": 0.7 },
        },
        BEFORE_LABELS,
      );
      map.addLayer(
        {
          id: "area-halo",
          type: "line",
          source: "areas",
          paint: { "line-color": "#ffffff", "line-width": 5, "line-opacity": 0.85 },
        },
        BEFORE_LABELS,
      );
      map.addLayer(
        {
          id: "area-line",
          type: "line",
          source: "areas",
          paint: {
            "line-color": "#191919",
            "line-width": ["match", ["get", "kind"], "selected", 2.5, 2],
            "line-dasharray": ["match", ["get", "kind"], "source", ["literal", [2, 1.5]], ["literal", [1, 0]]],
          },
        },
        BEFORE_LABELS,
      );
      map.addLayer({
        id: "city-dots",
        type: "circle",
        source: "cities",
        maxzoom: CITY_ZOOM,
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 1, 4, 8, 8],
          "circle-color": "#191919",
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 2,
        },
      });
      // Invisible, finger-sized click targets around the dots and their names.
      map.addLayer({
        id: "city-hit",
        type: "circle",
        source: "cities",
        maxzoom: CITY_ZOOM,
        paint: { "circle-radius": 16, "circle-opacity": 0, "circle-translate": [0, 6] },
      });
      map.addLayer({
        id: "city-names",
        type: "symbol",
        source: "cities",
        maxzoom: CITY_ZOOM,
        layout: {
          "text-field": ["get", "name"],
          "text-font": ["Noto Sans Medium"],
          "text-size": 12,
          "text-offset": [0, 1.1],
          "text-anchor": "top",
          "text-padding": 1,
          "text-optional": true,
        },
        paint: { "text-color": "#191919", "text-halo-color": "#ffffff", "text-halo-width": 1.6 },
      });

      const setHover = (i: number | null, lngLat?: maplibregl.LngLat) => {
        const p = latest.current;
        if (hovered.current !== null && hovered.current !== i) {
          map.setFeatureState({ source: "hexes", id: hovered.current }, { hover: false });
        }
        hovered.current = i;
        const hoverSrc = map.getSource("hover-area") as GeoJSONSource;
        if (i === null || !p.city) {
          popup.current?.remove();
          hoverSrc.setData({ type: "FeatureCollection", features: [] });
          map.getCanvas().style.cursor = "";
          return;
        }
        map.setFeatureState({ source: "hexes", id: i }, { hover: true });
        map.getCanvas().style.cursor = "pointer";
        if (lngLat) popup.current?.setLngLat(lngLat).setText(p.tooltip(i)).addTo(map);
        hoverSrc.setData(
          p.mode === "pick"
            ? { type: "Feature", properties: {}, geometry: walkArea(p.city.cells[i]) }
            : { type: "FeatureCollection", features: [] },
        );
      };

      map.on("mousemove", "hex-fill", (e) => {
        const f = e.features?.[0] as MapGeoJSONFeature | undefined;
        const i = f ? Number(f.id) : null;
        if (i !== hovered.current) setHover(i, e.lngLat);
        else if (i !== null) popup.current?.setLngLat(e.lngLat);
      });
      map.on("mouseleave", "hex-fill", () => setHover(null));
      map.on("mouseenter", "city-hit", () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", "city-hit", () => (map.getCanvas().style.cursor = ""));

      map.on("click", (e) => {
        const dots = map.queryRenderedFeatures(e.point, { layers: ["city-hit", "city-names"] });
        if (dots.length) {
          // Targets overlap where cities are close (San Francisco / Los Angeles
          // when zoomed out): take the dot nearest the click.
          const nearest = dots
            .map((f) => {
              const p = map.project((f.geometry as GeoJSON.Point).coordinates as [number, number]);
              return { slug: String(f.properties.slug), d: Math.hypot(p.x - e.point.x, p.y - e.point.y) };
            })
            .sort((a, b) => a.d - b.d)[0];
          latest.current.onCityDot(nearest.slug);
          return;
        }
        const hexes = map.getLayer("hex-fill") ? map.queryRenderedFeatures(e.point, { layers: ["hex-fill"] }) : [];
        if (hexes.length) {
          setHover(null);
          latest.current.onHexClick(Number(hexes[0].id), map.getZoom());
          return;
        }
        latest.current.onMapClick(e.lngLat.lng, e.lngLat.lat);
      });

      const reportView = () => {
        const { index: idx, onViewCity } = latest.current;
        if (map.getZoom() < CITY_ZOOM - 0.5) return onViewCity(null);
        const c = map.getCenter();
        const slug = idx.order.find((s) => {
          const b = idx.cities[s].bbox;
          return c.lng >= b[0] - 0.05 && c.lng <= b[2] + 0.05 && c.lat >= b[1] - 0.05 && c.lat <= b[3] + 0.05;
        });
        onViewCity(slug ?? null);
      };
      map.on("moveend", reportView);
      setReady(true);
    });

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Hexagons: data, and how they are painted in each mode.
  const { city, scores, mode } = props;
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    hovered.current = null;
    popup.current?.remove();
    (map.getSource("hexes") as GeoJSONSource).setData(
      city ? hexFeatures(city, scores) : { type: "FeatureCollection", features: [] },
    );
    if (mode === "results") {
      map.setPaintProperty("hex-fill", "fill-color", interpolate(SCORE_STOPS));
      map.setPaintProperty("hex-fill", "fill-opacity", interpolate(OPACITY_STOPS));
    } else {
      map.setPaintProperty("hex-fill", "fill-color", "#257de0");
      map.setPaintProperty("hex-fill", "fill-opacity", [
        "case",
        ["boolean", ["feature-state", "hover"], false],
        0.32,
        0.06,
      ]);
    }
  }, [ready, city, scores, mode]);

  // Walk-area outlines.
  const areasKey = props.areas.map((a) => a.cell + a.kind).join();
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    (map.getSource("areas") as GeoJSONSource).setData({
      type: "FeatureCollection",
      features: latest.current.areas.map((a) => ({ type: "Feature", properties: { kind: a.kind }, geometry: walkArea(a.cell) })),
    });
  }, [ready, areasKey]);

  // Numbered markers for the best matches.
  const markersKey = JSON.stringify(props.markers);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    for (const m of markerObjs.current) m.remove();
    markerObjs.current = latest.current.markers.map((m) => {
      const el = document.createElement("button");
      el.type = "button";
      el.className = `pin${m.selected ? " pin-selected" : ""}`;
      el.textContent = m.n;
      el.setAttribute("aria-label", m.label);
      el.title = m.label;
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        latest.current.onMarkerClick(m.id);
      });
      return new maplibregl.Marker({ element: el }).setLngLat(m.center).addTo(map);
    });
  }, [ready, markersKey]);

  // Camera moves, once per distinct request.
  const cameraKey = props.camera?.key;
  useEffect(() => {
    const map = mapRef.current;
    const cam = latest.current.camera;
    if (!ready || !map || !cam) return;
    const animate = !reducedMotion();
    if (cam.kind === "bounds") {
      map.fitBounds(bboxBounds(cam.bounds), { padding: 40, maxZoom: cam.maxZoom ?? 14, animate, duration: 1200 });
    } else if (cam.kind === "point") {
      map.flyTo({ center: cam.center, zoom: cam.zoom, animate, duration: 1200, essential: false });
    } else {
      map.fitBounds(
        [
          [-125, 15],
          [142, 58],
        ],
        { padding: 30, animate },
      );
    }
  }, [ready, cameraKey]);

  return (
    <div className="map-wrap">
      <div ref={container} className="map" data-testid="map" data-ready={ready ? "1" : "0"} />
      {props.legendTitle && mode === "results" && (
        <div className="legend" aria-label="Map legend">
          <div className="legend-title">{props.legendTitle}</div>
          <div
            className="legend-bar"
            style={{ background: `linear-gradient(90deg, ${SCORE_STOPS.map(([, c]) => c).join(", ")})` }}
          />
          <div className="legend-ticks">
            <span>less</span>
            <span>more similar</span>
          </div>
          <div className="legend-pins">
            <span className="pin pin-static">1</span> best matches, numbered
          </div>
        </div>
      )}
      {mode === "pick" && city && (
        <div className="map-hint" role="status">
          Click any shaded spot in {city.name} to compare it
        </div>
      )}
    </div>
  );
}
