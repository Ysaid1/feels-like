"""Turn each city's Overture slices into the compact files the app loads.

For every hexagon (H3, resolution 9: ~0.1 km², ~350 m across) we describe
"what's within about a 10-minute walk": everything in the hexagon and the
two rings around it (19 hexagons, ~2 km², a radius of roughly 600 m).

Per hexagon we store:
  - counts of street-level places in 16 groups (cafés, bars, galleries, …)
  - how busy it is, how independent its businesses are, and how well served
    by transit it is, each as a percentile *within its own city*
  - how much of it is park
  - a neighborhood name, and a handful of named example places

Percentiles are within-city on purpose: Overture's coverage differs between
countries, so "the busiest 10% of Lisbon" is comparable to "the busiest 10%
of Chicago" in a way raw counts are not.

    python pipeline/build_cities.py            # all cities
    python pipeline/build_cities.py lisbon     # one city
"""

from __future__ import annotations

import json
import math
import re
import sys
import unicodedata
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path

import duckdb
import h3
import shapely
from shapely.geometry import box

sys.path.insert(0, str(Path(__file__).resolve().parent))
from cities import CITIES, CITY_BY_SLUG, PICKS, City  # noqa: E402
from fetch import cache_path  # noqa: E402
from groups import GROUP_IDS, GROUPS, LODGING_CATEGORIES, NOTABLE_ORDER, group_of  # noqa: E402
from overture import RELEASE, WEB_PUBLIC  # noqa: E402

RES = 9
RINGS = 2
MIN_CONFIDENCE = 0.6
MIN_PLACES = 30  # street-level places within the walk radius to be comparable at all
DEDUPE_METERS = 40.0
OUT_DIR = WEB_PUBLIC / "data"


# ---------------------------------------------------------------- utilities


def meters(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    k = math.cos(math.radians((lat1 + lat2) / 2))
    return math.hypot((lon2 - lon1) * 111_320 * k, (lat2 - lat1) * 110_574)


def norm_name(name: str) -> str:
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "", s)


_REGISTRY = re.compile(r"\b(llc|inc|ltd|gmbh|corp|s\.?a\.?r\.?l|holdings?)\b\.?", re.I)
# Mis-filed offices and clinics: real places, but not what anyone means by "around here".
_NOT_A_HANGOUT = re.compile(
    r"\b(dental|dentist|clinic|medical|insurance|attorneys?|law (firm|office)|realty|real estate|plumbing|"
    r"consulting|accounting|tax service|storage|auto repair|locksmith)\b",
    re.I,
)


def looks_like_registry_name(name: str) -> bool:
    """Business-registry style names ('SAFEWAY #0667', 'ACME HOLDINGS LLC') and
    mis-filed offices ('Ravagnani Dental') make bad examples."""
    letters = [c for c in name if c.isalpha()]
    shouty = len(letters) > 4 and all(c.isupper() for c in letters if c.isascii())
    return shouty or "#" in name or bool(_REGISTRY.search(name)) or bool(_NOT_A_HANGOUT.search(name))


# ---------------------------------------------------------------- places

# Filed as lodging, but not somewhere a visitor can book a night.
_NOT_A_STAY = re.compile(
    r"\b(residence hall|dormitor(y|ies)|dorms?|student|apartments?|condos?|timeshare|shelter|senior living|retirement)\b",
    re.I,
)


def is_bookable_stay(name: str) -> bool:
    return not looks_like_registry_name(name) and not _NOT_A_STAY.search(name)


@dataclass
class Place:
    name: str
    group: int
    lon: float
    lat: float
    confidence: float
    branded: bool
    website: str | None
    category: str
    cell: str = ""


def load_places(city: City) -> list[Place]:
    rows = duckdb.sql(
        f"""SELECT name, basic_category, lon, lat, confidence, branded, website
            FROM '{cache_path(city, "places")}'
            WHERE confidence >= {MIN_CONFIDENCE}
              AND coalesce(operating_status, 'open') = 'open'
              AND name IS NOT NULL AND length(trim(name)) > 1"""
    ).fetchall()
    out = []
    for name, cat, lon, lat, conf, branded, website in rows:
        g = group_of(cat)
        if g is None or not city.bbox.contains(lon, lat):
            continue
        out.append(Place(name.strip(), g, lon, lat, conf, bool(branded), website, cat))
    return out


