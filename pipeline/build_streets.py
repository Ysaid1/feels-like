"""Step 2b: a street and address index per city → web/public/data/streets/<slug>.json.

Lets the app find "Rua Castilho 169" or "Oranienstraße" without a geocoding
service: everything comes from two more Overture themes.

- transportation/segment gives every named street, nicely spelled
  ("Rua Castilho"), in every city.
- addresses gives house numbers where Overture has them (19 of our 20 cities;
  not London), spelled the way national registries do ("R CASTILHO").

The two are merged by place and by name: an address street takes the name of
the street segment it runs along when the names agree once abbreviations,
small words and accents are set aside. Each street is then stored as one
entry per resolution-9 hexagon it crosses: a point on the street there and the
range of house numbers found there. That is precise enough for this app, which
compares hexagons, and it keeps a city's index to a few hundred kilobytes.

    python pipeline/build_streets.py                 # all cities
    python pipeline/build_streets.py lisbon london   # some cities
"""

from __future__ import annotations

import json
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from dataclasses import dataclass
from difflib import SequenceMatcher
from pathlib import Path

import duckdb
import h3

sys.path.insert(0, str(Path(__file__).resolve().parent))
from cities import CITIES, CITY_BY_SLUG, City  # noqa: E402
from fetch import cache_path  # noqa: E402
from overture import WEB_PUBLIC  # noqa: E402

OUT_DIR = WEB_PUBLIC / "data" / "streets"
RES = 9
# Coordinates are stored as offsets from the city's south-west corner in
# units of 1e-4 degrees (about 11 m), which keeps them short integers.
SCALE = 10_000

# Not where anyone lives or stays: paths, service roads, motorways.
SKIP_CLASSES = {"motorway", "footway", "cycleway", "path", "steps", "track", "service", "bridleway"}

# ---------------------------------------------------------------- words

# Letters that Unicode decomposition leaves alone but people type plainly.
_FOLD = str.maketrans({"ß": "ss", "æ": "ae", "Æ": "ae", "ø": "o", "Ø": "o", "œ": "oe", "Œ": "oe", "ł": "l", "Ł": "l", "đ": "d", "ı": "i"})


def fold(s: str) -> str:
    """Lowercase, no accents, words separated by single spaces: "Carrer d'Aragó" → "carrer d arago".
    Dots are dropped rather than split on, so "P.ZZA" reads "pzza". Non-Latin letters are kept."""
    s = unicodedata.normalize("NFKD", s.translate(_FOLD))
    s = "".join(c for c in s if unicodedata.category(c) != "Mn").lower().replace(".", "")
    return " ".join(re.sub(r"[^\w]+|_", " ", s).split())


