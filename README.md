# Feels Like

[![CI](https://github.com/Ysaid1/feels-like/actions/workflows/ci.yml/badge.svg)](https://github.com/Ysaid1/feels-like/actions/workflows/ci.yml) [![Live site](https://img.shields.io/badge/live-ysaid1.github.io%2Ffeels--like-257de0)](https://ysaid1.github.io/feels-like/)

**Pick a neighborhood you love (or just type your address), pick a city you're going to, and Feels Like shows you which parts of that city feel the same, why, and where to stay there. Found a hotel or a flat? Paste its address and see how it measures up.**

![Kreuzberg compared with Lisbon: the closest areas outlined on a street map, the three top matches numbered, each with reasons, real counts, example places and hotels nearby](docs/screenshot-desktop.png)

**Live:** [ysaid1.github.io/feels-like](https://ysaid1.github.io/feels-like/) · 20 cities · matching built entirely on [Overture Maps](https://overturemaps.org) open data (release `2026-11-18.0`)

**In depth:** [docs/TECHNICAL.md](docs/TECHNICAL.md), with the pipeline, the matching maths, the map design, testing and limitations.

### Try it in one click

Each link opens the full comparison: map, numbered matches, reasons and hotels.

| A neighborhood you love | Going to | Feels most like |
| --- | --- | --- |
| [Kreuzberg, Berlin](https://ysaid1.github.io/feels-like/#from=berlin&at=891f18b25b3ffff&name=Kreuzberg&to=lisbon) | Lisbon | São Bento · Santo Amaro · Graça |
| [Mission District, San Francisco](https://ysaid1.github.io/feels-like/#from=san-francisco&at=89283082c2bffff&name=Mission+District&to=mexico-city) | Mexico City | Roma Sur · Roma · San Rafael |
| [Le Marais, Paris](https://ysaid1.github.io/feels-like/#from=paris&at=891fb466203ffff&name=Le+Marais&to=london) | London | Holborn · Shoreditch · Soho |
| [Shoreditch, London](https://ysaid1.github.io/feels-like/#from=london&at=89194ad346bffff&name=Shoreditch&to=berlin) | Berlin | Bergmannkiez · Rosenthaler Vorstadt · Friedrichshain |
| [Williamsburg, New York](https://ysaid1.github.io/feels-like/#from=new-york&at=892a100d3a7ffff&name=Williamsburg&to=tokyo) | Tokyo | Sendagaya · Nishi Ikebukuro · Shibuya |

A test (`web/src/lib/readme.test.ts`) re-runs every row against the data, so this table can't go stale.

---

## Why this

When you book a trip, the hardest choice is _where in the city_ to stay. Hotel sites sort by distance to "the center". Listicles are written for a generic tourist. But most people already know what they like. They just say it by example: _"I want somewhere like the Mission"_ or _"something like Kreuzberg, not Mitte."_ Feels Like takes that example as the input.

Answering it needs the same description of street life in every city, which is what Overture's Places data offers: about 800,000 cafés, bars, galleries, shops, parks and schools across these 20 cities, under one schema. The same screen also helps someone moving to a new city.

## How it works, in one paragraph

Every hexagon (H3, resolution 9) in every city is described by what lies within a 10-minute walk, meaning the hexagon plus two rings (about 2 km²). That description has two parts:

- **The mix of places,** counted in 16 street-level groups.
- **Four character traits:**
  - how busy it is;
  - how independent its businesses are (share without a brand);
  - how well it is served by transit;
  - how much of it is park.

Busy, independent and transit are **percentiles within the area's own city**, so "the liveliest 10% of Lisbon" can be compared with "the liveliest 10% of Chicago" even though Overture covers the two cities differently. Two areas are compared with:

- a weighted Hellinger distance on the mix (which compares proportions, not totals);
- plus the trait differences.

The result becomes a % score. The app then explains each match in plain words, using each group's share relative to the all-cities average. It shows what the two areas share, how they differ, side-by-side counts, real example places, and the nearest hotels.

You can start from an exact spot rather than a neighborhood name: an address, a street, a café or hotel, coordinates, a map link, or your location. You can also check specific places in the destination (the flat you're eyeing, a hotel) against the original. Both run on a street and address index built from Overture's `addresses` and `transportation` themes, served as static files like everything else: there's no geocoding service behind the search.

## Key trade-offs and cuts

- **20 hand-picked cities, precomputed, served as static files.** No backend means nothing to run, nothing to rate-limit and instant answers: ranking all ~5,000 New York hexagons takes about 3 ms. The cost is that a new city needs a pipeline run: add a bounding box, then fetch and build.
- **An explainable formula, not a learned embedding.** There's no ground truth for "feels like", so I chose a metric I can explain and inspect card by card. I keep it honest with sanity tests: every famous neighborhood is its own best match, downtowns match downtowns, quiet streets match quiet streets, and the known twins appear. I also eyeball an eval report (`npm run eval`).
- **Street-level places only.** Overture's places include lots of registry-sourced offices, clinics and B2B listings, unevenly by country: in our London box only 52% of places have confidence ≥ 0.6, against 82% in Tokyo. I keep confidence ≥ 0.6, open places only, deduplicated, in categories a visitor would notice. Offices, health and professional services are out.
- **Within-city percentiles.** This makes cities with uneven coverage comparable. It also means "busy" is relative: the busiest part of Copenhagen is not Midtown.
- **Names are approximate.** Overture's neighborhood _areas_ are patchy, but its neighborhood _points_ are rich, so each hexagon takes the name of the nearest weighted point. Districts beat tiny micro-neighborhoods, and noisy names are filtered out: single squares, housing blocks, community boards.
- **Outlines, not a heatmap.** The first version shaded every hexagon by score, and the city disappeared under a wall of blue. The map now outlines only the areas worth a look: _closest_ (within 5 points of the best) and _also similar_ (within 12, reaching down to the weakest numbered pick, never more than 8% of the city), as soft fills with crisp edges, merged into shapes rather than drawn cell by cell. Pointing at any spot still shows its score. I kept the full shading behind a legend checkbox for a while, then cut it: one clear way to read the map beats an option nobody needs.
- **A street map from OpenStreetMap, with an all-Overture fallback.** The first version drew a basemap cut from Overture's own tiles (pruned at the protobuf level to 8 MB for all 20 cities). It needed no keys, but it had no buildings and few street names, so you couldn't tell where a match actually was. The default is now OpenFreeMap's Positron (free, no API key, OpenStreetMap data). If it doesn't answer within 6 seconds, the app switches to the Overture extract, which still ships with it. An outage costs detail, not the app, and an end-to-end test blocks OpenFreeMap to prove it. Everything the matching uses is Overture.
- **A map that shows the evidence, not just the verdict.** The cards say "a bar scene"; the map shows the bars. Around the open match, its places are dots, colored by what _your_ neighborhood is known for (Kreuzberg's bars, galleries and cafés, keyed in the legend), with places to stay as small bed icons. Your neighborhood sits beside it at exactly the same scale, pins carry their name and score, and moving to a far city is a short flight over the globe. Each is capped to stay readable: dots only around the open match, at most 15 places to stay, a pin label hidden rather than overlapping, the inset on desktop only, no flight under reduced motion.
- **Address search without a geocoder.** I could have called a public geocoder, but [Nominatim's usage policy](https://operations.osmfoundation.org/policies/nominatim/) allows one request a second for a whole application and rules out client-side autocomplete, and [Photon](https://github.com/komoot/photon)'s public server is meant for light use. Either would also be the one moving part in a site with no backend. Instead the pipeline turns Overture's addresses (house numbers) and road segments (street names) into a small index per city: 54–444 KB gzipped, fetched only when you search that city. Street names are matched to addresses with accent folding, per-country abbreviations ("Str.", "Av.", "R.") and ordinals ("W 45th St"), and numbers are kept as runs per hexagon. That's enough to place [15 landmark addresses in 14 cities](web/src/lib/streets.test.ts) within 400 m on the first suggestion (median about 90 m). An address that exists twice, like 350 5th Avenue in Manhattan and in Brooklyn, offers both, nearest the city's busiest area first. The costs: no typo tolerance beyond prefixes and abbreviations; a house is placed to within a hexagon or two, which is all a 10-minute-walk score needs; and London has no addresses in Overture, so there you get streets by neighborhood instead. Airbnb-style links carry no location, and the box says so.
- **Checked places are scored like any spot.** A place you check gets the score of its hexagon's 10-minute walk, its rank in the city ("more like Kreuzberg than 86% of Lisbon"), whether it falls in a highlighted area, and its distance to the nearest match. Because walks overlap, places a few hundred meters apart score alike, and the box says that too. Up to five at once, lettered A–E on the map and kept in the link.
- **Pinned to release `2026-11-18.0`** for reproducibility. The next quarterly release (`2026-12-16.0`) carries breaking schema changes.
- **Deliberately cut:** rent and prices, safety, noise, opening hours, reviews (none of these are in Overture, and the app says so); booking (hotels link out); accounts and saved lists (a shareable URL covers sharing instead); a dark theme.

**Where it goes next:** the same engine answers two business questions. _Lookalike locations_: "where else looks like the block around our best store?" _Gap finding_: "what do this area's twins have that it doesn't?", for example a neighborhood with every ingredient of a café street except the cafés.

---

## Using it

1. **A neighborhood you love.** Search one of about 4,400 named neighborhoods (accents optional), or type an address with its city ("Oranienstraße 12, Berlin", "350 5th Ave, New York, NY 10118"), a street, a café or hotel, coordinates, or a Google, Apple or OpenStreetMap link. You can also tap **Use my location**, tap a well-known neighborhood, or zoom into any city and click a spot. An exact spot gets a pin on the map.
2. **Where are you going?** Pick a city, or "Elsewhere in <same city>" if you're moving.
3. **Read the matches.** The map frames the three closest areas, numbered and named, with every similar part of town outlined. Around the open match you see its places, colored by what your neighborhood is known for, and its places to stay; your neighborhood sits in the corner at the same scale, so you can compare them block for block. Point at a place in a card to find it on the map. Each match comes with what's shared (✓), what's different (≠), counts within a 10-minute walk, example places and hotels a few minutes away. Tap **What matters most?** (Cafés, Food, Nightlife…) to re-rank. Click anywhere on the map to see how that spot compares. **Copy link** shares the exact view.
4. **Have a place in mind?** Type an address, a hotel's name or a map link in the destination, or paste a list of them, and each gets a lettered pin and a card: its score, how it ranks in the city, whether it's in a highlighted area and how far it is from the matches.

![Starting from Oranienstraße 12 in Berlin and checking two places in Lisbon: Rua Augusta 100 and the Hotel Avenida Palace, each with a lettered pin on the map and a card with its score, how it ranks in Lisbon, and its distance from the matches](docs/screenshot-check.png)

## Repository

```
pipeline/            Python: Overture → the static files the app reads
  overture.py        release pin, S3/tile URLs, DuckDB connection (anonymous S3)
  cities.py          the 20 cities (bounding boxes) and the well-known picks
  groups.py          Overture basic_category → 16 place groups
  fetch.py           1. bbox-filtered Parquet slices per city (places, parks, transit, neighborhoods,
                        named roads, addresses)
  build_cities.py    2. per-hexagon fingerprints, names, example places, lodging → web/public/data
  build_streets.py   2b. street names matched to addresses, runs of house numbers → data/streets/
  extract_basemap.py 3. pruned extract of Overture's PMTiles → basemap.pmtiles (the fallback street map)
  extract_world.py   4. simplified country outlines for the fallback's zoomed-out view → world.json
  tests/             pytest: names, dedupe, labels, percentiles, tile pruning, ring decoding,
                     street-name matching and house-number runs
web/                 Vite + React + TypeScript + MapLibre GL + h3-js
  src/lib/           matching (match.ts), explanations (explain.ts), map zones (zones.ts),
                     places around a match (around.ts), pin labels (pins.ts),
                     street and address search (streets.ts), what a typed line means (lookup.ts),
                     coordinates and map links (places.ts), checked places (checks.ts),
                     basemap + fallback (style.ts), decoding, search, URL state
  src/components/    MapView, InsetMap (the original at the same scale), SearchBox, MatchCard
  src/lib/*.test.ts  Vitest: unit tests + sanity tests on the real data
  e2e/               Playwright: user flows, the map, addresses and checked places
                     (app, map, places .spec.ts) on desktop and phone, plus axe accessibility scans
  scripts/images.mjs regenerates the README screenshots and the link-preview card from the real app
.github/workflows/   CI: all tests, then deploy to GitHub Pages
docs/TECHNICAL.md    the long technical write-up
```

## Running it

The generated data is committed, so the app runs straight after cloning:

```sh
cd web && npm ci && npm run dev        # http://localhost:5173
```

Rebuilding the data from Overture (Python 3.11+; reads the public bucket anonymously and caches about 170 MB of Parquet in `.cache/`):

```sh
pip install -r pipeline/requirements.txt
make data      # fetch → build_cities → build_streets → extract_basemap → extract_world
```

Tests:

```sh
make test      # pytest (102) + type-check + Vitest (259, incl. 115 checks on the real data)
make e2e       # Playwright on desktop + phone against a production build
cd web && npm run eval                       # print famous neighborhoods' twins across cities
cd web && npm run images                     # README screenshots + link-preview card (with `npm run preview` running)
BASE_URL=https://ysaid1.github.io/feels-like/ npx playwright test   # against the live site
```

If DuckDB can't download its extensions (for example behind a proxy), set `DUCKDB_EXTENSION_FILES` to a folder containing `httpfs.duckdb_extension` and `spatial.duckdb_extension`.

## Data and credits

Places, addresses, land use, transportation (streets and transit), infrastructure, divisions and the fallback base tiles come from the **Overture Maps Foundation**, release `2026-11-18.0`, which includes data © OpenStreetMap contributors (ODbL) and other sources under their licenses. See [Overture's attribution guide](https://docs.overturemaps.org/attribution/).

The street map is [OpenFreeMap](https://openfreemap.org)'s Positron style: © [OpenMapTiles](https://www.openmaptiles.org/), data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors.