def dedupe(places: list[Place], radius_m: float = DEDUPE_METERS) -> list[Place]:
    """Overture conflates many sources but duplicates remain (the docs say so).
    Collapse same-name, same-group places within `radius_m`, keeping the most confident."""
    buckets: dict[tuple[str, int], list[Place]] = defaultdict(list)
    for p in places:
        buckets[(norm_name(p.name), p.group)].append(p)
    kept: list[Place] = []
    for bucket in buckets.values():
        bucket.sort(key=lambda p: -p.confidence)
        chosen: list[Place] = []
        for p in bucket:
            if all(meters(p.lon, p.lat, q.lon, q.lat) > radius_m for q in chosen):
                chosen.append(p)
        kept.extend(chosen)
    return kept


# ---------------------------------------------------------------- neighborhood names

_NOISE_SUFFIX = re.compile(
    r"(\b(estate|plaza|praça|praceta|largo|pátio|patio|mall|centre|center|building|tower|esplanade)s?|platz)$", re.I
)
_NOISE_PREFIX = re.compile(
    r"^(plaza|place|platz|piazza|piazzale|praça|praceta|largo|square|esplanade|patio|pátio|jardin|parc|parque|"
    r"passage|cour|rue|calle|via|viale|corso|allée|quai)\b",
    re.I,
)
_MICRO_NOISE = re.compile(r"\b(park|plaza|square|gardens?|green|court|place|walk|yard|village)$", re.I)
_CHOME = re.compile(r"[\s-]*\d+(\s*-?\s*chome)?$", re.I)
# "Square" names are usually a single square or a housing estate, except these
# well-known neighborhoods.
_SQUARE_OK = {
    "union square", "leicester square", "washington square", "madison square", "times square",
    "russell square", "sloane square", "soho square", "logan square", "inman square",
    "harvard square", "central square", "kendall square", "davis square", "porter square",
}
_PLATZ_OK = {"alexanderplatz", "potsdamer platz", "hermannplatz", "rosenthaler platz", "wittenbergplatz"}
_ADMIN = re.compile(
    r"(community (board|district)|historic district|borough of|city of westminster|\bward\b|arrondissement$|district \d)",
    re.I,
)
# Single buildings and housing blocks ("Ada Kennedy Court", "Bishop's Mansions"),
# except real neighborhoods that happen to end that way.
_BUILDING = re.compile(r"\b(court|house|mansions|buildings|flats|apartments|towers?)$", re.I)
_BUILDING_OK = {"earls court", "earl's court", "hampton court", "somers town"}
# Borough-sized names describe too much to be useful as an area label.
_TOO_BROAD = {"manhattan", "brooklyn", "queens", "the bronx", "bronx", "staten island"}


def clean_hood_name(name: str | None, name_en: str | None, subtype: str) -> str | None:
    raw = name_en or name
    if not raw:
        return None
    s = _CHOME.sub("", raw.strip())  # Tokyo: 'Koenji-minami 2' -> 'Koenji-minami'
    s = re.sub(r"\s+", " ", s).strip(" -,")
    low = s.lower()
    if len(s) < 3 or len(s) > 36 or s[0].isdigit() or low in _TOO_BROAD:
        return None
    if (_NOISE_SUFFIX.search(s) and low not in _PLATZ_OK) or _NOISE_PREFIX.search(s) or _ADMIN.search(s):
        return None
    if low.endswith("square") and low not in _SQUARE_OK:
        return None
    if _BUILDING.search(s) and low not in _BUILDING_OK:
        return None
    if subtype == "microhood" and _MICRO_NOISE.search(s):
        return None
    return s


@dataclass
class Hood:
    name: str
    subtype: str
    lon: float
    lat: float


HOOD_WEIGHT = {"macrohood": 1.5, "neighborhood": 1.0, "microhood": 0.75}
HOOD_MAX_M = 1600.0


