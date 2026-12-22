-- Step 2 of the static layer: land each downloaded file as Parquet with every column it came with. Codes stay text, so
-- that ZIP codes keep their leading zeros. Nothing is cleaned here. The Census outlines are in NAD83, which is within a
-- metre of the WGS 84 used everywhere else, so their coordinates are kept and only relabelled.
.read db/static/0_setup.sql
SET VARIABLE raw = 'data/static/raw/';

COPY (SELECT * REPLACE (ST_SetCRS(geom, 'OGC:CRS84') AS geom) FROM ST_Read(getvariable('raw') || 'zcta_shapes/cb_2020_us_zcta520_500k.shp')) TO 'data/static/landed/zcta_shapes.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT * REPLACE (ST_SetCRS(geom, 'OGC:CRS84') AS geom) FROM ST_Read(getvariable('raw') || 'place_shapes/cb_2025_us_place_500k.shp')) TO 'data/static/landed/place_shapes.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT * REPLACE (ST_SetCRS(geom, 'OGC:CRS84') AS geom) FROM ST_Read(getvariable('raw') || 'county_shapes/cb_2025_us_county_500k.shp')) TO 'data/static/landed/county_shapes.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (FROM read_csv(getvariable('raw') || 'zcta_points/*.txt', delim = '|', header = true, quote = '', types = {GEOID: 'VARCHAR'})) TO 'data/static/landed/zcta_points.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (FROM read_csv(getvariable('raw') || 'place_points/*.txt', delim = '|', header = true, quote = '', types = {GEOID: 'VARCHAR', ANSICODE: 'VARCHAR'})) TO 'data/static/landed/place_points.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT * REPLACE (AREALAND_ZCTA5_20::BIGINT AS AREALAND_ZCTA5_20, AREALAND_PLACE_20::BIGINT AS AREALAND_PLACE_20, AREALAND_PART::BIGINT AS AREALAND_PART, AREAWATER_PART::BIGINT AS AREAWATER_PART)
      FROM read_csv(getvariable('raw') || 'zcta_place.txt', delim = '|', header = true, quote = '', all_varchar = true)) TO 'data/static/landed/zcta_place.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT * REPLACE (AREALAND_ZCTA5_20::BIGINT AS AREALAND_ZCTA5_20, AREALAND_COUSUB_20::BIGINT AS AREALAND_COUSUB_20, AREALAND_PART::BIGINT AS AREALAND_PART, AREAWATER_PART::BIGINT AS AREAWATER_PART)
      FROM read_csv(getvariable('raw') || 'zcta_cousub.txt', delim = '|', header = true, quote = '', all_varchar = true)) TO 'data/static/landed/zcta_cousub.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT * REPLACE (AREALAND_ZCTA5_20::BIGINT AS AREALAND_ZCTA5_20, AREALAND_COUNTY_20::BIGINT AS AREALAND_COUNTY_20, AREALAND_PART::BIGINT AS AREALAND_PART, AREAWATER_PART::BIGINT AS AREAWATER_PART)
      FROM read_csv(getvariable('raw') || 'zcta_county.txt', delim = '|', header = true, quote = '', all_varchar = true)) TO 'data/static/landed/zcta_county.parquet' (FORMAT parquet, COMPRESSION zstd);

COPY (FROM ST_Read(getvariable('raw') || 'public_schools/EDGE_GEOCODE_PUBLICSCH_2526.shp')) TO 'data/static/landed/public_schools.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (FROM ST_Read(getvariable('raw') || 'private_schools/EDGE_GEOCODE_PRIVATESCH_2324.shp')) TO 'data/static/landed/private_schools.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (FROM ST_Read(getvariable('raw') || 'colleges/EDGE_GEOCODE_POSTSECSCH_2526.shp')) TO 'data/static/landed/colleges.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT * EXCLUDE (PHONE) FROM read_csv(getvariable('raw') || 'school_grades/*.csv', header = true, all_varchar = true)) TO 'data/static/landed/school_grades.parquet' (FORMAT parquet, COMPRESSION zstd);

COPY (FROM ST_Read(getvariable('raw') || 'transit_stops.gpkg')) TO 'data/static/landed/transit_stops.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (FROM ST_Read(getvariable('raw') || 'transit_routes.gpkg')) TO 'data/static/landed/transit_routes.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (FROM ST_Read(getvariable('raw') || 'transit_agencies.gpkg')) TO 'data/static/landed/transit_agencies.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT * REPLACE (Latitude::DOUBLE AS Latitude, Longitude::DOUBLE AS Longitude)
      FROM read_csv(getvariable('raw') || 'food_stores.csv', header = true, all_varchar = true)) TO 'data/static/landed/food_stores.parquet' (FORMAT parquet, COMPRESSION zstd);

-- How many homes there are, for every area the survey covers: E columns are the estimates, M columns their margins of error.
COPY (SELECT GEO_ID, COLUMNS('_E\d+$')::BIGINT, COLUMNS('_M\d+$')::BIGINT
      FROM read_csv(getvariable('raw') || 'acs_b25001.dat', delim = '|', header = true, quote = '', all_varchar = true)) TO 'data/static/landed/acs_b25001.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT GEO_ID, COLUMNS('_E\d+$')::BIGINT, COLUMNS('_M\d+$')::BIGINT
      FROM read_csv(getvariable('raw') || 'acs_b25003.dat', delim = '|', header = true, quote = '', all_varchar = true)) TO 'data/static/landed/acs_b25003.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT GEO_ID, COLUMNS('_E\d+$')::BIGINT, COLUMNS('_M\d+$')::BIGINT
      FROM read_csv(getvariable('raw') || 'acs_b25004.dat', delim = '|', header = true, quote = '', all_varchar = true)) TO 'data/static/landed/acs_b25004.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Two government layers that the opendata extension reads by itself. The hospitals' date columns are garbled, and -999 means unknown.
INSTALL opendata FROM community; LOAD opendata;
COPY (SELECT * EXCLUDE (TELEPHONE) FROM hifld_hospitals()) TO 'data/static/landed/hospitals.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (FROM bts_amtrak_stations('-180,15,-60,72')) TO 'data/static/landed/amtrak_stations.parquet' (FORMAT parquet, COMPRESSION zstd);
