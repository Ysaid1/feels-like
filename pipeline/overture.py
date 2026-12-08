"""Shared settings and helpers for every extraction script.

Everything that pins *what* we extract lives here, so a reviewer can see in
one place which Overture release and which area the app was built from.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

# Pinned on purpose. Overture ships monthly and the quarterly releases carry
# breaking schema changes (2026-12-16.0 is one), so "latest" is not reproducible.
RELEASE = "2026-11-18.0"

S3_ROOT = f"s3://overturemaps-us-west-2/release/{RELEASE}"
TILES_ROOT = f"https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/{RELEASE}"

REPO_ROOT = Path(__file__).resolve().parent.parent
WEB_PUBLIC = REPO_ROOT / "web" / "public"
CACHE_DIR = Path(os.environ.get("OVERTURE_CACHE", REPO_ROOT / ".cache"))


@dataclass(frozen=True)
class BBox:
    west: float
    south: float
    east: float
    north: float

    def sql(self) -> str:
        """Predicate that lets DuckDB prune row groups on Overture's bbox column."""
        return (
            f"bbox.xmin <= {self.east} AND bbox.xmax >= {self.west} "
            f"AND bbox.ymin <= {self.north} AND bbox.ymax >= {self.south}"
        )

    def contains(self, lon: float, lat: float) -> bool:
        return self.west <= lon <= self.east and self.south <= lat <= self.north


def connect():
    """A DuckDB connection that reads Overture's public bucket anonymously."""
    import duckdb

    con = duckdb.connect()
    ext_dir = os.environ.get("DUCKDB_EXTENSION_FILES")
    for ext in ("httpfs", "spatial"):
        if ext_dir:
            con.sql(f"INSTALL '{Path(ext_dir) / (ext + '.duckdb_extension')}'")
        else:
            con.sql(f"INSTALL {ext}")
        con.sql(f"LOAD {ext}")
    # Anonymous access. An explicit empty secret also stops DuckDB from picking
    # up unrelated AWS credentials from the environment, which the public
    # bucket would reject.
    con.sql(
        "CREATE OR REPLACE SECRET overture (TYPE s3, PROVIDER config, "
        "KEY_ID '', SECRET '', REGION 'us-west-2')"
    )
    return con


def theme_path(theme: str, type_: str) -> str:
    return f"{S3_ROOT}/theme={theme}/type={type_}/*"
