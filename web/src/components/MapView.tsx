import maplibregl, { type GeoJSONSource, type MapGeoJSONFeature } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Protocol } from "pmtiles";
import { useEffect, useRef, useState } from "react";
import { placeFeatures, placeKeyOf, type MapPlace } from "../lib/around";
import { OTHER_PLACE, ZONE } from "../lib/colors";
import { loadWorld } from "../lib/data";
import { distanceKm } from "../lib/fingerprint";
import { bboxBounds, flightMs, FLY_KM, hexFeatures, walkArea, zoneFeatures } from "../lib/geo";
import { placeLabels, type PinLabel } from "../lib/pins";
import { CITY_ZOOM, loadBasemap, type Basemap } from "../lib/style";
import type { CityData, IndexData } from "../lib/types";
import type { Zones } from "../lib/zones";
import { InsetMap, type InsetView } from "./InsetMap";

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
  /** A numbered match, the spot the user clicked, a place being checked, or the exact point searched for. */
  kind: "match" | "own" | "check" | "home";
  n: string;
  center: [number, number];
  /** What a screen reader hears, and the tooltip. */
  label: string;
  /** The name and score shown beside the pin, when there's room. */
  tag: string;
  selected: boolean;
}

/** One entry of the places key: what the original area is known for, and its dot color. */
export interface PlaceKey {
  label: string;
  color: string;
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
  /** Places and places to stay around the open match. */
  places: MapPlace[];
  /** The colors of the keyed places, for the legend. */
  placeKey: PlaceKey[];
  /** A place to emphasize (hovered in a card), as `name|lon`. */
  highlight: string | null;
  /** The original neighborhood, shown in a corner at the same scale. */
  inset: InsetView | null;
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

const PIN_CLASS: Record<MapMarker["kind"], string> = { match: "", own: " pin-own", check: " pin-check", home: " pin-home" };

const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
const wideScreen = () => window.matchMedia?.("(min-width: 861px)").matches ?? true;

/** A bed in a white rounded square, drawn once: the map's mark for places to stay. */
function hotelIcon(): ImageData {
  const s = 2;
  const size = 18 * s;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const g = canvas.getContext("2d")!;
  const r = 4 * s;
  const [x, y, w, h] = [1.5 * s, 1.5 * s, 15 * s, 15 * s];
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
  g.fillStyle = "#ffffff";
  g.fill();
  g.lineWidth = 1.5 * s;
  g.strokeStyle = "#191919";
  g.stroke();
  g.fillStyle = "#191919";
  g.fillRect(4.5 * s, 5 * s, 1.6 * s, 8.5 * s); // headboard
  g.fillRect(4.5 * s, 10.2 * s, 9 * s, 1.8 * s); // mattress
  g.fillRect(11.9 * s, 10.2 * s, 1.6 * s, 3.3 * s); // foot
  g.beginPath();
  g.arc(7.9 * s, 8.4 * s, 1.5 * s, 0, Math.PI * 2); // pillow
  g.fill();
  return g.getImageData(0, 0, size, size);
}

export function MapView(props: MapViewProps) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const latest = useRef(props);
  latest.current = props;
  const hovered = useRef<number | null>(null);
  const popup = useRef<maplibregl.Popup | null>(null);
  const markerObjs = useRef<{ id: string; marker: maplibregl.Marker; el: HTMLElement }[]>([]);
  const placePopup = useRef<maplibregl.Popup | null>(null);
  const hoveredPlace = useRef<number | null>(null);
  const [base, setBase] = useState<Basemap | null>(null);
  const basemap = base?.kind ?? null;
  /** The main map's zoom and center latitude, for the same-scale inset. */
  const [view, setView] = useState<{ zoom: number; lat: number } | null>(null);
  const [wide, setWide] = useState(wideScreen);
  const [flying, setFlying] = useState(false);
  const [insetOpen, setInsetOpen] = useState(true);
  const flight = useRef(0);
  const pendingCamera = useRef<Camera | null>(null);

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