def load_hoods(city: City) -> list[Hood]:
    rows = duckdb.sql(f"SELECT name, name_en, subtype, lon, lat FROM '{cache_path(city, 'hoods')}'").fetchall()
    out = []
    for name, name_en, subtype, lon, lat in rows:
        clean = clean_hood_name(name, name_en, subtype)
        if clean and city.bbox.contains(lon, lat):
            out.append(Hood(clean, subtype, lon, lat))
    return out


HOOD_FALLBACK_M = 5000.0


def label_for(lon: float, lat: float, hoods: list[Hood]) -> str | None:
    """Best nearby neighborhood name. Districts (macrohoods) win over closer but
    smaller neighborhoods; if nothing is close, fall back to 'Near <nearest>'."""
    best, best_score = None, float("inf")
    nearest, nearest_d = None, float("inf")
    for h in hoods:
        d = meters(lon, lat, h.lon, h.lat)
        if d < nearest_d:
            nearest, nearest_d = h.name, d
        if d > HOOD_MAX_M:
            continue
        score = d / HOOD_WEIGHT.get(h.subtype, 1.0)
        if score < best_score:
            best, best_score = h.name, score
    if best is None and nearest is not None and nearest_d <= HOOD_FALLBACK_M:
        return f"Near {nearest}"
    return best


def searchable_hoods(hoods: list[Hood]) -> list[tuple[str, float, float]]:
    """One entry per distinct name (Tokyo's numbered blocks collapse into one area)."""
    by_name: dict[str, list[Hood]] = defaultdict(list)
    for h in hoods:
        by_name[h.name].append(h)
    out = []
    for name, hs in by_name.items():
        out.append((name, sum(h.lon for h in hs) / len(hs), sum(h.lat for h in hs) / len(hs)))
    return sorted(out)


# ---------------------------------------------------------------- parks and transit


def green_cells(city: City) -> dict[str, float]:
    """Share (0..1) of each res-9 hexagon covered by parks, via res-10 children."""
    rows = duckdb.sql(f"SELECT wkb FROM '{cache_path(city, 'parks')}'").fetchall()
    frame = box(city.bbox.west, city.bbox.south, city.bbox.east, city.bbox.north)
    children: set[str] = set()
    for (wkb,) in rows:
        geom = shapely.from_wkb(bytes(wkb))
        if not geom.is_valid:
            geom = geom.buffer(0)
        geom = geom.intersection(frame)
        if geom.is_empty:
            continue
        polys = [geom] if geom.geom_type == "Polygon" else [g for g in getattr(geom, "geoms", []) if g.geom_type == "Polygon"]
        for poly in polys:
            try:
                children.update(h3.geo_to_cells(poly.__geo_interface__, RES + 1))
            except Exception:  # degenerate slivers
                continue
    share: dict[str, float] = defaultdict(float)
    for c in children:
        share[h3.cell_to_parent(c, RES)] += 1 / 7
    return {k: min(1.0, v) for k, v in share.items()}


def transit_counts(city: City) -> dict[str, int]:
    """Stops per hexagon. Named stops within 80 m of each other (the two sides of
    a street, several platforms of one station) count once."""
    rows = duckdb.sql(f"SELECT name, lon, lat FROM '{cache_path(city, 'transit')}'").fetchall()
    seen: dict[str, list[tuple[float, float]]] = defaultdict(list)
    counts: dict[str, int] = defaultdict(int)
    for name, lon, lat in rows:
        if not city.bbox.contains(lon, lat):
            continue
        if name:
            key = norm_name(name)
            if any(meters(lon, lat, x, y) < 80 for x, y in seen[key]):
                continue
            seen[key].append((lon, lat))
        counts[h3.latlng_to_cell(lat, lon, RES)] += 1
    return counts


# ---------------------------------------------------------------- per-city build


