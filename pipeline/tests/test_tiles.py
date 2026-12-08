"""Basemap and world-outline extraction, on hand-built tiles (no network)."""

import pytest
from mapbox_vector_tile.Mapbox import vector_tile_pb2

from extract_basemap import KEEP, lat_to_y, lon_to_x, prune, tiles_in
from extract_world import decode_rings, rings_to_polygons, simplify, tile_to_lonlat
from overture import BBox


def zigzag(n: int) -> int:
    return (n << 1) ^ (n >> 31)


def square(x0: int, y0: int, size: int, clockwise_in_tile: bool = True) -> list[int]:
    """MVT commands for a square ring: MoveTo, 3x LineTo, ClosePath."""
    pts = [(x0, y0), (x0 + size, y0), (x0 + size, y0 + size), (x0, y0 + size)]
    if not clockwise_in_tile:
        pts = [pts[0], *reversed(pts[1:])]
    cmds = [(1 << 3) | 1]  # MoveTo, count 1
    x = y = 0
    px, py = pts[0]
    cmds += [zigzag(px - x), zigzag(py - y)]
    x, y = px, py
    cmds.append((3 << 3) | 2)  # LineTo, count 3
    for px, py in pts[1:]:
        cmds += [zigzag(px - x), zigzag(py - y)]
        x, y = px, py
    cmds.append((1 << 3) | 7)  # ClosePath
    return cmds


def make_tile(layers: dict[str, list[dict[str, str]]]) -> bytes:
    t = vector_tile_pb2.tile()
    for name, features in layers.items():
        layer = t.layers.add()
        layer.version, layer.name, layer.extent = 2, name, 4096
        keys: list[str] = []
        values: list[str] = []
        for attrs in features:
            f = layer.features.add()
            f.type = 3
            f.geometry.extend(square(10, 10, 100))
            for k, v in attrs.items():
                if k not in keys:
                    keys.append(k)
                    layer.keys.append(k)
                if v not in values:
                    values.append(v)
                    layer.values.add().string_value = v
                f.tags.extend((keys.index(k), values.index(v)))
    return t.SerializeToString()


def read(tile_bytes: bytes) -> dict[str, list[dict[str, str]]]:
    t = vector_tile_pb2.tile()
    t.ParseFromString(tile_bytes)
    out = {}
    for layer in t.layers:
        out[layer.name] = [
            {layer.keys[k]: layer.values[v].string_value for k, v in zip(f.tags[0::2], f.tags[1::2])} for f in layer.features
        ]
    return out


def test_prune_drops_layers_attributes_and_features_but_not_geometry():
    raw = make_tile(
        {
            "segment": [
                {"subtype": "road", "class": "residential", "id": "a", "names": "Main St"},
                {"subtype": "road", "class": "footway", "id": "b"},  # not drawn: dropped
                {"subtype": "rail", "class": "standard_gauge", "id": "c"},
            ],
            "building": [{"id": "d", "height": "10"}],  # layer not kept
        }
    )
    pruned = prune(raw, KEEP["transportation"])
    data = read(pruned)
    assert list(data) == ["segment"]
    assert data["segment"] == [
        {"subtype": "road", "class": "residential"},
        {"subtype": "rail", "class": "standard_gauge"},
    ]
    t = vector_tile_pb2.tile()
    t.ParseFromString(pruned)
    assert list(t.layers[0].features[0].geometry) == square(10, 10, 100)
    assert len(pruned) < len(raw)


def test_pruned_theme_tiles_concatenate_into_one_valid_tile():
    a = prune(make_tile({"water": [{"subtype": "river", "class": "river"}]}), KEEP["base"])
    b = prune(make_tile({"division": [{"subtype": "neighborhood", "@name": "Soho", "id": "x"}]}), KEEP["divisions"])
    merged = read(a + b)
    assert merged == {"water": [{"subtype": "river", "class": "river"}], "division": [{"subtype": "neighborhood", "@name": "Soho"}]}


def test_tile_math():
    assert lon_to_x(-180, 3) == 0 and lon_to_x(179.99, 3) == 7
    assert lat_to_y(0.0001, 1) == 0 and lat_to_y(-0.0001, 1) == 1
    tiles = tiles_in(BBox(-0.2, 51.4, 0.0, 51.6), 10, 11)
    assert {z for z, _, _ in tiles} == {10, 11}
    assert len(tiles) == len(set(tiles))


def test_world_ring_decoding_and_orientation():
    # One exterior with one hole, as MVT encodes them, at zoom 0.
    geom = square(1000, 1000, 2000) + square(1500, 1500, 500, clockwise_in_tile=False)
    rings = decode_rings(geom, 4096)
    assert len(rings) == 2 and all(r[0] == r[-1] for r in rings)
    polys = rings_to_polygons(rings)
    assert len(polys) == 1 and len(polys[0].interiors) == 1


def test_tile_to_lonlat_corners():
    assert tile_to_lonlat(0, 0, 4096)[0] == -180
    assert tile_to_lonlat(2048, 2048, 4096) == pytest.approx((0, 0))
    assert tile_to_lonlat(4096, 4096, 4096)[1] == pytest.approx(-85.0511, abs=1e-3)


def test_simplify_drops_specks():
    from shapely.geometry import MultiPolygon, box

    geom = MultiPolygon([box(0, 0, 10, 10), box(20, 20, 20.1, 20.1)])
    out = simplify(geom)
    assert out.geom_type == "Polygon" and out.area == pytest.approx(100)