  // The inset only on screens wide enough to spare the room.
  useEffect(() => {
    const mq = window.matchMedia?.("(min-width: 861px)");
    if (!mq) return;
    const on = () => setWide(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  function createMap(base: Basemap): maplibregl.Map {
    setBase(base);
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
    placePopup.current = new maplibregl.Popup({ closeButton: true, closeOnClick: true, offset: 10, className: "map-tip map-place", maxWidth: "260px" });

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
      map.addSource("places", { type: "geojson", data: EMPTY, attribution: OVERTURE_CREDIT });
      map.addImage("hotel", hotelIcon(), { pixelRatio: 2 });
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
      // Every hexagon, the hover and click target. Nothing is painted until you
      // point at one, so the streets stay readable.
      map.addLayer(
        {
          id: "hex-fill",
          type: "fill",
          source: "hexes",
          minzoom: 8,
          paint: {
            "fill-color": "#257de0",
            "fill-opacity": ["case", ["boolean", ["feature-state", "hover"], false], 0.22, 0],
          },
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
      // What's around the open match: every example place as a dot, the ones
      // behind what the original is known for in their key color, on top;
      // places to stay as a bed icon. Above the street names, so none hides.
      map.addLayer({
        id: "place-dots",
        type: "circle",
        source: "places",
        minzoom: 11,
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
          "circle-stroke-color": ["case", ["boolean", ["feature-state", "hover"], false], "#191919", "#ffffff"],
          "circle-stroke-width": ["case", ["boolean", ["feature-state", "hover"], false], 2.5, 1.25],
        },
      });
      map.addLayer({
        id: "place-hotels",
        type: "symbol",
        source: "places",
        minzoom: 12.5,
        filter: ["get", "hotel"],
        layout: {
          "icon-image": "hotel",
          "icon-size": ["interpolate", ["linear"], ["zoom"], 12.5, 0.6, 14, 0.85, 16, 1.1],
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
        },
        paint: { "icon-opacity": ["case", ["boolean", ["feature-state", "hover"], false], 1, 0.92] },
      });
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

      const setPlaceHover = (id: number | null) => {
        if (hoveredPlace.current !== null && hoveredPlace.current !== id) {
          map.setFeatureState({ source: "places", id: hoveredPlace.current }, { hover: false });
        }
        hoveredPlace.current = id;
        if (id !== null) map.setFeatureState({ source: "places", id }, { hover: true });
      };
      const PLACE_LAYERS = ["place-dots", "place-hotels"];
      const placeAt = (point: maplibregl.PointLike) =>
        map.getLayer("place-dots") ? (map.queryRenderedFeatures(point, { layers: PLACE_LAYERS })[0] as MapGeoJSONFeature | undefined) : undefined;

      // One handler, so a place under the pointer wins over the hexagon under it.
      map.on("mousemove", (e) => {
        const place = placeAt(e.point);
        if (place) {
          if (hovered.current !== null) setHover(null);
          setPlaceHover(Number(place.id));
          map.getCanvas().style.cursor = "pointer";
          popup.current?.setLngLat(e.lngLat).setText(`${place.properties.name} · ${place.properties.kind}`).addTo(map);
          return;
        }
        if (hoveredPlace.current !== null) {
          setPlaceHover(null);
          popup.current?.remove();
          map.getCanvas().style.cursor = "";
        }
        const hex = map.getLayer("hex-fill") ? (map.queryRenderedFeatures(e.point, { layers: ["hex-fill"] })[0] as MapGeoJSONFeature | undefined) : undefined;
        const i = hex ? Number(hex.id) : null;
        if (i !== hovered.current) setHover(i, e.lngLat);
        else if (i !== null) popup.current?.setLngLat(e.lngLat);
      });
      map.getCanvas().addEventListener("mouseleave", () => {
        setHover(null);
        setPlaceHover(null);
      });
      map.on("mouseenter", "city-hit", () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", "city-hit", () => (map.getCanvas().style.cursor = ""));

      map.on("click", (e) => {
        const place = placeAt(e.point);
        if (place) {
          const { name, kind, url } = place.properties as { name: string; kind: string; url: string };
          const box = document.createElement("div");
          const title = document.createElement("strong");
          title.textContent = name;
          const sub = document.createElement("div");
          sub.className = "map-place-kind";
          sub.textContent = kind;
          const link = document.createElement("a");
          link.href = url;
          link.target = "_blank";
          link.rel = "noreferrer";
          link.textContent = kind === "hotel" ? "See this place ↗" : "Open in Google Maps ↗";
          box.append(title, sub, link);
          popup.current?.remove();
          placePopup.current?.setLngLat((place.geometry as GeoJSON.Point).coordinates as [number, number]).setDOMContent(box).addTo(map);
          return;
        }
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

      // Keep pin labels clear of each other, and the inset at the same scale.
      let frame = 0;
      map.on("move", () => {
        if (frame) return;
        frame = requestAnimationFrame(() => {
          frame = 0;
          layoutPins();
          setView({ zoom: map.getZoom(), lat: map.getCenter().lat });
        });
      });
      setView({ zoom: map.getZoom(), lat: map.getCenter().lat });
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

  // Places around the open match.
  const placesKey = props.places.map(placeKeyOf).join("\n") + props.places.map((p) => p.color).join();
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    hoveredPlace.current = null;
    placePopup.current?.remove();
    (map.getSource("places") as GeoJSONSource).setData(mode === "results" ? placeFeatures(latest.current.places) : EMPTY);
  }, [ready, placesKey, mode]);

  // A place pointed at in a card lights up on the map, with its name beside it.
  const { highlight } = props;
  const namedFromCard = useRef(false);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const id = highlight ? latest.current.places.findIndex((p) => placeKeyOf(p) === highlight) : -1;
    if (hoveredPlace.current !== null) map.setFeatureState({ source: "places", id: hoveredPlace.current }, { hover: false });
    hoveredPlace.current = id >= 0 ? id : null;
    const place = id >= 0 ? latest.current.places[id] : null;
    if (place) {
      map.setFeatureState({ source: "places", id }, { hover: true });
      popup.current?.setLngLat([place.lon, place.lat]).setText(`${place.name} · ${place.kind}`).addTo(map);
    } else if (namedFromCard.current) {
      popup.current?.remove();
    }
    namedFromCard.current = place !== null;
  }, [ready, highlight, placesKey]);

  // Numbered markers for the best matches, each with its name and score.
  const markersKey = JSON.stringify(props.markers);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    for (const m of markerObjs.current) m.marker.remove();
    markerObjs.current = latest.current.markers.map((m) => {
      const el = document.createElement("button");
      el.type = "button";
      el.className = `pin pin-marker${PIN_CLASS[m.kind]}${m.selected ? " pin-selected" : ""}`;
      el.dataset.kind = m.kind;
      el.textContent = m.n;
      el.setAttribute("aria-label", m.label);
      el.title = m.label;
      const tag = document.createElement("span");
      tag.className = "pin-tag";
      tag.setAttribute("aria-hidden", "true");
      tag.textContent = m.tag;
      el.append(tag);
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        latest.current.onMarkerClick(m.id);
      });
      const marker = new maplibregl.Marker({ element: el }).setLngLat(m.center).addTo(map);
      return { id: m.id, marker, el };
    });
    layoutPins();
  }, [ready, markersKey]);