def percentile_ranks(values: list[float]) -> list[float]:
    """Rank-based percentile in [0, 1]; ties share the average rank."""
    n = len(values)
    if n == 1:
        return [0.5]
    order = sorted(range(n), key=lambda i: values[i])
    ranks = [0.0] * n
    i = 0
    while i < n:
        j = i
        while j + 1 < n and values[order[j + 1]] == values[order[i]]:
            j += 1
        avg = (i + j) / 2
        for k in range(i, j + 1):
            ranks[order[k]] = avg / (n - 1)
        i = j + 1
    return ranks


def pick_notable(candidates: list[Place], limit: int = 5) -> list[Place]:
    priority = {GROUP_IDS.index(g): i for i, g in enumerate(NOTABLE_ORDER)}
    usable = [p for p in candidates if p.group in priority and not looks_like_registry_name(p.name)]
    usable.sort(key=lambda p: (p.branded, priority[p.group], -p.confidence, p.name))
    chosen: list[Place] = []
    used_groups: set[int] = set()
    for p in usable:  # first pass: one per group
        if p.group not in used_groups:
            chosen.append(p)
            used_groups.add(p.group)
        if len(chosen) == limit:
            return chosen
    for p in usable:  # second pass: fill up
        if p not in chosen:
            chosen.append(p)
        if len(chosen) == limit:
            break
    return chosen


@dataclass
class CityBuild:
    data: dict
    hoods: list[tuple[str, float, float]]
    stats: dict = field(default_factory=dict)


def build_city(city: City) -> CityBuild:
    places = dedupe(load_places(city))
    by_cell: dict[str, list[Place]] = defaultdict(list)
    for p in places:
        p.cell = h3.latlng_to_cell(p.lat, p.lon, RES)
        by_cell[p.cell].append(p)

    green = green_cells(city)
    transit = transit_counts(city)
    hoods = load_hoods(city)
    n_groups = len(GROUPS)

    cell_counts = {}
    for cell, ps in by_cell.items():
        counts = [0] * n_groups
        branded = 0
        for p in ps:
            counts[p.group] += 1
            branded += p.branded
        cell_counts[cell] = (counts, branded)

    candidates = set()
    for cell in by_cell:
        candidates.update(h3.grid_disk(cell, RINGS))

    rows = []
    for cell in sorted(candidates):
        lat, lon = h3.cell_to_latlng(cell)
        if not city.bbox.contains(lon, lat):
            continue
        disk = h3.grid_disk(cell, RINGS)
        counts = [0] * n_groups
        branded = 0
        stops = 0
        green_sum = 0.0
        for n in disk:
            c = cell_counts.get(n)
            if c:
                for i, v in enumerate(c[0]):
                    counts[i] += v
                branded += c[1]
            stops += transit.get(n, 0)
            green_sum += green.get(n, 0.0)
        total = sum(counts)
        if total < MIN_PLACES:
            continue
        rows.append(
            {
                "cell": cell,
                "lon": lon,
                "lat": lat,
                "counts": counts,
                "total": total,
                "indie": 1 - branded / total,
                "stops": stops,
                "green": green_sum / len(disk),
            }
        )

    if not rows:
        raise RuntimeError(f"{city.slug}: no comparable cells — check the fetch")

    busy = percentile_ranks([r["total"] for r in rows])
    indie = percentile_ranks([r["indie"] for r in rows])
    stops = percentile_ranks([r["stops"] for r in rows])

    # Example places: from the hexagon itself, topped up from its first ring.
    place_index: dict[int, int] = {}
    place_rows: list[Place] = []
    notable_flat: list[int] = []
    notable_off = [0]
    labels: list[str] = []
    label_idx: dict[str, int] = {}
    cell_label: list[int] = []
    for r in rows:
        own = by_cell.get(r["cell"], [])
        pool = list(own)
        if len(pool) < 4:
            for n in h3.grid_ring(r["cell"], 1):
                pool.extend(by_cell.get(n, []))
        for p in pick_notable(pool):
            key = id(p)
            if key not in place_index:
                place_index[key] = len(place_rows)
                place_rows.append(p)
            notable_flat.append(place_index[key])
        notable_off.append(len(notable_flat))

        name = label_for(r["lon"], r["lat"], hoods)
        if name is None:
            cell_label.append(-1)
        else:
            if name not in label_idx:
                label_idx[name] = len(labels)
                labels.append(name)
            cell_label.append(label_idx[name])

    lodging = [p for p in places if p.category in LODGING_CATEGORIES and is_bookable_stay(p.name)]
    lodging.sort(key=lambda p: (p.lat, p.lon))

    def r5(x: float) -> float:
        return round(x, 5)

    data = {
        "slug": city.slug,
        "name": city.name,
        "country": city.country,
        "release": RELEASE,
        "groups": GROUP_IDS,
        "cells": [r["cell"] for r in rows],
        # per cell: 16 group counts, then busy/indie/transit percentiles and park share (0..100)
        "features": [
            v
            for i, r in enumerate(rows)
            for v in (
                *r["counts"],
                round(busy[i] * 100),
                round(indie[i] * 100),
                round(stops[i] * 100),
                round(r["green"] * 100),
            )
        ],
        "label": cell_label,
        "labels": labels,
        "notable": {"offsets": notable_off, "places": notable_flat},
        "places": {
            "name": [p.name for p in place_rows],
            "group": [p.group for p in place_rows],
            "lon": [r5(p.lon) for p in place_rows],
            "lat": [r5(p.lat) for p in place_rows],
        },
        "lodging": {
            "name": [p.name for p in lodging],
            "lon": [r5(p.lon) for p in lodging],
            "lat": [r5(p.lat) for p in lodging],
            "website": [p.website or "" for p in lodging],
        },
    }
    stats = {
        "places": len(places),
        "cells": len(rows),
        "labelled": sum(1 for x in cell_label if x >= 0),
        "lodging": len(lodging),
        "transit_stops": sum(transit.values()),
        "park_cells": len(green),
    }
    return CityBuild(data, searchable_hoods(hoods), stats)