# Abbreviations national address registries use, per country (folded).
_US = {
    "st": "street", "ave": "avenue", "av": "avenue", "blvd": "boulevard", "rd": "road", "dr": "drive",
    "ln": "lane", "ct": "court", "crt": "court", "pl": "place", "ter": "terrace", "terr": "terrace",
    "pkwy": "parkway", "hwy": "highway", "sq": "square", "cir": "circle", "aly": "alley", "cres": "crescent",
    "trl": "trail", "expy": "expressway", "plz": "plaza", "gdns": "gardens", "hts": "heights", "grv": "grove",
    "pk": "park", "xing": "crossing", "pt": "point",
    "n": "north", "s": "south", "e": "east", "w": "west", "ne": "northeast", "nw": "northwest",
    "se": "southeast", "sw": "southwest",
}
ABBREV: dict[str, dict[str, str]] = {
    "US": _US,
    "CA": {**_US, "boul": "boulevard", "ch": "chemin", "gdn": "garden", "cres": "crescent", "pkwy": "parkway"},
    "PT": {
        "r": "rua", "av": "avenida", "tv": "travessa", "trav": "travessa", "lg": "largo", "lgo": "largo",
        "pc": "praca", "pr": "praca", "pct": "praceta", "cc": "calcada", "calc": "calcada", "est": "estrada",
        "estr": "estrada", "bc": "beco", "al": "alameda", "esc": "escadinhas", "escd": "escadinhas",
        "cam": "caminho", "qta": "quinta", "br": "bairro", "pq": "parque", "vl": "vila", "pat": "patio",
        "rot": "rotunda", "az": "azinhaga", "azi": "azinhaga", "jd": "jardim", "jdm": "jardim",
        "dr": "doutor", "eng": "engenheiro", "prof": "professor", "gen": "general", "cmdt": "comandante",
        "cel": "coronel", "cor": "coronel", "alm": "almirante", "cap": "capitao", "cmte": "comandante",
        "mq": "marques", "pe": "padre", "arq": "arquiteto", "cons": "conselheiro", "maj": "major",
        "ten": "tenente", "s": "sao", "sta": "santa", "sto": "santo", "d": "dom",
    },
    "ES": {
        "c": "calle", "cl": "calle", "av": "avenida", "avda": "avenida", "pl": "plaza", "pza": "plaza",
        "pg": "paseo", "ps": "paseo", "pje": "pasaje", "ptge": "passatge", "trav": "travesia", "rda": "ronda",
        "ctra": "carretera", "gv": "gran via", "bda": "bajada", "rbla": "rambla",
    },
    "FR": {
        "r": "rue", "av": "avenue", "bd": "boulevard", "bld": "boulevard", "pl": "place", "imp": "impasse",
        "pas": "passage", "psg": "passage", "all": "allee", "qu": "quai", "qua": "quai", "sq": "square",
        "che": "chemin", "ch": "chemin", "vla": "villa", "sen": "sentier", "pte": "porte", "rte": "route",
        "crs": "cours", "esp": "esplanade", "prv": "parvis", "fg": "faubourg", "fbg": "faubourg",
        "gal": "galerie", "st": "saint", "ste": "sainte", "gen": "general", "mal": "marechal",
        "pdt": "president", "prof": "professeur", "dr": "docteur",
    },
    "IT": {
        "v": "via", "vle": "viale", "pza": "piazza", "pzza": "piazza", "p": "piazza", "lgo": "largo",
        "lg": "largo", "cso": "corso", "vic": "vicolo", "vlo": "vicolo", "lgt": "lungotevere",
        "lungot": "lungotevere", "circ": "circonvallazione", "sal": "salita", "pzle": "piazzale",
        "gall": "galleria", "s": "san",
    },
    "MX": {
        "av": "avenida", "ave": "avenida", "avda": "avenida", "cda": "cerrada", "cerr": "cerrada",
        "priv": "privada", "cjon": "callejon", "callej": "callejon", "and": "andador", "calz": "calzada",
        "prol": "prolongacion", "blvd": "boulevard", "circ": "circuito", "cto": "circuito", "ret": "retorno",
        "c": "calle", "gral": "general", "lic": "licenciado", "ing": "ingeniero", "dr": "doctor",
        "pdte": "presidente", "gob": "gobernador",
    },
    "DE": {"str": "strasse", "pl": "platz"},
    "NL": {},
    "DK": {},
    "GB": {"st": "street", "rd": "road", "ave": "avenue", "pl": "place", "sq": "square", "gdns": "gardens"},
    "JP": {},
}

# Street-type words that mean the same thing across a city's languages
# (Catalan and Spanish in Barcelona, English and French in Toronto).
TYPE_CODE = {
    "calle": "c", "carrer": "c", "avenida": "av", "avinguda": "av", "avenue": "av", "plaza": "pl",
    "placa": "pl", "place": "pl", "paseo": "pg", "passeig": "pg", "pasaje": "pj", "passatge": "pj",
    "travesia": "tr", "travessera": "tr", "rambla": "rb", "ronda": "rd", "carretera": "ct",
    "street": "st", "rue": "st", "road": "rd", "boulevard": "bd", "bulevar": "bd",
}
# Every word that says what kind of street it is. Left out when comparing two
# spellings of a name, and two names only match if their kinds agree.
TYPE_WORDS = set(TYPE_CODE.values()) | {
    "rua", "travessa", "largo", "praca", "praceta", "calcada", "beco", "estrada", "alameda", "escadinhas",
    "caminho", "azinhaga", "via", "viale", "piazza", "piazzale", "corso", "vicolo", "lungotevere", "salita",
    "impasse", "passage", "allee", "quai", "cours", "villa", "square", "chemin", "cerrada", "privada",
    "callejon", "andador", "calzada", "circuito", "retorno", "lane", "drive", "court", "terrace", "way",
    "parkway", "highway", "circle", "alley", "crescent", "trail", "strasse", "platz", "gade", "vej",
    "straat", "gracht", "plein", "kade", "laan", "weg",
}

