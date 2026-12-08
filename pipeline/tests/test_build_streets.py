"""Unit tests for the street and address index: spelling, matching, numbers."""

import h3
import pytest

from build_streets import (
    build_index,
    canonical,
    expand,
    fold,
    house_number,
    is_street_name,
    match_names,
    number_runs,
    prettify,
    same_kind,
)
from cities import CITY_BY_SLUG
from overture import BBox


class TestSpelling:
    @pytest.mark.parametrize(
        "raw, folded",
        [
            ("Carrer d'Aragó", "carrer d arago"),
            ("Oranienstraße", "oranienstrasse"),
            ("Paradisæblevej", "paradisaeblevej"),
            ("Ørestads Boulevard", "orestads boulevard"),
            ("P.ZZA NAVONA", "pzza navona"),
            ("港南四丁目", "港南四丁目"),
        ],
    )
    def test_fold(self, raw, folded):
        assert fold(raw) == folded

    def test_saint_only_leads_a_longer_name(self):
        assert expand(["st", "marks", "pl"], "US") == ["saint", "marks", "place"]
        assert expand(["main", "st"], "US") == ["main", "street"]
        assert expand(["w", "45th", "st"], "US") == ["west", "45th", "street"]

    @pytest.mark.parametrize(
        "a, b, country",
        [
            ("R CASTILHO", "Rua Castilho", "PT"),
            ("TV ESCOLA ARAÚJO", "Travessa da Escola Araújo", "PT"),
            ("PC S PAULO", "Praça de São Paulo", "PT"),
            ("78 ST", "78th Street", "US"),
            ("W 45TH ST", "West 45th Street", "US"),
            ("5 AVE", "Fifth Avenue".replace("Fifth", "5th"), "US"),
            ("CALLE DALMASES", "Carrer de Dalmases", "ES"),
            ("PLAZA EIVISSA", "Plaça d'Eivissa", "ES"),
            ("BD SAINT-GERMAIN", "Boulevard Saint-Germain", "FR"),
            ("VLE TRASTEVERE", "Viale di Trastevere", "IT"),
        ],
    )
    def test_spellings_of_one_street_share_a_key(self, a, b, country):
        assert canonical(a, country) == canonical(b, country)

    def test_different_streets_keep_different_keys(self):
        assert canonical("Rua Castilho", "PT") != canonical("Travessa Castilho", "PT")
        assert canonical("78th Street", "US") != canonical("79th Street", "US")

    def test_kinds_must_agree_for_a_near_miss(self):
        assert same_kind(canonical("Rua X", "PT"), canonical("R X", "PT"))
        assert not same_kind(canonical("Rua X", "PT"), canonical("Travessa X", "PT"))
        assert same_kind(canonical("Calle Aragon", "ES"), canonical("Carrer d'Aragó", "ES"))
        assert same_kind(canonical("Broadway", "US"), canonical("Broadway Street", "US"))

    @pytest.mark.parametrize(
        "raw, country, pretty",
        [
            ("R EÇA DE QUEIRÓS", "PT", "Rua Eça de Queirós"),
            ("AV FONTES PEREIRA DE MELO", "PT", "Avenida Fontes Pereira de Melo"),
            ("SW 27TH ST", "US", "Southwest 27th Street"),
            ("ST JOHNS PL", "US", "Saint Johns Place"),
            ("VIA DEI CORRER", "IT", "Via dei Correr"),
            ("CALLE PIO XII", "ES", "Calle Pio XII"),
            ("CERRADA O'HIGGINS", "MX", "Cerrada O'Higgins"),
            ("Hubertusallee", "DE", "Hubertusallee"),  # already readable: unchanged
            ("Coe Hill DR", "CA", "Coe Hill DR"),  # mixed case is left alone
        ],
    )
    def test_prettify(self, raw, country, pretty):
        assert prettify(raw, country) == pretty

    @pytest.mark.parametrize("raw, n", [("12", 12), ("5 A", 5), ("12-14", 12), ("1S", 1), ("0", None), ("", None), (None, None), ("s/n", None)])
    def test_house_number(self, raw, n):
        assert house_number(raw) == n

    @pytest.mark.parametrize(
        "name, ok",
        [("Rua Castilho", True), ("CALLE NINGUNO", False), ("RASGO MANZANA O EDIFICACIÓN CONTIGUA", False), ("123", False), ("", False), (None, False)],
    )
    def test_placeholders_are_not_streets(self, name, ok):
        assert is_street_name(name) is ok


class TestNumberRuns:
    def test_horseshoe_numbering_splits_into_runs(self):
        # Berlin: one block holds the start of one side and the end of the other.
        rows = [(n, 13.42, 52.50) for n in [1, 3, 5, 8, 12, 19, 186, 190, 199, 205]]
        assert [(lo, hi) for lo, hi, _, _ in number_runs(rows)] == [(1, 19), (186, 205)]

    def test_american_numbers_jump_but_stay_one_run(self):
        rows = [(n, -122.3, 47.6) for n in [4117, 4123, 4201, 4215, 4301]]
        assert [(lo, hi) for lo, hi, _, _ in number_runs(rows)] == [(4117, 4301)]

    def test_each_run_sits_at_its_own_addresses(self):
        rows = [(1, 0.0, 0.0), (2, 0.0, 0.0), (200, 1.0, 1.0)]
        (_, _, x1, _), (_, _, x2, _) = number_runs(rows)
        assert (x1, x2) == (0.0, 1.0)

    def test_addresses_without_numbers_still_place_the_street(self):
        assert number_runs([(None, 1.0, 2.0), (None, 3.0, 4.0)]) == [(0, 0, 2.0, 3.0)]


