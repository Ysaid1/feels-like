import maplibregl, { type GeoJSONSource, type MapGeoJSONFeature } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Protocol } from "pmtiles";
import { useEffect, useId, useRef, useState } from "react";
import { OPACITY_STOPS, SCORE_STOPS, ZONE } from "../lib/colors";
import { loadWorld } from "../lib/data";
import { bboxBounds, hexFeatures, walkArea, zoneFeatures } from "../lib/geo";
import { CITY_ZOOM, loadBasemap, type Basemap } from "../lib/style";
import type { CityData, IndexData } from "../lib/types";
import type { Zones } from "../lib/zones";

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
  /** The areas to highlight in results mode. */
  zones: Zones | null;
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

// Matches the start of the fallback basemap's credit, which MapLibre then shows once.
const OVERTURE_CREDIT = '© <a href="https://overturemaps.org">Overture Maps Foundation</a>';
const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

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
  const [basemap, setBasemap] = useState<Basemap["kind"] | null>(null);
  const [shadeAll, setShadeAll] = useState(false);
  const shadeId = useId();

  // Create the map once, on whichever basemap answers.
  useEffect(() => {
    let cancelled = false;
    let created: maplibregl.Map | null = null;
    ensureProtocol();
    loadBasemap().then((base) => {
      if (cancelled) return;
      created = createMap(base);
    });
    return () => {
      cancelled = true;
      created?.remove();
      mapRef.current = null;
    };
  }, []);

  function createMap(base: Basemap): maplibregl.Map {
    setBasemap(base.kind);
    const before = base.beforeId;
    const map = new maplibregl.Map({
      container: container.current!,
      style: base.style,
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
      if (map.getSource("world")) {
        loadWorld()
          .then((w) => (map.getSource("world") as GeoJSONSource | undefined)?.setData(w))
          .catch(() => {}); // the zoomed-out outline is decoration; the app works without it
      }

      map.addSource("hexes", { type: "geojson", data: EMPTY, attribution: OVERTURE_CREDIT });
      map.addSource("zones", { type: "geojson", data: EMPTY });
      map.addSource("areas", { type: "geojson", data: EMPTY });
      map.addSource("hover-area", { type: "geojson", data: EMPTY });
      map.addSource("cities", {
        type: "geojson",
        attribution: OVERTURE_CREDIT,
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

      // Match zones: soft fills under crisp outlines, the closest on top.
      map.addLayer(
        {
          id: "zone-fill",
          type: "fill",
          source: "zones",
          paint: {
            "fill-color": ["match", ["get", "tier"], "closest", ZONE.closest.fill, ZONE.similar.fill],
            "fill-opacity": ["match", ["get", "tier"], "closest", ZONE.closest.opacity, ZONE.similar.opacity],
          },
        },
        before,
      );
      // Every hexagon, invisible unless shaded or hovered: the hover and click target.
      map.addLayer(
        {
          id: "hex-fill",
          type: "fill",
          source: "hexes",
          minzoom: 8,
          paint: { "fill-color": "#257de0", "fill-opacity": 0 },
        },
        before,
      );
      map.addLayer(
        {
          id: "zone-line",
          type: "line",
          source: "zones",
          layout: { "line-join": "round" },
          paint: {
            "line-color": ["match", ["get", "tier"], "closest", ZONE.closest.line, ZONE.similar.line],
            "line-width": ["match", ["get", "tier"], "closest", 2, 1.25],
          },
        },
        before,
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
        before,
      );
      map.addLayer(
        {
          id: "hover-area",
          type: "line",
          source: "hover-area",
          paint: { "line-color": "#191919", "line-width": 1.5, "line-dasharray": [2, 2], "line-opacity": 0.7 },
        },
        before,
      );
      map.addLayer(
        {
          id: "area-halo",
          type: "line",
          source: "areas",
          paint: { "line-color": "#ffffff", "line-width": 5, "line-opacity": 0.85 },
        },
        before,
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
        before,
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
          "text-font": [base.font],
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
    return map;
  }

  // Hexagons: data, and how they are painted in each mode.
  const { city, scores, mode, zones } = props;
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    hovered.current = null;
    popup.current?.remove();
    (map.getSource("hexes") as GeoJSONSource).setData(city ? hexFeatures(city, scores) : EMPTY);
  }, [ready, city, scores]);

  const shading = mode === "results" && shadeAll;
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const hover = ["boolean", ["feature-state", "hover"], false];
    if (shading) {
      map.setPaintProperty("hex-fill", "fill-color", interpolate(SCORE_STOPS));
      map.setPaintProperty("hex-fill", "fill-opacity", interpolate(OPACITY_STOPS));
    } else {
      // Nothing painted until you point at it: the streets stay readable.
      map.setPaintProperty("hex-fill", "fill-color", "#257de0");
      map.setPaintProperty("hex-fill", "fill-opacity", ["case", hover, 0.22, 0]);
    }
    map.setLayoutProperty("zone-fill", "visibility", shading ? "none" : "visible");
  }, [ready, shading]);

  // Match zones.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    (map.getSource("zones") as GeoJSONSource).setData(mode === "results" && city && zones ? zoneFeatures(city, zones) : EMPTY);
  }, [ready, city, zones, mode]);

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
      <div ref={container} className="map" data-testid="map" data-ready={ready ? "1" : "0"} data-basemap={basemap ?? ""} />
      {props.legendTitle && mode === "results" && (
        <div className="legend" aria-label="Map legend">
          <div className="legend-title">{props.legendTitle}</div>
          {shadeAll ? (
            <>
              <div
                className="legend-bar"
                style={{ background: `linear-gradient(90deg, ${SCORE_STOPS.map(([, c]) => c).join(", ")})` }}
              />
              <div className="legend-ticks">
                <span>less</span>
                <span>more similar</span>
              </div>
            </>
          ) : (
            <ul className="legend-keys">
              <li>
                <span className="legend-swatch" style={{ background: ZONE.closest.swatch, borderColor: ZONE.closest.line }} />
                Closest match
              </li>
              <li>
                <span className="legend-swatch" style={{ background: ZONE.similar.swatch, borderColor: ZONE.similar.line }} />
                Also similar
              </li>
            </ul>
          )}
          <div className="legend-pins">
            <span className="pin pin-static">1</span> Top picks, numbered
          </div>
          <label className="legend-toggle" htmlFor={shadeId}>
            <input id={shadeId} type="checkbox" checked={shadeAll} onChange={(e) => setShadeAll(e.target.checked)} />
            Shade every area by score
          </label>
        </div>
      )}
      {mode === "pick" && city && (
        <div className="map-hint" role="status">
          Click any spot in {city.name} to compare it
        </div>
      )}
    </div>
  );
}