# Small words left out when comparing names ("Travessa da Escola Araújo" = "TV ESCOLA ARAÚJO").
STOP = {
    "de", "del", "dels", "d", "la", "las", "los", "les", "el", "els", "l", "da", "das", "do", "dos", "di",
    "dei", "della", "delle", "degli", "dello", "du", "des", "the", "of", "a", "e", "y", "i", "et", "van",
    "der", "den", "het", "von",
}

# Placeholders some registries use instead of a street name ("CALLE NINGUNO" is "no street").
_JUNK = re.compile(r"\b(ninguno|ninguna|sin nombre|sem nome|rasgo manzana|unnamed|no name|senza nome|innominat[ao])\b")


def is_street_name(name: str | None) -> bool:
    return bool(name) and not _JUNK.search(fold(name)) and any(ch.isalpha() for ch in name)


# How a house number is written with its street, per country.
NUMBER_FIRST = {"US", "CA", "GB", "FR"}
NUMBER_COMMA = {"ES", "IT", "PT"}


def expand(words: list[str], country: str) -> list[str]:
    """Abbreviations written out: ["r", "castilho"] → ["rua", "castilho"].
    In the US and Canada a leading "St" followed by a name is "Saint" ("St Marks Pl")."""
    table = ABBREV.get(country, {})
    out = []
    for i, w in enumerate(words):
        if w == "st" and country in ("US", "CA") and i == 0 and len(words) > 2:
            out.append("saint")
        else:
            out.extend(table.get(w, w).split())
    return out


_ORDINAL_WORD = re.compile(r"^(\d+)(st|nd|rd|th|e|er|eme|o|a)$")


def canonical(name: str, country: str) -> str:
    """A spelling-independent key for a street name: abbreviations expanded,
    small words dropped, street types unified across languages, ordinals
    reduced to their number ("78th" = "78")."""
    words = []
    for w in expand(fold(name).split(), country):
        if w in STOP:
            continue
        m = _ORDINAL_WORD.match(w)
        words.append(m.group(1) if m else TYPE_CODE.get(w, w))
    return " ".join(words)


def core(key: str) -> str:
    """A canonical key without its street-type words, for fuzzy comparison."""
    return " ".join(w for w in key.split() if w not in TYPE_WORDS) or key


def kinds(key: str) -> set[str]:
    return {w for w in key.split() if w in TYPE_WORDS}


def same_kind(a: str, b: str) -> bool:
    """Two keys could name the same street: their street types agree, or one has none."""
    ka, kb = kinds(a), kinds(b)
    return not ka or not kb or bool(ka & kb)


_ORDINAL = re.compile(r"^(\d+)(st|nd|rd|th|e|er|eme|o|a|º|ª)$", re.I)
_ROMAN = re.compile(r"^[IVXLC]{1,5}$")


def prettify(name: str, country: str) -> str:
    """Registry-style names readable: "R EÇA DE QUEIRÓS" → "Rua Eça de Queirós",
    "SW 27TH ST" → "Southwest 27th Street". Names already in mixed case are kept."""
    if not name or name != name.upper() or not re.search(r"[A-Z]", name):
        return name
    table = ABBREV.get(country, {})
    words = name.replace(".", " ").split()
    out: list[str] = []
    for i, raw in enumerate(words):
        w = fold(raw)
        if w == "st" and country in ("US", "CA") and i == 0 and len(words) > 2:
            out.append("Saint")
        elif w in table and (i == 0 or country in ("US", "CA", "GB") or len(w) > 1):
            out.extend(x.capitalize() for x in table[w].split())
        elif _ORDINAL.match(raw):
            out.append(raw.lower())
        elif _ROMAN.match(raw) and i > 0:
            out.append(raw)
        elif w in STOP and i > 0:
            out.append(raw.lower())
        else:
            # Capitalize each part of hyphenated or apostrophed words.
            out.append(re.sub(r"[^\W\d_]+", lambda m: m.group(0).capitalize(), raw.lower()))
    # Accents the registry dropped can't be restored; the words are still right.
    return " ".join(out)


