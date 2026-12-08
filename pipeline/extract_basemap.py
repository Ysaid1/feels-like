"""Cut a small, self-hosted basemap for the app out of Overture's own tiles.

Overture publishes one PMTiles archive per theme for every release. Those are
"x-ray" tiles: every attribute of every feature, worldwide, ~560 GB in total.
We need a few hundred tiles over our 20 cities, and only the handful of
layers and attributes the map style draws.

For each z/x/y in the area this script:
  1. fetches the tile from each theme archive with HTTP range requests,
  2. drops the layers and attributes the map style never reads, working at
     the protobuf level, so geometry bytes are copied untouched,
  3. concatenates the pruned theme tiles into one tile (protobuf repeated
     fields append when messages are concatenated, so this is a valid MVT),
  4. writes everything into a single PMTiles archive the browser reads
     with range requests from the static host.

Run:  python pipeline/extract_basemap.py
"""

from __future__ import annotations

import argparse
import gzip
import math
import sys
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path

import requests
from mapbox_vector_tile.Mapbox import vector_tile_pb2
from pmtiles.tile import (
    Compression,
    TileType,
    deserialize_directory,
    deserialize_header,
    find_tile,
    zxy_to_tileid,
)
from pmtiles.writer import Writer

sys.path.insert(0, str(Path(__file__).resolve().parent))
from cities import CITIES  # noqa: E402
from overture import RELEASE, TILES_ROOT, WEB_PUBLIC, BBox  # noqa: E402

# theme -> {layer: [attributes to keep]}. Anything not listed is dropped.
# Buildings and natural land cover are left out on purpose: together they would
# be most of the bytes, and the app's hexagon overlay is what people look at.
KEEP: dict[str, dict[str, list[str]]] = {
    "base": {
        "water": ["subtype", "class"],
        "land_use": ["subtype", "class"],
    },
    "transportation": {
        "segment": ["subtype", "class"],
    },
    "divisions": {
        "division": ["subtype", "@name"],
    },
}

STREETS = {
    "motorway", "trunk", "primary", "secondary", "tertiary", "residential",
    "unclassified", "living_street", "pedestrian",
}
TINY_WATER = {"swimming_pool", "fountain", "reflecting_pool", "wastewater", "water_storage", "pond"}
GREEN_LAND_USE = {"park", "protected", "recreation", "golf", "cemetery", "campground"}

# Per layer, which features to keep, decided on their (string) attributes.
FEATURE_FILTER = {
    "division": lambda t: t.get("subtype") in {"neighborhood", "macrohood", "locality"},
    "segment": lambda t: (t.get("subtype") == "road" and t.get("class") in STREETS)
    or (t.get("subtype") == "rail" and t.get("class") == "standard_gauge"),
    "water": lambda t: t.get("class") not in TINY_WATER,
    "land_use": lambda t: t.get("subtype") in GREEN_LAND_USE,
}

MIN_ZOOM = 10
MAX_ZOOM = 13  # the map over-zooms beyond this; z13 street geometry is plenty


def lon_to_x(lon: float, z: int) -> int:
    return int((lon + 180.0) / 360.0 * (1 << z))


def lat_to_y(lat: float, z: int) -> int:
    r = math.radians(lat)
    return int((1.0 - math.asinh(math.tan(r)) / math.pi) / 2.0 * (1 << z))


def tiles_in(bbox: BBox, zmin: int, zmax: int) -> list[tuple[int, int, int]]:
    out = []
    for z in range(zmin, zmax + 1):
        for x in range(lon_to_x(bbox.west, z), lon_to_x(bbox.east, z) + 1):
            for y in range(lat_to_y(bbox.north, z), lat_to_y(bbox.south, z) + 1):
                out.append((z, x, y))
    return out


class RemoteArchive:
    """Minimal PMTiles v3 reader over HTTP range requests, with directory caching."""

    def __init__(self, url: str, session: requests.Session):
        self.url = url
        self.session = session
        first = self._get(0, 16384)
        self.header = deserialize_header(first[:127])
        self.root = deserialize_directory(
            first[self.header["root_offset"] : self.header["root_offset"] + self.header["root_length"]]
        )
        self._leaf = lru_cache(maxsize=256)(self._fetch_leaf)

    def _get(self, offset: int, length: int) -> bytes:
        for attempt in range(4):
            try:
                r = self.session.get(
                    self.url, headers={"Range": f"bytes={offset}-{offset + length - 1}"}, timeout=60
                )
                r.raise_for_status()
                return r.content
            except requests.RequestException:
                if attempt == 3:
                    raise
        raise AssertionError("unreachable")

    def _fetch_leaf(self, offset: int, length: int):
        return deserialize_directory(self._get(self.header["leaf_directory_offset"] + offset, length))

    def get(self, z: int, x: int, y: int) -> bytes | None:
        tile_id = zxy_to_tileid(z, x, y)
        directory = self.root
        for _ in range(4):
            entry = find_tile(directory, tile_id)
            if entry is None:
                return None
            if entry.run_length > 0:
                data = self._get(self.header["tile_data_offset"] + entry.offset, entry.length)
                if self.header["tile_compression"] == Compression.GZIP:
                    data = gzip.decompress(data)
                return data
            directory = self._leaf(entry.offset, entry.length)
        return None


