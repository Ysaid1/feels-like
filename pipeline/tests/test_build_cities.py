"""Unit tests for the city build: names, dedupe, labels, percentiles, examples."""

import pytest

from build_cities import (
    Hood,
    Place,
    clean_hood_name,
    dedupe,
    is_bookable_stay,
    label_for,
    looks_like_registry_name,
    meters,
    percentile_ranks,
    pick_notable,
    searchable_hoods,
)
from groups import GROUP_IDS


def place(name, group="coffee", lon=0.0, lat=0.0, confidence=0.9, branded=False):
    return Place(name, GROUP_IDS.index(group), lon, lat, confidence, branded, None, "x")


# ------------------------------------------------------------- meters


def test_meters_is_roughly_right():
    # One degree of latitude is ~110.6 km; a degree of longitude shrinks with latitude.
    assert meters(0, 0, 0, 1) == pytest.approx(110_574, rel=1e-3)
    assert meters(0, 60, 1, 60) == pytest.approx(111_320 * 0.5, rel=1e-2)


# ------------------------------------------------------------- names


@pytest.mark.parametrize(
    "raw, subtype, expected",
    [
        ("Kreuzberg", "neighborhood", "Kreuzberg"),
        ("Shimokitazawa 2-chome", "neighborhood", "Shimokitazawa"),  # Tokyo blocks collapse
        ("Koenji-minami 3", "neighborhood", "Koenji-minami"),
        ("Union Square", "neighborhood", "Union Square"),  # a well-known square stays
        ("Trafalgar Square", "neighborhood", None),  # most squares are one plaza
        ("Hermannplatz", "neighborhood", "Hermannplatz"),
        ("Marienplatz", "neighborhood", None),
        ("Plaza Mayor", "neighborhood", None),
        ("Manhattan Community Board 3", "neighborhood", None),
        ("London Borough of Lambeth", "macrohood", None),
        ("Brooklyn Community District", "neighborhood", None),
        ("Boerum Hill Historic District", "neighborhood", None),
        ("Ada Kennedy Court", "neighborhood", None),  # a housing block
        ("Earls Court", "neighborhood", "Earls Court"),
        ("Glen Park", "neighborhood", "Glen Park"),  # a "park" that is a neighborhood
        ("Dolores Park", "microhood", None),  # a microhood that is a park
        ("Manhattan", "macrohood", None),  # too broad to be useful
        ("XY", "neighborhood", None),
        ("12th Street", "neighborhood", None),
        ("", "neighborhood", None),
    ],
)
def test_clean_hood_name(raw, subtype, expected):
    assert clean_hood_name(raw, None, subtype) == expected


def test_clean_hood_name_prefers_english():
    assert clean_hood_name("下北沢", "Shimokitazawa", "neighborhood") == "Shimokitazawa"
    assert clean_hood_name(None, None, "neighborhood") is None


def test_searchable_hoods_merges_same_name():
    hoods = [Hood("Koenji", "neighborhood", 0, 0), Hood("Koenji", "neighborhood", 2, 2), Hood("Asagaya", "neighborhood", 5, 5)]
    assert searchable_hoods(hoods) == [("Asagaya", 5, 5), ("Koenji", 1, 1)]


# ------------------------------------------------------------- labels


def test_label_for_prefers_districts_over_slightly_closer_neighborhoods():
    hoods = [
        Hood("Tiny Corner", "microhood", 0.0, 0.0010),  # ~110 m
        Hood("Big District", "macrohood", 0.0, 0.0015),  # ~165 m, weighted 1.5x
    ]
    assert label_for(0, 0, hoods) == "Big District"


def test_label_for_takes_the_closest_of_equals():
    hoods = [Hood("A", "neighborhood", 0, 0.002), Hood("B", "neighborhood", 0, 0.004)]
    assert label_for(0, 0, hoods) == "A"


def test_label_for_falls_back_to_near_then_nothing():
    hoods = [Hood("Faraway", "neighborhood", 0, 0.03)]  # ~3.3 km
    assert label_for(0, 0, hoods) == "Near Faraway"
    assert label_for(0, 0, [Hood("Very Far", "neighborhood", 0, 0.2)]) is None
    assert label_for(0, 0, []) is None


# ------------------------------------------------------------- places


def test_dedupe_collapses_same_place_nearby_keeping_most_confident():
    a = place("Café Bleu", lon=0, lat=0, confidence=0.7)
    b = place("CAFE BLEU", lon=0.0001, lat=0, confidence=0.95)  # ~11 m away
    c = place("Café Bleu", lon=0.01, lat=0)  # ~1.1 km away: a second branch
    d = place("Café Bleu", group="bars", lon=0, lat=0)  # same name, other group
    kept = dedupe([a, b, c, d])
    assert len(kept) == 3
    assert b in kept and a not in kept


def test_registry_and_office_names_are_not_examples():
    assert looks_like_registry_name("SAFEWAY #0667")
    assert looks_like_registry_name("Acme Holdings LLC")
    assert looks_like_registry_name("Ravagnani Dental")
    assert not looks_like_registry_name("Café Bleu")
    assert not looks_like_registry_name("Blue Bottle Coffee")


def test_pick_notable_prefers_independent_variety():
    pool = [
        place("Starbucks", "coffee", branded=True),
        place("Little Café", "coffee"),
        place("The Dive", "bars"),
        place("Second Café", "coffee"),
        place("SHOUTY HOLDINGS", "bars"),
    ]
    names = [p.name for p in pick_notable(pool, limit=3)]
    assert names[:2] == ["Little Café", "The Dive"]  # one per group first, chains last
    assert "SHOUTY HOLDINGS" not in names
    assert "Starbucks" not in names


# ------------------------------------------------------------- percentiles


def test_percentile_ranks():
    assert percentile_ranks([10, 30, 20]) == [0.0, 1.0, 0.5]
    assert percentile_ranks([5]) == [0.5]
    # Ties share their average rank.
    assert percentile_ranks([1, 2, 2, 3]) == [0.0, 0.5, 0.5, 1.0]


def test_only_bookable_stays_are_offered():
    assert is_bookable_stay("Hotel Bersolys Saint-Germain")
    assert is_bookable_stay("Back To Lisbon Hostel")
    assert not is_bookable_stay("AAU Coco Chanel Residence Hall")
    assert not is_bookable_stay("Student Castle Apartments")
    assert not is_bookable_stay("MOTEL 6 #1234")
