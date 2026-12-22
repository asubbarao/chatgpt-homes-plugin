# The static layer

What is around a home does not change between searches: a home next to a school stays next to it. So this is built once,
from public data, and shipped with the plugin. No listing site is ever asked what is nearby.

## How it is made

Many sources, one dataset, one transformation. `4_build.sql` puts every source into the same columns, unions them, finds
the state and ZIP code of each row, counts what each ZIP code has, and writes one table.

```mermaid
flowchart LR
  A["Census: ZIP codes, cities, states,<br/>and how many homes each has"] --> B
  C["Dept. of Education: schools, colleges"] --> B
  D["US DOT: transit stops, lines, Amtrak"] --> B
  E["USDA: groceries"] --> B
  F["HIFLD: hospitals"] --> B
  G["Overture Maps: parks, pharmacies,<br/>libraries, airports, addresses"] --> B
  B["4_build.sql<br/>same columns, UNION ALL BY NAME,<br/>drop duplicates, locate, count"] --> U["static_us<br/>one table, split by state"]
  U --> V["static_points, static_zips,<br/>expected_homes, ..."]
```

## Read it

`.read db/addresses.sql`, then `.read db/static/read.sql`. It needs no extension and no network. `static_us` is the
dataset. Its `kind` says what a row is, and columns that don't apply to a kind are `NULL`. The rest are views on it:

| View | One row per | Columns |
|---|---|---|
| `static_us` | anything below | all of them |
| `static_points` | place to be near | `state`, `x`, `y` (the map tile, as `tile_x` and `tile_y` in `db/4_map.sql`), `kind`, `name`, `detail`, `latitude`, `longitude`, `outline`, `zip_code`, `source` |
| `static_zips` | ZIP code | `zip_code`, `state`, `post_city` (on an envelope), `place` (on the map), `county`, `latitude`, `longitude` (where its addresses are, not the middle of its land), `land_sq_miles`, `addresses`, `homes`, how many schools, parks, groceries and so on it has, and the nearest station, hospital and airport |
| `static_city_zips` | ZIP code of a city | `state`, `city` (as `city_key` spells it), `rank`, `zip_code`, `turn` |
| `static_zip_shapes` | ZIP code | `zip_code`, `state`, `shape` |
| `static_places` | city, town or CDP | `place_id`, `city`, `city_key`, `state`, `latitude`, `longitude`, `homes`, `shape` |
| `static_transit_lines` | train or ferry route | `agency`, `name`, `short_name`, `mode`, `color`, `state`, `shape` |

`FROM expected_homes('Austin', 'TX', NULL)` says how many homes there should be: `total`, `owned`, `rented`, and the empty
ones that were `for_rent` or `for_sale`. It takes a city, a ZIP code, a state, or nothing for the whole country. A search
can hold its result against it: 37 homes for a city of 480,000 means something went wrong.

`FROM nearest_places(30.2672, -97.7431, ['park', 'school'], 2)` gives the nearest of each kind within two miles. For many
homes, join `static_points` on `x` and `y` for a home's tile and the eight around it. Do not filter by `state`: the
nearest school may be across the line.

Kinds: `school`, `college`, `grocery`, `small_grocery`, `pharmacy`, `hospital`, `library`, `park`, `nature_reserve`,
`playground`, `dog_park`, `train_station`, `bus_stop`, `ferry_terminal`, `airport`.

Parks and nature reserves have extra rows with `outline = true` along their edge, so that the nearest row is the
distance to the park and not to its middle. Leave them in to measure, take them out to count or to draw pins.

## Rebuild it

Run from the repo folder. The Census Bureau's and Overture's release names are in steps 1 and 3; Overture keeps a release
online for about two months, so change it there first.

```bash
bash db/static/1_download.sh                      # 1.2 GB into data/static/raw
duckdb -bail -c ".read db/static/2_land.sql"      # every file as Parquet, untouched, into data/static/landed
duckdb -bail -c ".read db/static/3_overture.sql"  # the US part of Overture Maps, the same way
duckdb -bail -c ".read db/static/4_build.sql"     # the transformation: all of it into one dataset
duckdb -bail -c ".read db/static/check.sql"       # stops if anything is off
```