def prune(tile_bytes: bytes, keep: dict[str, list[str]]) -> bytes:
    """Keep only the listed layers and attributes. Geometry is never decoded."""
    src = vector_tile_pb2.tile()
    src.ParseFromString(tile_bytes)
    dst = vector_tile_pb2.tile()
    for layer in src.layers:
        if layer.name not in keep:
            continue
        wanted = set(keep[layer.name])
        out = dst.layers.add()
        out.version = layer.version
        out.name = layer.name
        out.extent = layer.extent
        key_map: dict[int, int] = {}
        val_map: dict[int, int] = {}
        for i, key in enumerate(layer.keys):
            if key in wanted:
                key_map[i] = len(out.keys)
                out.keys.append(key)
        keep_feature = FEATURE_FILTER.get(layer.name)
        for feature in layer.features:
            if keep_feature is not None:
                attrs = {
                    layer.keys[k]: layer.values[v].string_value
                    for k, v in zip(feature.tags[0::2], feature.tags[1::2])
                }
                if not keep_feature(attrs):
                    continue
            f = out.features.add()
            f.type = feature.type
            f.geometry.extend(feature.geometry)
            tags = feature.tags
            for k, v in zip(tags[0::2], tags[1::2]):
                if k not in key_map:
                    continue
                if v not in val_map:
                    val_map[v] = len(out.values)
                    out.values.add().CopyFrom(layer.values[v])
                f.tags.extend((key_map[k], val_map[v]))
    return dst.SerializeToString()


def build(bboxes: list[BBox], out_path: Path, zmin: int = MIN_ZOOM, zmax: int = MAX_ZOOM, workers: int = 16) -> dict:
    session = requests.Session()
    adapter = requests.adapters.HTTPAdapter(pool_connections=workers, pool_maxsize=workers)
    session.mount("https://", adapter)
    archives = {theme: RemoteArchive(f"{TILES_ROOT}/{theme}.pmtiles", session) for theme in KEEP}
    coords = sorted({t for bbox in bboxes for t in tiles_in(bbox, zmin, zmax)})

    def fetch(zxy):
        parts = []
        for theme, archive in archives.items():
            raw = archive.get(*zxy)
            if raw:
                parts.append(prune(raw, KEEP[theme]))
        return zxy, b"".join(parts)

    with ThreadPoolExecutor(workers) as pool:
        results = list(pool.map(fetch, coords))

    results.sort(key=lambda r: zxy_to_tileid(*r[0]))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    stats = {"tiles": 0, "bytes": 0}
    with open(out_path, "wb") as f:
        writer = Writer(f)
        for zxy, data in results:
            if not data:
                continue
            blob = gzip.compress(data, mtime=0)
            writer.write_tile(zxy_to_tileid(*zxy), blob)
            stats["tiles"] += 1
            stats["bytes"] += len(blob)
        e7 = lambda v: int(round(v * 10_000_000))  # noqa: E731
        west = min(b.west for b in bboxes)
        south = min(b.south for b in bboxes)
        east = max(b.east for b in bboxes)
        north = max(b.north for b in bboxes)
        writer.finalize(
            {
                "tile_type": TileType.MVT,
                "tile_compression": Compression.GZIP,
                "min_lon_e7": e7(west),
                "min_lat_e7": e7(south),
                "max_lon_e7": e7(east),
                "max_lat_e7": e7(north),
                "center_zoom": zmin,
                "center_lon_e7": e7(bboxes[0].west),
                "center_lat_e7": e7(bboxes[0].south),
            },
            {
                "name": "Overture basemap extract",
                "attribution": "© OpenStreetMap contributors, Overture Maps Foundation",
                "description": f"Pruned extract of Overture {RELEASE} tiles",
                "vector_layers": [
                    {"id": layer, "fields": {k: "String" for k in fields}}
                    for theme in KEEP.values()
                    for layer, fields in theme.items()
                ],
            },
        )
    return stats


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", type=Path, default=WEB_PUBLIC / "data" / "basemap.pmtiles")
    ap.add_argument("--max-zoom", type=int, default=MAX_ZOOM)
    args = ap.parse_args()
    stats = build([c.bbox for c in CITIES], args.out, zmax=args.max_zoom)
    size = args.out.stat().st_size
    print(f"wrote {args.out} — {stats['tiles']} tiles, {size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