def house_number(raw: str | None) -> int | None:
    """The number a house number starts with: "12", "5 A", "12-14", "1S" → 12, 5, 12, 1."""
    if not raw:
        return None
    m = re.match(r"\s*(\d{1,6})", raw)
    return int(m.group(1)) if m and int(m.group(1)) > 0 else None


# A jump between house numbers within one hexagon bigger than this, and bigger
# than a quarter of the number, starts a new run. Berlin numbers streets in a
# horseshoe (up one side, back down the other), so one block can hold 1–20 and
# 186–205; storing that as 1–205 would send number 100 to the wrong end of the
# street. American numbers jump by tens or hundreds within a block (4117, 4201)
# and still run along the street, so a relative jump is what matters.
RUN_GAP = 30
RUN_RATIO = 0.25


def number_runs(rows: list[tuple[int | None, float, float]], gap: int = RUN_GAP) -> list[tuple[int, int, float, float]]:
    """Addresses in one hexagon of one street → (lo, hi, lon, lat) per run of
    house numbers, the point being the middle of that run's addresses.
    Addresses without a number make one (0, 0, ...) run if nothing else does."""
    numbered = sorted((n, lon, lat) for n, lon, lat in rows if n is not None)
    if not numbered:
        return [(0, 0, sum(r[1] for r in rows) / len(rows), sum(r[2] for r in rows) / len(rows))]
    runs: list[list[tuple[int, float, float]]] = [[numbered[0]]]
    for row in numbered[1:]:
        prev = runs[-1][-1][0]
        if row[0] - prev > max(gap, prev * RUN_RATIO):
            runs.append([row])
        else:
            runs[-1].append(row)
    return [
        (run[0][0], run[-1][0], sum(r[1] for r in run) / len(run), sum(r[2] for r in run) / len(run)) for run in runs
    ]


# ---------------------------------------------------------------- build


@dataclass
class Entry:
    street: int
    lon: float
    lat: float
    lo: int
    hi: int


def match_names(
    address_streets: dict[str, set[str]],
    segment_cells: dict[str, set[str]],
    country: str,
    min_ratio: float = 0.8,
) -> dict[str, str]:
    """For each address street (with the hexagons its addresses fall in), the
    segment name it runs along, if the two names agree. Exact canonical
    matches win; otherwise the closest-spelled segment name nearby, if close
    enough ("CALLE ARAGON" → "Carrer d'Aragó")."""
    by_key: dict[str, list[str]] = defaultdict(list)
    near: dict[str, set[str]] = defaultdict(set)
    for name, cells in segment_cells.items():
        by_key[canonical(name, country)].append(name)
        for c in cells:
            near[c].add(name)
    out: dict[str, str] = {}
    for street, cells in address_streets.items():
        key = canonical(street, country)
        around = set()
        for c in cells:
            for n in h3.grid_disk(c, 1):
                around |= near.get(n, set())
        exact = [n for n in by_key.get(key, []) if n in around] or by_key.get(key, [])
        if exact:
            out[street] = exact[0]
            continue
        best, score = None, 0.0
        for name in sorted(around):
            other = canonical(name, country)
            if not same_kind(key, other):
                continue
            r = SequenceMatcher(None, core(key), core(other)).ratio()
            if r > score:
                best, score = name, r
        if best and score >= min_ratio:
            out[street] = best
    return out