def cells_at(lon, lat):
    return {h3.latlng_to_cell(lat, lon, 9)}


class TestMatching:
    def test_exact_key_wins(self):
        m = match_names({"R CASTILHO": cells_at(-9.153, 38.724)}, {"Rua Castilho": cells_at(-9.153, 38.724)}, "PT")
        assert m == {"R CASTILHO": "Rua Castilho"}

    def test_near_spelling_nearby_matches(self):
        segs = {"Carrer d'Aragó": cells_at(2.155, 41.385)}
        assert match_names({"CALLE ARAGON": cells_at(2.155, 41.385)}, segs, "ES") == {"CALLE ARAGON": "Carrer d'Aragó"}

    def test_near_spelling_far_away_does_not(self):
        segs = {"Carrer d'Aragó": cells_at(2.155, 41.385)}
        assert match_names({"CALLE ARAGON": cells_at(2.20, 41.42)}, segs, "ES") == {}

    def test_a_different_kind_of_street_with_the_same_name_does_not(self):
        segs = {"Travessa do Monte": cells_at(-9.13, 38.72)}
        assert match_names({"R MONTE": cells_at(-9.13, 38.72)}, segs, "PT") == {}


class TestIndex:
    lisbon = CITY_BY_SLUG["lisbon"]

    def build(self, segments, addresses, city=None):
        return build_index(segments, addresses, city or self.lisbon)

    def street(self, idx, name):
        i = idx["names"].index(name)
        a, b = idx["offsets"][i], idx["offsets"][i + 1]
        o, s = idx["origin"], idx["scale"]
        return [(idx["lo"][k], idx["hi"][k], o[0] + idx["x"][k] / s, o[1] + idx["y"][k] / s) for k in range(a, b)]

    def test_registry_streets_take_the_street_maps_spelling(self):
        idx = self.build(
            [("Rua Castilho", "residential", -9.1530, 38.7240)],
            [("R CASTILHO", "12", -9.1531, 38.7241), ("R CASTILHO", "14", -9.1532, 38.7242)],
        )
        assert idx["names"] == ["Rua Castilho"]
        [(lo, hi, lon, lat)] = self.street(idx, "Rua Castilho")
        assert (lo, hi) == (12, 14)
        assert lon == pytest.approx(-9.15315, abs=2e-4) and lat == pytest.approx(38.72415, abs=2e-4)

    def test_streets_without_addresses_are_still_found(self):
        idx = self.build([("Rua Augusta", "pedestrian", -9.1380, 38.7110)], [])
        assert self.street(idx, "Rua Augusta") == [(0, 0, pytest.approx(-9.138, abs=1e-4), pytest.approx(38.711, abs=1e-4))]

    def test_unmatched_registry_streets_are_tidied(self):
        idx = self.build([], [("AV ALM REIS", "5", -9.135, 38.725)])
        assert idx["names"] == ["Avenida Almirante Reis"]

    def test_paths_motorways_and_placeholders_are_left_out(self):
        idx = self.build(
            [("Caminho Pedonal", "footway", -9.14, 38.72), ("A2", "motorway", -9.15, 38.70)],
            [("CALLE NINGUNO", "3", -9.14, 38.72)],
        )
        assert idx["names"] == []

    def test_points_outside_the_city_are_ignored(self):
        idx = self.build([("Rua Longe", "residential", -8.0, 38.72)], [])
        assert idx["names"] == []

    def test_offsets_frame_each_streets_entries(self):
        idx = self.build(
            [("Rua A", "residential", -9.140, 38.720), ("Rua B", "residential", -9.150, 38.730), ("Rua B", "residential", -9.160, 38.740)],
            [],
        )
        assert idx["names"] == ["Rua A", "Rua B"]
        assert idx["offsets"] == [0, 1, 3]
        assert len(idx["x"]) == len(idx["y"]) == len(idx["lo"]) == len(idx["hi"]) == 3

    def test_how_numbers_are_written(self):
        assert self.build([], [])["numberComma"] is True
        nyc = build_index([], [], CITY_BY_SLUG["new-york"])
        assert nyc["numberFirst"] is True and nyc["numberComma"] is False
        berlin = build_index([], [], CITY_BY_SLUG["berlin"])
        assert berlin["numberFirst"] is False and berlin["numberComma"] is False

    def test_coordinates_are_short_integers(self):
        idx = self.build([("Rua A", "residential", -9.140, 38.720)], [])
        assert isinstance(idx["x"][0], int) and 0 <= idx["x"][0] < 10_000

    def test_a_tiny_city_box(self):
        city = type(self.lisbon)("t", "T", "PT", BBox(0, 0, 0.01, 0.01))
        idx = build_index([("Rua A", "residential", 0.005, 0.005)], [("R A", "1", 0.005, 0.005)], city)
        assert idx["names"] == ["Rua A"]
        assert idx["lo"] == [1]