  /** Put each pin's label where it fits: the open match first, then 1, 2, 3. */
  function layoutPins() {
    const map = mapRef.current;
    if (!map) return;
    const canvas = map.getCanvas();
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const order = [...markerObjs.current].sort((a, b) => Number(b.el.classList.contains("pin-selected")) - Number(a.el.classList.contains("pin-selected")));
    const pins: PinLabel[] = order.map(({ id, marker, el }) => {
      const p = map.project(marker.getLngLat());
      const tag = el.querySelector<HTMLElement>(".pin-tag")!;
      return { id, x: p.x, y: p.y, w: tag.offsetWidth, h: tag.offsetHeight };
    });
    const sides = placeLabels(pins, { w, h });
    for (const { id, el } of markerObjs.current) el.dataset.tag = sides[id];
  }

  // Camera moves, once per distinct request. A long move from one city to
  // another flies over the globe; anything asked for mid-flight waits for it.
  const cameraKey = props.camera?.key;
  useEffect(() => {
    const map = mapRef.current;
    const cam = latest.current.camera;
    if (!ready || !map || !cam) return;
    moveCamera(map, cam);
  }, [ready, cameraKey]);

  function moveCamera(map: maplibregl.Map, cam: Camera) {
    const animate = !reducedMotion();
    const target =
      cam.kind === "bounds"
        ? map.cameraForBounds(bboxBounds(cam.bounds), { padding: 40, maxZoom: cam.maxZoom ?? 14 })
        : cam.kind === "point"
          ? { center: cam.center, zoom: cam.zoom }
          : null;
    const from = map.getCenter();
    const to = target?.center ? maplibregl.LngLat.convert(target.center) : null;
    const km = to ? distanceKm([from.lng, from.lat], [to.lng, to.lat]) : 0;
    if (flight.current && to && km < FLY_KM) {
      // Close to where the flight is heading: wait for it to land.
      pendingCamera.current = cam;
      return;
    }
    if (animate && to && target?.zoom !== undefined && km >= FLY_KM && map.getZoom() >= 8) {
      flyOver(map, to, target.zoom, km);
      return;
    }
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
  }