def build_index(
    segments: list[tuple[str, str, float, float]],
    addresses: list[tuple[str, str | None, float, float]],
    city: City,
) -> dict:
    """segments: (name, class, lon, lat); addresses: (street, number, lon, lat)."""
    country = city.country
    # Every named segment helps recognize an address's street (Lisbon's
    # calçadas are often mapped as steps); only proper streets become entries.
    seg_cells: dict[str, set[str]] = defaultdict(set)
    seg_points: dict[tuple[str, str], list[tuple[float, float]]] = defaultdict(list)
    for name, cls, lon, lat in segments:
        if not is_street_name(name) or not city.bbox.contains(lon, lat):
            continue
        cell = h3.latlng_to_cell(lat, lon, RES)
        seg_cells[name].add(cell)
        if cls not in SKIP_CLASSES:
            seg_points[(name, cell)].append((lon, lat))

    addr: dict[str, list[tuple[int | None, float, float, str]]] = defaultdict(list)
    for street, number, lon, lat in addresses:
        if not is_street_name(street) or not city.bbox.contains(lon, lat):
            continue
        addr[street.strip()].append((house_number(number), lon, lat, h3.latlng_to_cell(lat, lon, RES)))
    addr_cells = {s: {a[3] for a in rows} for s, rows in addr.items()}
    renamed = match_names(addr_cells, seg_cells, country)

    # One display name per street: the segment spelling when there is one.
    # Address streets that match nothing keep a tidied registry spelling.
    display: dict[str, str] = {}  # canonical key → name shown
    votes: dict[str, Counter] = defaultdict(Counter)
    for (name, _), pts in seg_points.items():
        votes[canonical(name, country)][name] += len(pts)
    for street, rows in addr.items():
        name = renamed.get(street)
        if name is not None:
            votes[canonical(name, country)][name] += 1
        else:
            votes[canonical(street, country)][prettify(street, country)] += 0  # only if nothing better
    for key, c in votes.items():
        display[key] = c.most_common(1)[0][0]

    # Entries: one per (street, hexagon). House-number ranges from addresses;
    # streets without addresses there get a point and no numbers.
    numbered: dict[tuple[str, str], list[tuple[int | None, float, float]]] = defaultdict(list)
    for street, rows in addr.items():
        key = canonical(renamed.get(street, street), country)
        for num, lon, lat, cell in rows:
            numbered[(key, cell)].append((num, lon, lat))
    plain: dict[tuple[str, str], list[tuple[float, float]]] = defaultdict(list)
    for (name, cell), pts in seg_points.items():
        plain[(canonical(name, country), cell)].extend(pts)

    keys = sorted(display, key=lambda k: (fold(display[k]), k))
    sid = {k: i for i, k in enumerate(keys)}
    entries: list[Entry] = []
    for (key, cell), rows in numbered.items():
        for lo, hi, lon, lat in number_runs(rows):
            entries.append(Entry(sid[key], lon, lat, lo, hi))
    for (key, cell), pts in plain.items():
        if (key, cell) in numbered:
            continue
        lon = sum(p[0] for p in pts) / len(pts)
        lat = sum(p[1] for p in pts) / len(pts)
        entries.append(Entry(sid[key], lon, lat, 0, 0))
    entries.sort(key=lambda e: (e.street, e.lo, e.lon))

    west, south = city.bbox.west, city.bbox.south
    offsets = [0] * (len(keys) + 1)
    for e in entries:
        offsets[e.street + 1] += 1
    for i in range(len(keys)):
        offsets[i + 1] += offsets[i]
    return {
        "country": country,
        "origin": [west, south],
        "scale": SCALE,
        "numberFirst": country in NUMBER_FIRST,
        "numberComma": country in NUMBER_COMMA,
        "names": [display[k] for k in keys],
        "offsets": offsets,
        "x": [round((e.lon - west) * SCALE) for e in entries],
        "y": [round((e.lat - south) * SCALE) for e in entries],
        "lo": [e.lo for e in entries],
        "hi": [e.hi for e in entries],
    }


def load(city: City) -> tuple[list, list]:
    con = duckdb.connect()
    segs = con.sql(f"SELECT name, class, lon, lat FROM '{cache_path(city, 'streets')}'").fetchall()
    addrs = con.sql(f"SELECT street, number, lon, lat FROM '{cache_path(city, 'addresses')}'").fetchall()
    return segs, addrs


def main(argv: list[str]) -> None:
    slugs = [a for a in argv if not a.startswith("--")]
    cities = [CITY_BY_SLUG[s] for s in slugs] if slugs else CITIES
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for city in cities:
        segs, addrs = load(city)
        idx = build_index(segs, addrs, city)
        text = json.dumps(idx, ensure_ascii=False, separators=(",", ":"))
        (OUT_DIR / f"{city.slug}.json").write_text(text, encoding="utf-8")
        numbered = sum(1 for lo in idx["lo"] if lo)
        print(
            f"  {city.slug:>14}: {len(idx['names']):>6,} streets  {len(idx['lo']):>6,} entries "
            f"({numbered / max(1, len(idx['lo'])):.0%} with house numbers)  {len(text.encode()) / 1e3:6.0f} KB",
            flush=True,
        )


if __name__ == "__main__":
    main(sys.argv[1:])
