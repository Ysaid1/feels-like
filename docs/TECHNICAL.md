# Feels Like: technical write-up

What I built, how it works, and why it is built this way. The [README](../README.md) is the short version; this is the long one.

**In one line:** a static web app that describes every walkable hexagon in 20 cities by what is within a 10-minute walk, using Overture Maps data, and finds the hexagons in another city that read the same, with reasons a person can check.

| | |
|---|---|
| Data | Overture Maps release `2026-11-18.0`: places, land use, infrastructure, divisions, addresses, transportation |
| Scale | 20 cities, 806,861 street-level places, 36,635 comparable hexagons, 4,383 searchable neighborhood names, 26,306 places to stay, 94,605 streets with 6.8 million house numbers behind them |
| Pipeline | Python 3.11+ (CI on 3.13), DuckDB 2.0.1 (reads Overture's S3 bucket anonymously), h3, shapely, a hand-rolled PMTiles extractor |
| App | Vite 8, React 19, TypeScript, MapLibre GL 5, h3-js, pmtiles. No backend. |
| Speed | Ranking all 4,939 New York hexagons against a source: 2.7 ms median in Node. Decoding a city: 4 ms. |
| Payload | 438 KB gzipped JS (mostly MapLibre), 62 KB gzipped index, 76–433 KB gzipped per city and 54–444 KB per city's street index, each loaded on demand |
| Tests | 102 pytest, 259 Vitest (115 of them on the real data), 67 Playwright runs on desktop + phone with axe accessibility scans |

---

## 1. The problem, and why this one

The take-home asked for a web app on Overture data that solves a real problem. Overture's strength is _one schema for the whole world_: a café in Lisbon and a café in Chicago are described the same way. The products that need exactly that are the ones that compare places across cities, which is hard to do with any single local data source.

The problem I picked is the travel one: **"where in this city should I stay?"** Hotel sites sort by distance to a center; guides are written for a generic tourist. But people describe what they want by example ("somewhere like the Mission", "like Kreuzberg, not Mitte"), so the app takes the example as the input:

1. pick a neighborhood you love (search, a featured chip, or click a map),
2. pick a city,
3. get the three areas that feel most like it, each with what they share, how they differ, real counts, real example places, and the nearest places to stay.

The same screen serves someone moving cities ("Elsewhere in Berlin" searches the same city, skipping the area itself).

The user brief I worked to was "simple and easy to use". That ruled out a dashboard of sliders: the whole app is two choices and a result, with one optional control ("What matters most?") for people who care about cafés more than bars.

---

## 2. Architecture

```
Overture S3 (GeoParquet, release 2026-11-18.0)          Overture PMTiles (x-ray tiles)
        │  DuckDB, bbox-pruned reads                              │  HTTP range requests
        ▼                                                         ▼
pipeline/fetch.py ── .cache/*.parquet (~170 MB)          pipeline/extract_basemap.py
        │                                                 pipeline/extract_world.py
        ▼                                                         │
pipeline/build_cities.py, build_streets.py                        │
        │                                                         │
        ▼                                                         ▼
web/public/data/index.json, cities/<slug>.json (10 MB),   basemap.pmtiles (8.5 MB), world.json
  streets/<slug>.json (2.7 MB gzipped in all)
        │
        ▼  committed to the repo; CI never touches Overture
Vite build ── GitHub Pages (static files) ── browser: decode, rank, explain, draw
```

**Why no backend.** The question has a small, fixed universe: 20 cities, ~37,000 hexagons, a 20-number fingerprint each. That fits in static JSON, and comparing one fingerprint against every hexagon in a city takes a few milliseconds in the browser. A server would add hosting, cold starts, rate limits and a failure mode, and buy nothing. The cost is that adding a city means re-running the pipeline; for a take-home with a fixed list of cities that is the right trade.

**Why commit the generated data.** The app runs straight after `git clone && npm ci && npm run dev`, CI is fast and deterministic, and a reviewer doesn't need AWS-shaped network access to see it work. The pipeline is still there and reproducible from a pinned release.

---

## 3. The data pipeline

All of it is in `pipeline/`. Run with `make data`.

### 3.1 Reading Overture (`overture.py`, `fetch.py`)

- **Pinned release** `2026-11-18.0`. The next quarterly release (`2026-12-16.0`) carries breaking schema changes, so "latest" would not be reproducible.
- **DuckDB with an anonymous S3 secret.** An explicit empty secret also stops DuckDB from picking up unrelated AWS credentials from the environment, which the public bucket would reject. `DUCKDB_EXTENSION_FILES` lets it run where extensions can't be downloaded.
- **Bounding-box pruning.** Each query filters on Overture's `bbox` struct (`bbox.xmin <= east AND bbox.xmax >= west …`), which lets DuckDB skip whole Parquet row groups instead of scanning the world.
- **Six slices per city**, each column-trimmed and cached as zstd Parquet so the build never touches S3 again:

| Slice | Overture theme/type | Filter | Used for |
|---|---|---|---|
| places | `places/place` | bbox | everything people see |
| parks | `base/land_use` | `subtype = 'park'` or park-like classes, polygons only | the "green" trait |
| transit | `base/infrastructure` | `subtype = 'transit'`, bus/rail/subway/tram/ferry stops | the "transit" trait |
| hoods | `divisions/division` | `neighborhood`, `macrohood`, `microhood` points | names and search |
| streets | `transportation/segment` | `subtype = 'road'` with a primary name; one point per segment (its middle vertex) and its class | street names, address search |
| addresses | `addresses/address` | a street name present | house numbers, address search |

The 20 bounding boxes (`cities.py`) cover each city's dense core, not the metro. The app compares walkable urban areas; outer suburbs mostly add cells that are too sparse to compare.

### 3.2 Which places count (`build_cities.py`, `groups.py`)

This is where most of the judgment is. Overture's places theme mixes street-level venues with business-registry listings (offices, clinics, B2B services), and the mix is very uneven by country: in our London box only 52% of places have confidence ≥ 0.6, against 82% in Tokyo. Counting everything would make "busy" mean "well covered by registries".

So a place counts only if it is:

- **confident**: `confidence >= 0.6`;
- **open**: `operating_status` is open or missing;
- **named**: a real name, longer than one character;
- **street-level**: its `basic_category` is one of 84 categories mapped into **16 groups** a visitor would notice (cafés, restaurants, bakeries & quick bites, bars, clubs & live music, fashion, books/vintage/gifts, everyday shopping, groceries, galleries/museums/theaters, historic sights, gyms, everyday services, parks & playgrounds, schools & libraries, hotels). Offices, health and professional services are left out on purpose;
- **not a duplicate**: Overture conflates sources but duplicates remain, so same normalized name + same group within 40 m collapse to the most confident one.

### 3.3 The fingerprint of a hexagon

Every **H3 resolution-9** hexagon (~0.1 km², ~350 m across) is described by what lies in it **and the two rings around it**: 19 hexagons, ~2 km², a radius of roughly 600 m. That is about a 10-minute walk, the scale at which a neighborhood "feels" like something. A hexagon needs at least 30 counted places in that disk to be comparable at all, which leaves 36,635 hexagons across the 20 cities (from 740 in Amsterdam's core to 5,003 in Los Angeles).

Each hexagon stores 20 small integers:

1. **16 group counts** in the walk disk.
2. **Busy**: total places in the disk, as a percentile **within its own city**.
3. **Independent**: share of places without a brand (Overture's `brand.names.primary` / `brand.wikidata`), as a within-city percentile.
4. **Transit**: stops in the disk (named stops within 80 m of each other count once: two sides of a street, platforms of one station), as a within-city percentile.
5. **Green**: share of the disk covered by parks. Park polygons are filled with resolution-10 H3 children and rolled up to their parents, which is fast and good enough at this scale.

**Why within-city percentiles.** Overture's coverage differs by country, so raw counts don't compare: a Lisbon street can be as lively as a Chicago one and still have half the listings. "The busiest 10% of Lisbon" does compare with "the busiest 10% of Chicago". The cost is that "busy" is relative: the busiest part of Copenhagen is not Midtown. The README says so.

### 3.4 Names (the hard, unglamorous part)

A match is useless if it's called "891f18b25b3ffff". Overture's neighborhood _areas_ are patchy, but its neighborhood _points_ are rich, so each hexagon takes the name of the best nearby point:

- score = distance ÷ weight, where macrohoods weigh 1.5, neighborhoods 1.0 and microhoods 0.75, so a district beats a closer micro-neighborhood;
- only points within 1.6 km count; otherwise "Near ⟨nearest⟩" within 5 km;
- names are cleaned with tested rules: Tokyo's numbered blocks (`Koenji-minami 2` → `Koenji-minami`), single squares and plazas (with an allow-list for real neighborhoods like Union Square or Alexanderplatz), housing blocks ("Ada Kennedy Court", with Earl's Court allowed), admin units ("Community Board 3", arrondissements), and borough-sized names ("Brooklyn") that describe too much to be useful.

The same cleaned names, merged per name, become the **4,383 searchable neighborhoods**.

### 3.5 Example places and places to stay

- **"Around here"**: up to five named places per hexagon, each linking to a Google Maps search for it, from the hexagon itself and topped up from its first ring. Independent places first, one per group in a characterful order (café, bar, restaurant, culture, shops…), and no registry-style names ("SAFEWAY #0667", "ACME HOLDINGS LLC", all-caps, mis-filed dentists and law firms).
- **"Places to stay"**: hotels, hostels, B&Bs, inns and resorts. Short-term rentals of unknown standing, campgrounds, dorms, student halls, apartments and senior living are left out (a dorm turned up in testing, hence the rule). The app shows the three nearest within 0.8 km, with a walking time (4.8 km/h, ×1.25 for streets not being straight lines), linking to the place's website if it has a safe `http(s)` one, else a Google Maps search.

### 3.6 Output format

Each city is one JSON file in a columnar layout: `cells` (H3 ids), a flat `features` array of 20 integers per cell, label indices into a deduplicated `labels` list, and parallel arrays for places and lodging. This keeps New York at 1.3 MB raw / 433 KB gzipped, decodes in ~4 ms, and needs no parser beyond `JSON.parse`. `index.json` (62 KB gzipped) holds the city list, bounding boxes, the all-cities **baseline** share of each group, the featured picks and the searchable names, so the landing page and search work before any city loads.

### 3.7 Streets and addresses (`build_streets.py`)

The search box takes addresses ("Oranienstraße 12", "350 5th Ave", "Carrer de Mallorca, 401") and places to check in the destination, without a geocoding service (why: section 5.2). Two Overture themes supply it, and neither is enough alone:

- **`transportation/segment`** has every named street, spelled the way people write it ("Rua Castilho", "West 45th Street"), in all 20 cities, but no house numbers.
- **`addresses`** has 6.8 million house numbers in 19 of the 20 cities (Overture has no addresses for the UK, so London gets streets only). They're spelled the way each national registry does: "R CASTILHO", "W 45TH ST", "CL DE MALLORCA".

`build_streets.py` gives each address street the name of the road segment it runs along:

1. **A canonical key per name.** Fold accents and ß/æ/ø, expand abbreviations per country (US "W"→west and "ST"→street, with a leading "St" read as Saint in multi-word US and Canadian names; PT "R"→rua; ES "CL"→calle; DE "Str."→straße; FR "Bd"→boulevard; IT "V."→via…), drop small words ("de", "der", "of"), unify street-type words across languages, and reduce ordinals ("78th"→"78"). Ordinals alone took New York's match rate from 72% to 99%.
2. **The same key** gives the match, preferring a segment near the addresses (in their hexagons or the ring around them). Failing that, the closest-spelled name among the segments nearby wins if `SequenceMatcher` rates it ≥ 0.8 ("CALLE ARAGON" → "Carrer d'Aragó"), but only when both are the same kind of street, so an "avenue" never takes a "street"'s name.
3. **Junk is dropped**, such as Mexico City's "CALLE NINGUNO" ("no street") and "RASGO MANZANA" (a block feature), along with motorways, footways, service roads and tracks.

Each street is then stored as **one entry per hexagon and run of house numbers**: a point on the street there, plus the lowest and highest number. A run breaks where the numbers jump by more than max(30, 25% of the last number). That keeps horseshoe numbering apart: Berlin numbers up one side of a street and back down the other, so 1 and 205 face each other. Coordinates are stored as integer offsets of 1/10,000° from the city's south-west corner. The result is 94,605 streets and 321,760 entries, 84% of them with numbers: 54 KB gzipped for Copenhagen, 444 KB for Los Angeles, 2.7 MB for all 20, each fetched only when someone searches that city. 59 pytest cases cover the keys (per country), the kind check, the junk filter and the runs.

### 3.8 The fallback basemap, cut from Overture's own tiles (`extract_basemap.py`, `extract_world.py`)

Overture publishes one PMTiles archive per theme per release: "x-ray" tiles with every attribute of every feature, ~560 GB in total. We need a few hundred tiles over 20 cities and a handful of layers. For every z/x/y over the cities at zoom 10–13 the extractor:

1. fetches the tile from each theme archive with HTTP range requests (directory lookups cached),
2. prunes layers and attributes the style never reads **at the protobuf level**, so geometry bytes are copied untouched,
3. **concatenates** the pruned theme tiles into one tile. Protobuf repeated fields append when messages are concatenated, so the result is a valid vector tile with no re-encoding,
4. writes one 8.5 MB PMTiles archive the browser reads with range requests from any static host.

`extract_world.py` decodes the z0 divisions tile, rebuilds country polygons from the MVT rings (exterior = negative signed area in tile coordinates; getting that backwards silently kept only 20 of 176 countries, and a test now pins the orientation), simplifies them and writes a 238 KB `world.json` for the zoomed-out view.

---

## 4. Matching

All of it is in `web/src/lib/match.ts`, about 150 lines.

### 4.1 Distance

```
distance(a, b) = 0.65 × mix(a, b) + 0.35 × traits(a, b)          ∈ [0, 1]

mix    = weighted Hellinger distance between the two 16-group share vectors
traits = weighted mean |difference| of busy (1.5), indie (0.5), transit (0.6), green (0.8)
         with green scaled as min(1, 2 × share): 50% park is already "very green"
```

**Why Hellinger.** The mix of places is a distribution, and the question is whether two distributions look alike regardless of size: a busy and a quiet area can share the same character. Hellinger compares proportions, is bounded in [0, 1] and is a true metric. Its square root tempers the biggest groups (restaurants are a large share everywhere), so smaller but telling groups like bars or galleries still register. And it stays finite when a group is missing on one side, unlike KL divergence, which is also asymmetric.

**Why these weights.** Busyness defines how a place feels more than anything else, so it weighs most. The weights and the 0.65 / 0.35 split are judgment calls, checked against the evaluation report (below): famous pairs should land sensibly, and no single trait should decide a match on its own.

**"What matters most?"** (Cafés, Food, Nightlife, Shopping, Culture, Parks) multiplies the weight of the matching groups, and for Parks the green trait, by 3. The ranking re-runs instantly; the choice lives in the URL.

### 4.2 Score

`score = 100 × (1 − distance / 0.55)`, clamped to 0–100. The scale is calibrated on real data: a near-identical area scores 95+, a good cross-city twin 75–88, the median hexagon about 45. Cards also say it in words ("Very similar" ≥ 80, "Similar" ≥ 70, "Somewhat similar" ≥ 60, else "Loosely similar") so 74% means something without a key.

### 4.3 Three distinct answers

The best three hexagons are almost always neighbors on one street, which would be one answer shown three times. So the picker walks the ranking and takes a hexagon only if it is ≥ 1.5 km from every pick so far **and** carries a different neighborhood name (falling back to distance alone if names run out). Searching the area's own city skips everything within 2 km of the original.

### 4.4 Explanations

Every match says why, in words a person can verify against the counts shown beside them:

- **Lift** = a group's share in the area ÷ its share across all cities. A group _stands out_ at lift ≥ 1.25 with at least 5 places.
- **Shared (✓)**: groups that stand out in both areas, plus character tags both share (busy, calm, mostly independent, lots of parks, great transit).
- **Different (≠)**: the two biggest ratio gaps (≥ 1.8× either way, where the larger side has at least 8 places), down-weighted for things a visitor notices less (schools × 0.5, services × 0.6, gyms × 0.7, big stores × 0.8), plus busier/quieter and greener/less green.
- **"Within a 10-minute walk"**: a small table of the real counts for the groups that characterize the pair.

### 4.5 Keeping it honest: the evaluation

There's no ground truth for "feels like", so I chose a metric I can explain and inspect, then checked it two ways:

- **Sanity tests on the real data** (`realdata.test.ts`, run in CI): every famous neighborhood is its own best match (100%); searching a neighborhood's own city never returns anything within 2 km of it; downtown San Francisco's best match in each city is among that city's busiest 15%; the quiet Outer Sunset's matches are all in the quieter half; Wicker Park → New York includes Williamsburg; the median best-twin score across famous neighborhoods sits in 70–90; ranking New York stays under 50 ms.
- **An eval report** (`npm run eval`) printing famous neighborhoods' top twins in every city, which I read line by line. A sample:

| From | Top matches |
|---|---|
| Kreuzberg | **London**: Haggerston 85, Chalk Farm 80, Bethnal Green 78 · **New York**: Ridgewood 85, Lower East Side 80, Greenpoint 79 · **Paris**: Popincourt 82 |
| Mission District | **Berlin**: Boxhagener Kiez 88 · **Mexico City**: Roma Sur 85 · **New York**: Gowanus 87, Greenpoint 82, Williamsburg 81 |
| Le Marais | **London**: Holborn 82, Shoreditch 81, Soho 81 · **Berlin**: Spandauer Vorstadt 85 · **New York**: Little Italy 85 |
| Shoreditch | **Paris**: Bastille 86, Sentier 83 · **Berlin**: Bergmannkiez 84, Rosenthaler Vorstadt 83 |
| Roma Norte | **New York**: East Village 86 · **Lisbon**: Lapa 84 · **Berlin**: Friedrichshain 83 |

It also shows the weak spots honestly (section 8).

---

## 5. The app

`web/src/`: `App.tsx` (state and layout), `components/` (MapView, SearchBox, MatchCard), `lib/` (pure, unit-tested logic).

### 5.1 State and sharing

The whole view lives in the URL hash: `#from=berlin&at=891f18b25b3ffff&name=Kreuzberg&to=lisbon&focus=nightlife`. Starting from an exact spot adds `pt=lat,lon` (the pin), and each place being checked adds `check=lat,lon,label` (at most five, dropped when the destination changes, since they belong to its city). Any view can be shared with **Copy link**, the tab title says what a link shows ("Kreuzberg → Lisbon · Feels Like"), a link pasted into an open tab is followed, and a broken or stale link (unknown city, invalid H3 cell, unknown focus) is validated and falls back to the landing page instead of crashing. On a phone, a shared link scrolls straight to the matches.

A shared link also previews well: `index.html` carries Open Graph and Twitter tags pointing at a 1200×630 card (`web/public/og.png`), so Slack, iMessage, LinkedIn and X show the product, not a bare URL. The card isn't a mock-up: `npm run images` opens the real app on Kreuzberg → Lisbon, captures the map, and sets it beside the real top three. The same script regenerates the README screenshot. Tests check that the tags use absolute URLs, that the image exists at the size the tags declare, and that the card's names and scores are still what the app answers. The README's one-click examples are tested the same way (`readme.test.ts`): each link is parsed exactly as the app parses it, ranked, and compared with the three answers the table promises.

### 5.2 Search: neighborhoods, addresses, places, points

One accessible combobox (ARIA listbox, `aria-activedescendant`, arrow keys, Enter, Escape) takes whatever someone has to hand. Each suggestion says what kind of thing it is (Neighborhood, Address, Street, Place to stay, Café…) and where it is ("Kreuzberg, Berlin"):

- **Neighborhoods**: the 4,383 names plus the featured picks, by accent- and punctuation-insensitive token-prefix matching ("gracia" finds Gràcia). Names beat city names, and a bare city name lists that city's well-known neighborhoods.
- **Addresses and streets** (`streets.ts`, `lookup.ts`), from the index in 3.7. The city comes from the line itself: copied addresses name it after the street ("350 5th Ave, New York, NY 10118, USA", "Rua Augusta 100, 1100-053 Lisboa"), and the parser reads comma-separated parts, postcodes, state codes, aliases (NYC, CDMX, Lisboa, København) and a city typed at the end. Otherwise it uses the city on the map. Without either, the box asks for one. Any number in the line can be the house number, so "Oranienstraße 12" and "12 oranienstr" both work. A number that belongs to the name stays in the name ("west 45" is West 45th Street, not number 45 on West Street), and "n.º", "Nr." and ranges ("263-267") are understood. A number on a known run is exact; otherwise the nearest numbers stand in, marked "Address, near", but only when no street has the number at all. One name can be two streets: New York has a 5th Avenue in Manhattan and in Brooklyn, Boston and Cambridge each have a Beacon Street. Each distinct place is offered, the one nearest the city's busiest hexagons first, since that's what a visitor most likely means. A street without numbers is offered once per neighborhood it crosses.
- **Named places** in that city: places to stay first (most pasted listings are hotels), then cafés, bars, shops…
- **Coordinates and map links** (`places.ts`): "52.4986, 13.4233", "38.7118 N 9.1305 W", Google Maps place, view and search links (a place link's own `!3d…!4d…` beats the view center), Apple Maps, OpenStreetMap and `geo:` URIs. A pair is read latitude-first, the way map apps copy it, with the swapped reading offered when it's also valid. A point outside our cities says how far the nearest one is ("about 240 km from Berlin"). A link with no location in it (an Airbnb listing, say) says that instead of failing silently.
- **Use my location** asks the browser once (no tracking), starts from where you are if that's in one of our cities, and otherwise says how far the nearest is. A refused or failed request falls back to the search box with a note.

Anything exact (an address, a place, a point, your location) is pinned on the map as a ringed dot with its name, and the comparison uses the hexagon it's in, or the nearest comparable one within 1.2 km. Otherwise the box explains why it can't ("not enough places on the map around here").

**Why no geocoding service.** The obvious alternative was a public geocoder. [Nominatim's usage policy](https://operations.osmfoundation.org/policies/nominatim/) allows at most one request a second for a whole application and forbids building client-side autocomplete on it. [Photon](https://github.com/komoot/photon)'s public instance is meant for light use. Either would be the one moving part in an app that otherwise has none, and I couldn't check their CORS behavior from where I built this. The Overture index answers as you type with no network round trip and works offline once loaded. It's tested against the real data like everything else: 15 landmark addresses in 14 cities (the White House, the Empire State Building, the Anne Frank House, the Sagrada Família, the Reichstag…) land within 400 m on the first suggestion, with a median of about 90 m. The costs are in section 8.

### 5.2b Checking a place

Below the matches, **Have a place in mind?** takes an address, a hotel's name, a neighborhood or a map link in the destination, or a pasted list of them, one per line. Pasting is intercepted before the browser flattens the newlines. Each place (`checks.ts`) gets:

- **the score of its hexagon** (or the nearest comparable one within 0.6 km; past that it says there are too few places to compare);
- **its rank in the city**: "More like Kreuzberg than 86% of Lisbon", the share of the city's hexagons it beats;
- **where it stands**: in a closest-match area, in an also-similar one, or outside them, and how far it is from the nearest numbered match ("1.3 km from match 3, Graça");
- **the same card as a match**: ✓/≠ tags, counts, places around it, places to stay, with its places on the map when open.

On the map each is a lettered square pin (A–E), distinct in shape from the round numbered matches, and keyed in the legend. Since scores describe a 10-minute walk, places a few hundred meters apart score alike, and the hint under the box says so rather than inventing precision. A place in another city ("That's in Berlin…"), a point outside the city ("about 12 km outside Lisbon"), a sixth place, or a pasted line that can't be placed each get a plain answer.

### 5.3 The map

This went through one real redesign, driven by feedback, and it's the part I'd point a reviewer to for craft.

**Version 1** shaded every hexagon in the destination by score over a minimal self-hosted Overture basemap. The feedback: _"the cities have so much color I can't see much… I can't see anything but the name of the big city."_ That was right: a full-city heatmap answers "how similar is every spot?", which nobody asked; the question is "where should I look?", and the heatmap hid the streets that answer it.

**Version 2**, what ships:

- **Outlined zones instead of a heatmap** (`zones.ts`, `geo.ts`). Only two tiers are drawn: _closest_ (within 5 points of the best score) and _also similar_ (within 12, reaching down to the weakest numbered pick so every pin sits in a zone, and never more than 8% of the city). Hexagons in each tier are merged with `cellsToMultiPolygon` into outlines, so they read as areas, not a grid; the similar shape contains the closest one, so they nest without gaps. Soft fills (two steps of one blue ramp at 30%) under crisp edges keep the streets and names readable underneath. Measured on the featured neighborhoods against every other city: about 5–50 "closest" and 50–130 "similar" hexagons, a focused picture in every city.
- **Every spot is still inspectable.** An invisible full-city hexagon layer is the hover and click target: pointing at any spot shows "Name · 64% similar"; clicking adds a card explaining it. For a while a legend checkbox brought the full shading back; I removed it, because one clear way to read the map beats an option nobody needed, and every spot's score is still one hover away.
- **A real street map.** OpenFreeMap's Positron (OpenStreetMap data, free, no key) adds buildings, street names and neighborhood names. Our layers go under its first label layer, so labels stay on top of the zones. I adapt the style in code: our 20 city dots own the world view (Positron's own city names appear from zoom 9.5, country names from zoom 3, so "Denm●rk" never happens), road shields check that a number exists before comparing it (the stock style logs a warning per unnumbered road), and an unused relief raster source is dropped so it never loads.
- **A fallback that keeps the app alive.** `loadBasemap()` fetches the Positron style with a 6-second timeout and validates it. On any failure (network, HTTP error, not a style, timeout) the app uses the self-hosted Overture basemap from 3.8, which ships with the app. An outage costs detail, not the app. This is covered by unit tests for every failure path and an end-to-end test that blocks OpenFreeMap entirely.
- **The camera frames the answer.** Once matches are known, the map fits the three picks plus room for their walk areas (not the whole city bounding box), and does so again when the picks change or the city is chosen again.
- **Pick mode is quiet too.** No tint: the hovered spot is highlighted and its 10-minute-walk outline is drawn, so you can see exactly what "around here" will mean before clicking.
**Version 3: the map shows what the cards claim.** A card said "a bar scene"; you had to trust it. Now the map shows the evidence, compares the two places directly, and makes the jump between cities legible:

- **The places around the open match** (`around.ts`). Every named example place within the open match's walk area is a dot, and up to 15 places to stay are small bed icons (from zoom 12.5, so they don't crowd the overview). Dots are kept to the hexagons of the walk outline, so none float outside the outline they belong to. The places behind what the _original_ is known for are colored: its standout groups (`standouts()` in `explain.ts`, the same ones its description names) get the first three hues of a fixed order, so in Lisbon you see Kreuzberg's bars in orange, galleries in green and cafés in violet, keyed in the legend and marked with the same dot on the original's chips and on each card's ✓ tags. Everything else is gray. The three hues pass a color-vision-deficiency validator against the light basemap (worst pair ΔE 12.6 in OKLab under deuteranopia, target ≥ 8). Two sit just under 3:1 contrast against white, so a dot's identity never rests on color alone: each has a white ring, names itself on hover, and the cards list the same places in text. Clicking a dot opens it (a Google Maps search, or the hotel's own site). Pointing at a place in a card's lists finds it: its dot grows and its name appears beside it. Cards and map list the same places to stay.
- **Labeled pins** (`pins.ts`). Each numbered pin carries "São Bento · 79%". Labels are placed greedily in priority order, open match first: right of the pin if the label stays inside the map without covering any pin or earlier label, else left, else hidden. Placement reruns on every camera move, throttled to one per frame. Unit tests cover each case plus a property test over 300 random layouts (no label ever overlaps a pin or a label, or leaves the map). The label is `aria-hidden`; the pin button's own name already says it.
- **The original at the same scale** (`InsetMap.tsx`). On desktop, an inset shows the original's walk area with its own colored places, at exactly the main map's meters per pixel. Web Mercator stretches by 1/cos(latitude), so the inset's zoom is `zoom + log2(cos(lat_dest) / cos(lat_src))`: Kreuzberg at 52.5° N is drawn 0.36 zoom levels further out than São Bento at 38.7° N to be the same size. It follows the main map's zoom, folds away (and stays folded from city to city), and is left out on phones (no room) and when the matches are in the original's own city. The end-to-end test reads both maps' zoom and latitude and checks that meters per pixel agree to 1%.
- **A flight between cities.** Choosing a city more than 60 km away flies there on MapLibre's globe projection, for 2 to 3.8 seconds depending on distance, then switches back to Mercator for the flat, precise view. The flight starts once the matches are ranked and heads straight for them: starting at the click meant landing on the city and then nudging over to the matches, a two-step motion that felt wrong. A move requested mid-flight waits for landing. Short moves, a zoomed-out start and `prefers-reduced-motion` keep a plain ease or jump. Headless SwiftShader renders too slowly to judge the animation itself, so the end-to-end test records every value of the map's `data-flying` attribute (exactly `0 → 1 → 0`, then the pins in view) and checks that reduced motion and in-city moves never fly.
- **Small things:** numbered pins are real buttons with labels; the selected match's walk area has a dark outline with a white halo; zoomed-out city dots have finger-sized invisible hit targets and pick the nearest when two overlap; on phones the map is a sticky 46vh panel on top and the legend moves up so the collapsed attribution button can't cover it; camera moves respect `prefers-reduced-motion`.

### 5.4 Cards

Each match card (and each checked place's card, with its rank and whereabouts in place of the score in words): number, name, score in words and %, ✓ shared and ≠ different tags (a ✓ for one of the original's standouts carries its map color). Expanded: the counts table, "Around here" links (Google Maps searches), and "Places to stay nearby" with walking minutes and "See all hotels around here ↗". Pointing at or focusing any of these places finds it on the map. Website links are checked: only `http(s)` URLs are linked, and a missing scheme is added.

### 5.5 Accessibility

Semantic headings and landmarks, labelled groups for the chip rows with `aria-pressed`, a real combobox, live regions for results and notices, visible focus, text contrast fixed where axe flagged it (secondary ink darkened to `#6b6863`), links inside text underlined. The Playwright suite runs axe (WCAG 2 A/AA) on the landing page, on a results page, and on a results page with a place checked and suggestions open; it reports zero violations. Every suggestion's kind is part of its text, not color or an icon alone, and the remove button on a checked place says which place it removes.

### 5.6 Bundle

One JS bundle, 438 KB gzipped, most of it MapLibre GL. Splitting it would only add a request, since the map is needed on first paint. City data loads on demand (93 KB gzipped for Lisbon), and so does a city's street index (100 KB for Lisbon), the first time someone searches an address there or reaches its results; both are cached per session, and a failed load can be retried in place.

---

## 6. Testing

| Layer | What | Count |
|---|---|---|
| Pipeline (pytest) | distance maths, name cleaning (parametrized against real bad names), label choice, dedupe, registry-name and stay filters, notable picks, percentiles with ties, category mapping, tile pruning and concatenation, tile maths, MVT ring decoding, polygon simplification; street names: accent folding, abbreviations per country, ordinals, Saint vs Street, kinds that must agree, junk names, display spelling, house-number parsing and runs (horseshoe numbering), name matching by place, the index layout | 102 |
| App units (Vitest) | match/rank/distinct picks, explanations and standouts, fingerprints, search, URL parsing (with exact points and checks: commas in names, at most five, broken ones dropped), link safety, colors, zones, zone geometry, camera bounds, map dots and their features, pin-label placement (each case plus a 300-layout property test), same-scale zoom against MapLibre's meters per pixel, flight timing, basemap adaptation and every fallback path (HTTP error, bad JSON, not a style, no network, timeout), link-preview tags and image; street search (prefixes, abbreviations, small words, numbers anywhere or in the name, ranges and "n.º", runs, horseshoe numbering, guesses only when needed, duplicate streets ordered by the busiest area); coordinates in every format and map link; a checked place's rank and whereabouts | 144 |
| Real data (Vitest) | consistency of each of the 20 city files and the index, every pick resolves, self-match = 100, same-city avoidance, downtown→downtown, quiet→quiet, known twins, score calibration, speed, the places and stays drawn around a match (inside its outline, nearest first, once each, colored as asked), every README example and the preview card still match the app; 15 landmark addresses in 14 cities placed within 400 m on the first suggestion, Manhattan's 5th Avenue before Brooklyn's, each city's busiest area where you'd expect, a city read from 13 real-world address formats, places to stay by name, points outside our cities, checked places scored against Kreuzberg in Lisbon (best match, weakest spot, the middle of the river), search under 30 ms in Los Angeles | 115 |
| Browser (Playwright) | landing, full pick→city→matches flow, keyboard search, shared link, focus chips, clicking the map, zone legend, pins in view after adjusting, OpenFreeMap blocked, link-preview tags and card served, broken links, axe scans; the map's places and stays (and the legend's key matching the original's chips), a card's place found on the map and its dot opened, pin labels (name and score, no overlaps), the same-scale inset (meters per pixel agree, follows zoom, stays folded after a flight, absent within one city and on phones), the globe flight (`0 → 1 → 0`), no flight under reduced motion or within a city; starting from an address (pinned, kept through a reload), a copied US address, a London street by neighborhood, a map link, no city given, a point outside our cities, your location inside a city, far away and refused; checking places by address and hotel name, a pasted list with an unplaceable line, the limit of five, another city and an Airbnb link, a shared link with checks, removing one, changing city; on desktop Chrome and a Pixel 7 profile | 35 tests × 2 devices: 67 runs (3 mouse-only tests skip on the phone) |

CI (`.github/workflows/ci.yml`) runs all of it on every push, then deploys `web/dist` to GitHub Pages from `main`. The packaged static site (`submission/feels-like-site.zip`) was also verified by serving it from a `/feels-like/` sub-path with byte-range support, exactly like Pages, and running the whole Playwright suite against it.

---

## 7. Deployment

The build is plain static files with relative paths (`base: "./"`; data URLs resolve from `document.baseURI`), so it runs from any host and any sub-path:

- **GitHub Pages** (intended): push to `main` with Pages set to "GitHub Actions"; the workflow tests and deploys.
- **Any static host** (Netlify, Cloudflare Pages, S3): upload the contents of `web/dist` (or the `feels-like/` folder in `feels-like-site.zip`).

The only server feature it relies on is HTTP range requests for `basemap.pmtiles`, which every major static host supports, and which is only used by the fallback basemap.

---

## 8. Limitations, stated plainly

- **Some places have no close twin.** Tokyo is the clearest case: Shimokitazawa's best twins in other cities score 66–74, lower than other famous neighborhoods (mostly in the high 70s and 80s), because few places elsewhere share its mix. The app shows that honestly ("Somewhat similar") rather than inflating it.
- **Coverage still matters.** Overture's places are richer in some countries than others. Within-city percentiles and the street-level filter blunt this but don't remove it.
- **Brand data is uneven.** "Independent" relies on Overture's brand fields. Williamsburg comes out in New York's bottom 10% for independent businesses, which a local would dispute. The trait carries the lowest weight (0.5), so it nudges a match rather than deciding it.
- **Relative busyness.** "Busy" is within-city by design (see 3.3).
- **Names are approximate**: nearest weighted point, not a polygon lookup.
- **Not in the data, and the app says so**: rent, safety, noise, schools' quality, opening hours, reviews.
- **Addresses are as good as Overture's.** London has none (no UK addresses in the release), so there it finds streets, by neighborhood, but not house numbers. Tokyo's addressing (blocks, not streets) barely fits a street-and-number search; neighborhoods, places, coordinates and map links work there. Elsewhere a house is placed to within a hexagon or two (median about 90 m on the landmark tests), which is the resolution the scores have anyway.
- **No typo tolerance in search.** Words match by prefix, abbreviation and accent folding, not edit distance, so "Oranienstrase" finds nothing while "Oranienstr" works. Suggestions say what was searched and what to try.
- **Listing links don't carry a location.** Airbnb and most booking sites keep it out of the URL, so a listing is checked by its address, its hotel name, or the coordinates of its map pin.
- **The street map is OpenStreetMap**, not Overture; everything the matching uses is Overture, and the all-Overture basemap is one fetch failure away.

## 9. What I'd do next

- **Learned weights**: collect "was this a good match?" votes and fit the group and trait weights, keeping the formula explainable.
- **More cities**: the pipeline is per-city and parameterized by a bounding box; the bottleneck is name cleaning, which needs a look per city.
- **Business uses of the same engine**: _lookalike locations_ ("where else looks like the block around our best store?") and _gap finding_ ("what do this area's twins have that it doesn't?").
- **Time of day**: Overture has no opening hours; with them, "busy at night" vs "busy at lunch" would sharpen matches a lot.

## 10. Reproducing everything

```sh
# App only (data is committed)
cd web && npm ci && npm run dev                 # http://localhost:5173

# Rebuild the data from Overture (~170 MB of Parquet cached in .cache/)
pip install -r pipeline/requirements.txt
make data                                       # fetch → build_cities → build_streets → extract_basemap → extract_world

# Tests
make test                                       # pytest + type-check + Vitest
make e2e                                        # Playwright, desktop + phone, against a production build
cd web && npm run eval                          # famous neighborhoods' twins in every city
cd web && npm run images                        # README screenshots + link-preview card (needs `npm run preview` running)
BASE_URL=https://<host>/feels-like/ npx playwright test   # against a deployed copy
```
