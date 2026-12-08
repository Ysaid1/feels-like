"""The category grouping and city list are data; check them like data."""

from cities import CITIES, CITY_BY_SLUG, PICKS
from groups import CATEGORY_TO_GROUP, GROUP_IDS, GROUPS, LODGING_CATEGORIES, NOTABLE_ORDER, group_of
from overture import BBox


def test_every_category_belongs_to_exactly_one_group():
    seen = {}
    for gid, _, cats in GROUPS:
        for c in cats:
            assert c not in seen, f"{c} is in both {seen[c]} and {gid}"
            seen[c] = gid
    assert len(CATEGORY_TO_GROUP) == len(seen)


def test_group_lookup():
    assert GROUP_IDS[group_of("coffee_shop")] == "coffee"
    assert GROUP_IDS[group_of("hotel")] == "hotels"
    assert group_of("dentist") is None
    assert group_of(None) is None


def test_lodging_and_examples_reference_real_groups():
    assert all(GROUP_IDS[group_of(c)] == "hotels" for c in LODGING_CATEGORIES)
    assert set(NOTABLE_ORDER) <= set(GROUP_IDS)


def test_cities_are_unique_and_sane():
    assert len(CITIES) == 20
    assert len(CITY_BY_SLUG) == len(CITIES)
    for c in CITIES:
        b = c.bbox
        assert b.west < b.east and b.south < b.north
        # Small enough to be "the city", not a region (~30 km across at most).
        assert b.east - b.west < 0.45 and b.north - b.south < 0.35


def test_every_pick_is_inside_its_city():
    assert {c for c, *_ in PICKS} == set(CITY_BY_SLUG)
    for slug, name, lon, lat in PICKS:
        assert CITY_BY_SLUG[slug].bbox.contains(lon, lat), name


def test_bbox_sql_uses_overlap_on_the_bbox_struct():
    sql = BBox(1, 2, 3, 4).sql()
    assert sql == "bbox.xmin <= 3 AND bbox.xmax >= 1 AND bbox.ymin <= 4 AND bbox.ymax >= 2"
