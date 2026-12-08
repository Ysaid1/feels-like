"""Download the Overture slices each city is built from, once, into .cache/.

Each slice is a bbox-filtered, column-trimmed copy of one Overture feature
type, saved as Parquet. Later build steps read only these local files, so
iterating on the build never touches S3 again. Delete .cache/ (or pass
--force) to pull fresh data.

    python pipeline/fetch.py                 # all cities
    python pipeline/fetch.py lisbon tokyo    # some cities
"""

from __future__ import annotations

import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from cities import CITIES, CITY_BY_SLUG, City  # noqa: E402
from overture import CACHE_DIR, RELEASE, connect, theme_path  # noqa: E402

TRANSIT_CLASSES = (
    "bus_stop",
    "bus_station",
    "railway_station",
    "railway_halt",
    "subway_station",
    "tram_stop",
    "ferry_terminal",
)
PARK_CLASSES = ("national_park", "nature_reserve", "recreation_ground", "village_green", "dog_park", "garden")


def slice_queries(city: City) -> dict[str, str]:
    bb = city.bbox.sql()
    return {
        "places": f"""
            SELECT id, ST_X(geometry) AS lon, ST_Y(geometry) AS lat, confidence,
                   names.primary AS name, basic_category, operating_status,
                   (brand.names.primary IS NOT NULL OR brand.wikidata IS NOT NULL) AS branded,
                   websites[1] AS website
            FROM read_parquet('{theme_path("places", "place")}', hive_partitioning=1)
            WHERE {bb}""",
        "parks": f"""
            SELECT id, names.primary AS name, subtype, class, ST_AsWKB(geometry) AS wkb
            FROM read_parquet('{theme_path("base", "land_use")}', hive_partitioning=1)
            WHERE {bb} AND (subtype = 'park' OR class IN {PARK_CLASSES})
              AND ST_GeometryType(geometry) IN ('POLYGON', 'MULTIPOLYGON')""",
        "transit": f"""
            SELECT id, names.primary AS name, class, ST_X(ST_Centroid(geometry)) AS lon,
                   ST_Y(ST_Centroid(geometry)) AS lat
            FROM read_parquet('{theme_path("base", "infrastructure")}', hive_partitioning=1)
            WHERE {bb} AND subtype = 'transit' AND class IN {TRANSIT_CLASSES}""",
        # Named streets, one point per segment (its middle vertex, on the line).
        "streets": f"""
            SELECT names.primary AS name, class,
                   ST_X(ST_PointN(geometry, CAST((ST_NPoints(geometry) + 1) // 2 AS INTEGER))) AS lon,
                   ST_Y(ST_PointN(geometry, CAST((ST_NPoints(geometry) + 1) // 2 AS INTEGER))) AS lat
            FROM read_parquet('{theme_path("transportation", "segment")}', hive_partitioning=1)
            WHERE {bb} AND subtype = 'road' AND names.primary IS NOT NULL""",
        # Street addresses (house numbers), where Overture has them.
        "addresses": f"""
            SELECT street, number, ST_X(geometry) AS lon, ST_Y(geometry) AS lat
            FROM read_parquet('{theme_path("addresses", "address")}', hive_partitioning=1)
            WHERE {bb} AND street IS NOT NULL""",
        "hoods": f"""
            SELECT id, subtype, names.primary AS name, names.common['en'] AS name_en,
                   ST_X(geometry) AS lon, ST_Y(geometry) AS lat
            FROM read_parquet('{theme_path("divisions", "division")}', hive_partitioning=1)
            WHERE {bb} AND subtype IN ('neighborhood', 'macrohood', 'microhood')""",
    }


def cache_path(city: City, name: str) -> Path:
    return CACHE_DIR / RELEASE / city.slug / f"{name}.parquet"


def fetch_city(city: City, force: bool = False, con=None) -> dict[str, Path]:
    con = con or connect()
    out = {}
    for name, query in slice_queries(city).items():
        path = cache_path(city, name)
        out[name] = path
        if path.exists() and not force:
            continue
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp.parquet")
        t = time.time()
        con.sql(f"COPY ({query}) TO '{tmp}' (FORMAT parquet, COMPRESSION zstd)")
        tmp.rename(path)
        rows = con.sql(f"SELECT count(*) FROM '{path}'").fetchall()[0][0]
        print(f"  {city.slug:>14} {name:<8} {rows:>9,} rows  {time.time() - t:5.1f}s", flush=True)
    return out


def main(argv: list[str]) -> None:
    force = "--force" in argv
    slugs = [a for a in argv if not a.startswith("--")]
    cities = [CITY_BY_SLUG[s] for s in slugs] if slugs else CITIES
    con = connect()
    for city in cities:
        fetch_city(city, force=force, con=con)


if __name__ == "__main__":
    main(sys.argv[1:])
