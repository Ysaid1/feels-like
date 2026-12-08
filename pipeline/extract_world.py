"""A tiny world outline for the app's zoomed-out view, from Overture divisions.

The city basemap (extract_basemap.py) only covers our 20 cities at street
zooms. Zoomed out, the app shows the world with a dot per city; this script
gives that view its land shapes: the country land areas from the zoom-0 tile
of Overture's divisions archive, simplified and rounded into ~100 KB of GeoJSON.

Run:  python pipeline/extract_world.py
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import requests
import shapely
from mapbox_vector_tile.Mapbox import vector_tile_pb2
from shapely.geometry import MultiPolygon, Polygon, mapping

sys.path.insert(0, str(Path(__file__).resolve().parent))
from extract_basemap import RemoteArchive  # noqa: E402
from overture import TILES_ROOT, WEB_PUBLIC  # noqa: E402

SIMPLIFY_DEGREES = 0.15
MIN_AREA_DEG2 = 0.25  # drop islands smaller than ~2,500 km² at the equator
LAT_LIMIT = -60.0  # Antarctica adds bytes and nothing the app needs


def tile_to_lonlat(x: float, y: float, extent: int) -> tuple[float, float]:
    """Zoom-0 tile pixel -> lon/lat (web mercator)."""
    lon = x / extent * 360.0 - 180.0
    n = math.pi - 2.0 * math.pi * y / extent
    lat = math.degrees(math.atan(math.sinh(n)))
    return lon, lat


def decode_rings(geometry: list[int], extent: int) -> list[list[tuple[float, float]]]:
    """Decode MVT polygon commands into rings of lon/lat."""
    rings: list[list[tuple[float, float]]] = []
    ring: list[tuple[float, float]] = []
    x = y = 0
    i = 0
    while i < len(geometry):
        cmd, count = geometry[i] & 0x7, geometry[i] >> 3
        i += 1
        if cmd == 7:  # ClosePath
            if ring:
                ring.append(ring[0])
                rings.append(ring)
                ring = []
            continue
        for _ in range(count):
            dx, dy = geometry[i], geometry[i + 1]
            i += 2
            x += (dx >> 1) ^ -(dx & 1)
            y += (dy >> 1) ^ -(dy & 1)
            if cmd == 1 and ring:  # MoveTo starts a new ring
                rings.append(ring)
                ring = []
            ring.append(tile_to_lonlat(x, y, extent))
    if ring:
        rings.append(ring)
    return rings


def signed_area(ring: list[tuple[float, float]]) -> float:
    return sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(ring, ring[1:])) / 2


def rings_to_polygons(rings: list[list[tuple[float, float]]]) -> list[Polygon]:
    """MVT: each exterior ring is followed by its holes, and the two wind in
    opposite directions. Measured in lon/lat (y up), Overture's exteriors come
    out with a negative signed area."""
    polys: list[Polygon] = []
    shell = None
    holes: list = []
    for ring in rings:
        if len(ring) < 4:
            continue
        if signed_area(ring) < 0:  # exterior
            if shell is not None:
                polys.append(Polygon(shell, holes))
            shell, holes = ring, []
        elif shell is not None:
            holes.append(ring)
    if shell is not None:
        polys.append(Polygon(shell, holes))
    return polys


def country_land(tile_bytes: bytes) -> list[tuple[str, Polygon | MultiPolygon]]:
    tile = vector_tile_pb2.tile()
    tile.ParseFromString(tile_bytes)
    layer = next(lyr for lyr in tile.layers if lyr.name == "division_area")
    out = []
    for f in layer.features:
        attrs = {layer.keys[k]: layer.values[v] for k, v in zip(f.tags[0::2], f.tags[1::2])}
        subtype = attrs.get("subtype")
        cls = attrs.get("class")
        if subtype is None or cls is None:
            continue
        if subtype.string_value not in {"country", "dependency"} or cls.string_value != "land":
            continue
        name = attrs["@name"].string_value if "@name" in attrs else ""
        polys = rings_to_polygons(decode_rings(list(f.geometry), layer.extent))
        if polys:
            out.append((name, shapely.make_valid(MultiPolygon(polys))))
    return out


def simplify(geom, tolerance: float = SIMPLIFY_DEGREES, min_area: float = MIN_AREA_DEG2):
    parts = [g for g in getattr(geom, "geoms", [geom]) if g.geom_type == "Polygon"]
    kept = []
    for p in parts:
        if p.area < min_area or p.bounds[3] < LAT_LIMIT:
            continue
        s = p.simplify(tolerance, preserve_topology=True)
        if not s.is_empty and s.area >= min_area:
            kept.append(s)
    if not kept:
        return None
    return MultiPolygon(kept) if len(kept) > 1 else kept[0]


def round_coords(obj, nd: int = 2):
    if isinstance(obj, (list, tuple)):
        if obj and isinstance(obj[0], (int, float)):
            return [round(v, nd) for v in obj]
        return [round_coords(v, nd) for v in obj]
    return obj


def build(out_path: Path) -> int:
    archive = RemoteArchive(f"{TILES_ROOT}/divisions.pmtiles", requests.Session())
    raw = archive.get(0, 0, 0)
    if raw is None:
        raise RuntimeError("divisions archive has no zoom-0 tile")
    features = []
    for name, geom in country_land(raw):
        g = simplify(geom)
        if g is None:
            continue
        gj = mapping(g)
        features.append(
            {"type": "Feature", "properties": {"name": name}, "geometry": {"type": gj["type"], "coordinates": round_coords(gj["coordinates"])}}
        )
    text = json.dumps({"type": "FeatureCollection", "features": features}, separators=(",", ":"), ensure_ascii=False)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(text, encoding="utf-8")
    return len(features)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", type=Path, default=WEB_PUBLIC / "data" / "world.json")
    args = ap.parse_args()
    n = build(args.out)
    print(f"wrote {args.out} — {n} countries, {args.out.stat().st_size / 1e3:.0f} KB")


if __name__ == "__main__":
    main()
