"""The cities Feels Like covers, and the neighborhoods we suggest as starting points.

Bounding boxes cover each city's dense core, not its whole metro: the app
compares walkable urban areas, and a city's outer suburbs mostly add cells
that are too sparse to compare anyway.
"""

from __future__ import annotations

from dataclasses import dataclass

from overture import BBox


@dataclass(frozen=True)
class City:
    slug: str
    name: str
    country: str
    bbox: BBox


CITIES: list[City] = [
    City("san-francisco", "San Francisco", "US", BBox(-122.515, 37.705, -122.355, 37.833)),
    City("new-york", "New York", "US", BBox(-74.03, 40.57, -73.80, 40.88)),
    City("los-angeles", "Los Angeles", "US", BBox(-118.52, 33.95, -118.15, 34.16)),
    City("chicago", "Chicago", "US", BBox(-87.80, 41.78, -87.58, 42.02)),
    City("seattle", "Seattle", "US", BBox(-122.42, 47.53, -122.25, 47.72)),
    City("austin", "Austin", "US", BBox(-97.82, 30.20, -97.66, 30.38)),
    City("boston", "Boston", "US", BBox(-71.15, 42.30, -71.00, 42.40)),
    City("washington-dc", "Washington, DC", "US", BBox(-77.10, 38.85, -76.96, 38.97)),
    City("miami", "Miami", "US", BBox(-80.30, 25.71, -80.12, 25.87)),
    City("toronto", "Toronto", "CA", BBox(-79.50, 43.62, -79.28, 43.73)),
    City("mexico-city", "Mexico City", "MX", BBox(-99.22, 19.35, -99.10, 19.46)),
    City("london", "London", "GB", BBox(-0.24, 51.45, 0.03, 51.56)),
    City("paris", "Paris", "FR", BBox(2.24, 48.815, 2.42, 48.905)),
    City("berlin", "Berlin", "DE", BBox(13.28, 52.46, 13.50, 52.56)),
    City("amsterdam", "Amsterdam", "NL", BBox(4.83, 52.33, 4.96, 52.40)),
    City("barcelona", "Barcelona", "ES", BBox(2.09, 41.34, 2.23, 41.45)),
    City("lisbon", "Lisbon", "PT", BBox(-9.22, 38.69, -9.09, 38.79)),
    City("rome", "Rome", "IT", BBox(12.42, 41.85, 12.56, 41.95)),
    City("copenhagen", "Copenhagen", "DK", BBox(12.50, 55.63, 12.63, 55.72)),
    City("tokyo", "Tokyo", "JP", BBox(139.66, 35.63, 139.82, 35.74)),
]

CITY_BY_SLUG = {c.slug: c for c in CITIES}

# Well-known neighborhoods offered as one-click starting points.
# (city slug, display name, lon, lat) — coordinates sit on each area's main street.
PICKS: list[tuple[str, str, float, float]] = [
    ("san-francisco", "Mission District", -122.4194, 37.7599),
    ("new-york", "Williamsburg", -73.9577, 40.7178),
    ("london", "Shoreditch", -0.0777, 51.5246),
    ("paris", "Le Marais", 2.3590, 48.8590),
    ("berlin", "Kreuzberg", 13.4180, 52.4995),
    ("tokyo", "Shimokitazawa", 139.6680, 35.6617),
    ("mexico-city", "Roma Norte", -99.1620, 19.4180),
    ("lisbon", "Bairro Alto", -9.1450, 38.7130),
    ("los-angeles", "Silver Lake", -118.2700, 34.0870),
    ("chicago", "Wicker Park", -87.6776, 41.9088),
    ("seattle", "Capitol Hill", -122.3190, 47.6230),
    ("barcelona", "Gràcia", 2.1570, 41.4030),
    ("amsterdam", "De Pijp", 4.8950, 52.3540),
    ("rome", "Trastevere", 12.4700, 41.8890),
    ("copenhagen", "Nørrebro", 12.5500, 55.6930),
    ("toronto", "Kensington Market", -79.4005, 43.6545),
    ("austin", "East Austin", -97.7250, 30.2620),
    ("boston", "South End", -71.0740, 42.3420),
    ("washington-dc", "Adams Morgan", -77.0420, 38.9210),
    ("miami", "Wynwood", -80.1990, 25.8010),
]