def write_json(path: Path, obj) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    path.write_text(text, encoding="utf-8")
    return len(text.encode())


def main(argv: list[str]) -> None:
    slugs = [a for a in argv if not a.startswith("--")]
    cities = [CITY_BY_SLUG[s] for s in slugs] if slugs else CITIES
    index_path = OUT_DIR / "index.json"
    index = json.loads(index_path.read_text()) if index_path.exists() and slugs else {"cities": {}, "hoods": {}}

    share_sums = [0.0] * len(GROUPS)
    share_n = 0
    for city in cities:
        built = build_city(city)
        size = write_json(OUT_DIR / "cities" / f"{city.slug}.json", built.data)
        f = built.data["features"]
        width = len(GROUPS) + 4
        for i in range(len(built.data["cells"])):
            row = f[i * width : i * width + len(GROUPS)]
            total = sum(row)
            for g in range(len(GROUPS)):
                share_sums[g] += row[g] / total
            share_n += 1
        index["cities"][city.slug] = {
            "name": city.name,
            "country": city.country,
            "bbox": [city.bbox.west, city.bbox.south, city.bbox.east, city.bbox.north],
            "stats": built.stats,
            "bytes": size,
        }
        index["hoods"][city.slug] = [[n, round(lon, 5), round(lat, 5)] for n, lon, lat in built.hoods]
        s = built.stats
        print(
            f"  {city.slug:>14}: {s['places']:>7,} places  {s['cells']:>6,} hexagons "
            f"({s['labelled'] / max(1, s['cells']):.0%} named)  {s['lodging']:>5,} stays  {size / 1e6:5.2f} MB",
            flush=True,
        )

    if not slugs:
        # Average share of each group across every comparable hexagon, all cities pooled.
        # The app explains matches relative to this ("twice the usual number of cafés").
        index["baseline"] = [round(v / share_n, 5) for v in share_sums]
    index["release"] = RELEASE
    index["groups"] = [{"id": gid, "label": label} for gid, label, _ in GROUPS]
    index["picks"] = [{"city": c, "name": n, "lon": lon, "lat": lat} for c, n, lon, lat in PICKS]
    index["order"] = [c.slug for c in CITIES]
    write_json(index_path, index)


if __name__ == "__main__":
    main(sys.argv[1:])