  function flyOver(map: maplibregl.Map, to: maplibregl.LngLat, zoom: number, km: number) {
    const id = ++flight.current;
    pendingCamera.current = null;
    map.setProjection({ type: "globe" });
    setFlying(true);
    map.flyTo({ center: to, zoom, duration: flightMs(km), curve: 1.6, essential: false });
    // Registered after flyTo: interrupting an earlier flight ends that one, not this.
    map.once("moveend", () => {
      if (id !== flight.current) return; // a newer flight took over
      flight.current = 0;
      map.setProjection({ type: "mercator" });
      setFlying(false);
      const next = pendingCamera.current;
      pendingCamera.current = null;
      if (next) moveCamera(map, next);
    });
  }


  return (
    <div className="map-wrap">
      <div
        ref={container}
        className="map"
        data-testid="map"
        data-ready={ready ? "1" : "0"}
        data-basemap={basemap ?? ""}
        data-flying={flying ? "1" : "0"}
        data-places={mode === "results" ? props.places.filter((p) => !p.hotel).length : 0}
        data-stays={mode === "results" ? props.places.filter((p) => p.hotel).length : 0}
        data-zoom={view ? view.zoom.toFixed(3) : ""}
        data-lat={view ? view.lat.toFixed(4) : ""}
      />
      {mode === "results" && props.inset && base && view && wide && !flying && (
        <InsetMap
          base={base}
          view={props.inset}
          mainZoom={view.zoom}
          mainLat={view.lat}
          open={insetOpen}
          onToggle={() => setInsetOpen((o) => !o)}
        />
      )}
      {props.legendTitle && mode === "results" && (
        <div className="legend" aria-label="Map legend">
          <div className="legend-title">{props.legendTitle}</div>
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
          <div className="legend-pins">
            <span className="pin pin-static">1</span> Top picks, numbered
          </div>
          {props.markers.some((m) => m.kind === "check") && (
            <div className="legend-pins">
              <span className="pin pin-static pin-check">A</span> Places you're checking
            </div>
          )}
          {props.places.length > 0 && (
            <div className="legend-places">
              <div className="legend-sub">Around the open match</div>
              <ul className="legend-dots">
                {props.placeKey.map((k) => (
                  <li key={k.label}>
                    <span className="dot" style={{ background: k.color }} aria-hidden="true" />
                    {k.label}
                  </li>
                ))}
                <li>
                  <span className="dot dot-other" aria-hidden="true" />
                  {props.placeKey.length ? "Other places" : "Places"}
                </li>
                <li>
                  <span className="bed" aria-hidden="true" />
                  Places to stay
                </li>
              </ul>
            </div>
          )}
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
