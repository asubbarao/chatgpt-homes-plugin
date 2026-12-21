# DuckDB geo extensions: what helps the homes plugin

Checked 2026-12-21 against https://duckdb.org/community_extensions/list_of_extensions and each extension's page.

## Bottom line

You need one geo extension, and it is the core `spatial` extension, not a community one. It already reads GeoJSON (and shapefiles, FlatGeobuf, GeoParquet) with `ST_Read`, writes GeoJSON for the widget map with `ST_AsGeoJSON`, and does the distance and polygon work the search needs. There is no separate "geojson" extension to add.

Of the community extensions, two are worth a one-hour trial because they add something the design doc doesn't have yet: **opendata** (FEMA flood zones, Census tracts, HUD, HIFLD as table functions) and **us_address_standardizer** (matching "4320 Ridge Ave" to a record). **h3** and **overture** are nice-to-haves. Everything else, including **cityjson**, doesn't help this product.

## What the plugin actually does with geography

From `research/design-doc.md`:
1. Filter homes in a city, ZIP or map area.
2. "Within 1 mi of a school / park / grocery / transit" (`near[]` in `search_homes`).
3. `get_area_context`: nearby schools, amenity counts, ACS rent and value for the tract or ZIP.
4. Draw results on a MapLibre map in the widget.
5. Resolve a typed address for "homes like X".

All of this runs at ingest time or as local DuckDB reads over city-scale data (Philly ~580k parcels, ~100k US schools). Straight-line distance at city scale doesn't need spherical math or a grid index to be fast.

## Verdicts

### Use

| Extension | Kind | How it helps |
|---|---|---|
| `spatial` | core | Points for every home and amenity; `ST_DWithin` / `ST_Distance_Sphere` for "within 1 mi"; `ST_Contains` for a drawn area or a tract polygon; R-tree index; `ST_Read` for any GeoJSON or shapefile layer; `ST_AsGeoJSON` to hand the widget a FeatureCollection. Covers points 1–4 above. |

### Worth a trial (ingest-time only, keep if `INSTALL` works on 2.0.0)

| Extension | How it would help | Caveat |
|---|---|---|
| `opendata` | `fema_flood_zones(bbox)` gives an objective, fair-housing-safe filter and fact: "not in a flood zone". `census_tracts` / `census_block_groups` give the polygons to join ACS numbers to a home for `get_area_context`. Also HUD and HIFLD layers (schools, hospitals). Recipes are tested nightly against the live sources. | Small maintainer (am2222). If it breaks, the same data is plain ArcGIS/Census HTTP that `spatial` + `httpfs` can read. |
| `us_address_standardizer` | Normalises user-typed and source addresses (`standardize_address`, PostGIS PAGC port, plus `addrust_parse`) so "4320 Ridge Avenue" matches OPA's "4320 RIDGE AVE", and a RentCast listing can be joined to its parcel. Helps "homes like X" and dedupe. | Parsing only, no geocoding. |

### Nice to have

| Extension | How it would help | Why not now |
|---|---|---|
| `h3` | Hex cell per home: fast cluster/heatmap layer on the map ("price per sq ft by hex"), cheap pre-join for "near" queries. | `spatial` with an R-tree or bbox prefilter is fast enough at this size. Add it if the map needs clustering at zoomed-out levels. |
| `overture` | `read_overture_places(west,east,south,north)` and `geocode` / `reverse_geocode` against Overture addresses; category normalisation (80+ → ~30) maps nicely onto `near.kind`. | Very new (4 stars, one maintainer). The doc already plans raw `read_parquet('s3://…')` with a bbox, which does the same with no dependency. Its category mapping is the most useful part and is easy to copy as a SQL table. |
| `open_data_duck` | Validated facade over Census ACS API and Overture. | Overlaps with `opendata` and with calling the ACS API directly. |
| `duckgl` | Local deck.gl/MapLibre viewer for eyeballing tables while building. | Dev tool only. Not in the ChatGPT path; the widget does its own MapLibre. |
| `gtfs` / `duckrouting` | Transit stops and shortest paths for real commute times. | The doc lists routing as a stretch goal; v1 uses straight-line distance. |

### Skip (doesn't fit this product)

| Extension | Reason |
|---|---|
| `cityjson` | 3D city models (CityJSON, FlatCityBuf, CityParquet). US coverage is scarce (the big open datasets are Dutch 3DBAG and some European cities), and 3D geometry adds nothing to a home search. |
| `geography` (S2) | Spherical accuracy for global data. Not needed at city scale. |
| `raster`, `cog`, `s2raster`, `raquet` | Raster reads (GeoTIFF etc.). Only useful for something like noise or tree canopy grids, which aren't in scope. |
| `osmium` | OSM PBF reader. Overture already gives amenities without OSM extracts. |
| `geosupport` | NYC-only geocoder, Linux x86 only, several GB of bundles. Only if NYC becomes a demo metro. |
| `gridpin_ext` | Offline geocoder, but no US country file. |
| `a5`, `duck_dggs`, `hex9`, `pintail` (geohash), `eeagrid` (EU grid) | Other grid systems; `h3` is the standard one if any. |
| `duck_geoarrow`, `geosilo` | Geometry encodings/storage formats. No need. |
| `eviltransform` | China coordinate systems. |
| `pdal` | Lidar point clouds. |
| `maxmind`, `duckdb_geoip_rs` | IP geolocation. The plugin shouldn't infer the user's location anyway. |
| `duckomo`, `celestial`, `astro`, `fit`, `healthkit_export`, `duckroom` | Weather, astronomy, GPS tracks. Unrelated. |

## Caveats

- Every community page shows a compatibility matrix for 1.5.5–2.0.1 with empty cells, so 2.0.0 builds are unconfirmed. Run `INSTALL <name> FROM community` on 2.0.0 before depending on any of them (same day-1 check the design doc already lists for sitemap and dns).
- The list page couldn't be downloaded whole (the cloud container and the Mac VM both block duckdb.org through their proxy allowlist). It was read through a page reader, which cut off around "P"; extensions from P to Z were found by targeted searches. A geo extension late in the alphabet could have been missed.

## Suggested change to the design doc

- Add `opendata` (flood zones, tracts) and `us_address_standardizer` to the day-1 `INSTALL` check.
- Add `flood_zone: "avoid"` as an optional `search_homes` criterion and a flood zone line in `get_area_context`, if `opendata` works.
- Keep `spatial` as the only hard geo dependency.