The first three steps take a while on a home connection (Overture is read over the network); the transformation takes a
minute or two.

## Which DuckDB extensions, and why

The whole list of community extensions was read on 2026-12-22. The plugin needs none of these to read the dataset.

| Extension | From | What it does here |
|---|---|---|
| `spatial` | core | Reads the shapefiles and GeoPackages, finds the ZIP code and state of 2.4 million points, draws the park edges, simplifies outlines |
| `httpfs` | core | Reads only the US part of Overture's files, over the network |
| `opendata` | community | Hospitals and Amtrak stations, ready-made from US government services |
| `rapidfuzz` | query.farm | Finds one library or pharmacy listed under two names |
| `us_address_standardizer` | community | `standard_address(...)` in `standardize.sql`: '304 W 92nd St UNIT 6R' and '304 West 92nd Street #6R' come out the same |

Tried and left out: `gridpin_ext` finds the location of an address without a network (6 of 10 test addresses to the exact
house, one wrong road that it flagged as weak), but needs a 1.45 GB file next to the plugin. Looked at and not needed: `h3` and `a5` (the map tiles
do that job), `overture` and `osmium` (`httpfs` reads the same data), `gtfs` (the National Transit Map has the feeds already
joined), `geosilo` (smaller outlines, but then the plugin would need it to read them), `splink_udfs` (`rapidfuzz` covers it).
Worth adding with real travel times: `valhalla_routing`.

## Where it comes from

| Source | Gives | Terms |
|---|---|---|
| US Census Bureau, American Community Survey 2020-2024 | how many homes, rented, owned, for rent, for sale | Public domain |
| HIFLD Open, August 2025 | hospitals | Public domain |
| US Census Bureau, 2020 ZCTAs, 2025 places and counties, 2026 Gazetteer | ZIP code areas, places, counties | Public domain |
| National Center for Education Statistics, 2025-26 (private schools 2023-24) | schools, grades, colleges | Public domain |
| US DOT National Transit Map, September 2026 | stops, stations, train and ferry lines; Amtrak stations | Public domain |
| USDA SNAP Retailer Locator, December 2026 | groceries | Public domain |
| Overture Maps 2026-12-16, places and addresses | pharmacies, libraries, addresses per ZIP code | CDLA Permissive 2.0 and the address sources' own terms. Credit: Overture Maps Foundation |
| Overture Maps 2026-12-16, base (OpenStreetMap) | parks, playgrounds, airports, stops the feeds miss | ODbL. Credit: © OpenStreetMap contributors, Overture Maps Foundation |

Show both credits where the map or nearby places are shown. The OpenStreetMap rows (`source = 'overture'`, except
pharmacies and libraries) stay under the ODbL.

## Know its limits

- `expected_homes` is a survey estimate over 2020 to 2024. `for_rent` and `for_sale` count empty homes only, so homes that are
  lived in while they are listed come on top. It tells the size of a market, not today's number of listings.
- `expected_homes` has no answer for 108 of the 33,748 ZIP codes: 106 made since 2020, and 11717 and 11798 in New York. It
  also has none for 41 of the 32,058 cities, all small or renamed since the survey. No row means unknown, not zero homes.
- Use `expected_homes` and not `static_zips.addresses` to judge whether a search is complete. `addresses` comes from the open
  address lists that counties publish, and in 14 states more than half of the ZIP codes have none.
- Hospitals leave out psychiatric, rehabilitation and long-term care. `detail` says which kind each is: general, critical
  access (small and rural), children, women, or military or veterans. The source does not say which have an emergency room.
- Distances are straight lines, not walks or drives.
- Census ZIP code areas are close to, but not the same as, the Postal Service's routes. ZIP codes made since 2020 have no
  outline, and their counts are `NULL` (unknown), not 0.
- Some transit agencies publish no feed. Their stops are here only if OpenStreetMap has them, so no bus stop nearby is
  weaker evidence than a bus stop nearby. Amtrak has stations here but no lines.
- `school` says where schools are, not which one a home is assigned to.
- Playgrounds and small parks are often unnamed (`name` is `NULL`).
