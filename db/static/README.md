# The static layer

What is around a home does not change between searches: a home next to a school stays next to it. So this is built once,
from public data, and shipped with the plugin. No listing site is ever asked what is nearby.

## Read it

`.read db/static/read.sql` makes the views below. It needs no extension and no network.

| View | One row per | Columns |
|---|---|---|
| `static_points` | place to be near | `state`, `x`, `y` (the map tile, as `tile_x` and `tile_y` in `db/4_map.sql`), `kind`, `name`, `detail`, `latitude`, `longitude`, `outline`, `zip_code`, `source` |
| `static_zips` | ZIP code | `zip_code`, `state`, `post_city` (on an envelope), `place` (on the map), `county`, `latitude`, `longitude` (where its addresses are, not the middle of its land), `land_sq_miles`, `addresses`, how many schools, parks, groceries and so on it has, and the nearest station, hospital and airport |
| `static_city_zips` | ZIP code of a city | `state`, `city` (as `city_key` spells it), `rank`, `zip_code`, `turn` |
| `static_zip_shapes` | ZIP code | `zip_code`, `state`, `shape` |
| `static_places` | city, town or CDP | `place_id`, `city`, `city_key`, `state`, `latitude`, `longitude`, `shape` |
| `static_transit_lines` | train or ferry route | `agency`, `name`, `short_name`, `mode`, `color`, `shape` |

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
duckdb -bail -c ".read db/static/4_areas.sql"     # cities, ZIP codes and their outlines
duckdb -bail -c ".read db/static/5_points.sql"    # every place to be near
duckdb -bail -c ".read db/static/6_zips.sql"      # what each ZIP code has, and the train and ferry lines
duckdb -bail -c ".read db/static/check.sql"       # stops if anything is off
```

`standardize.sql` is separate: it turns any typed address into standard parts with the `us_address_standardizer` extension.

## Where it comes from

| Source | Gives | Terms |
|---|---|---|
| US Census Bureau, 2020 ZCTAs, 2025 places and counties, 2026 Gazetteer | ZIP code areas, places, counties | Public domain |
| National Center for Education Statistics, 2025-26 (private schools 2023-24) | schools, grades, colleges | Public domain |
| US DOT National Transit Map, September 2026 | stops, stations, train and ferry lines | Public domain |
| USDA SNAP Retailer Locator, December 2026 | groceries | Public domain |
| Overture Maps 2026-12-16, places and addresses | pharmacies, libraries, addresses per ZIP code | CDLA Permissive 2.0 and the address sources' own terms. Credit: Overture Maps Foundation |
| Overture Maps 2026-12-16, base (OpenStreetMap) | parks, playgrounds, hospitals, airports, stops the feeds miss | ODbL. Credit: © OpenStreetMap contributors, Overture Maps Foundation |

Show both credits where the map or nearby places are shown. The OpenStreetMap rows (`source = 'overture'`, except
pharmacies and libraries) stay under the ODbL.

## Know its limits

- Distances are straight lines, not walks or drives.
- Census ZIP code areas are close to, but not the same as, the Postal Service's routes. ZIP codes made since 2020 have no
  outline, and their counts are `NULL` (unknown), not 0.
- Some transit agencies publish no feed. Their stops are here only if OpenStreetMap has them, so no bus stop nearby is
  weaker evidence than a bus stop nearby. Amtrak has stations here but no lines.
- `school` says where schools are, not which one a home is assigned to.
- Playgrounds and small parks are often unnamed (`name` is `NULL`).
