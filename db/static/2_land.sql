-- Step 2 of the static layer: land each downloaded file as Parquet with every column it came with. Codes stay text, so
-- that ZIP codes keep their leading zeros. Nothing is cleaned here. The Census outlines are in NAD83, which is within a
-- metre of the WGS 84 used everywhere else, so their coordinates are kept and only relabelled.
.read db/static/0_setup.sql
SET VARIABLE raw = 'data/static/raw/';
-- The features of a map layer's pages, in the types of `shape`. Read as text, which takes the size of the pages: read_json sets
-- aside twice maximum_object_size for each thread before it reads anything, 27 GB for 246 MB of pages at 500 MB and 18 threads.
CREATE OR REPLACE TEMP MACRO features(files, shape) AS TABLE SELECT unnest(from_json(content, '{"features": [' || shape || ']}').features) AS f FROM read_text(getvariable('raw') || files);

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
COPY (SELECT * EXCLUDE (PHONE) FROM read_csv(getvariable('raw') || 'school_grades/*.csv', header = true, quote = '"', escape = '"', all_varchar = true)) TO 'data/static/landed/school_grades.parquet' (FORMAT parquet, COMPRESSION zstd);

COPY (FROM ST_Read(getvariable('raw') || 'transit_stops.gpkg')) TO 'data/static/landed/transit_stops.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (FROM ST_Read(getvariable('raw') || 'transit_routes.gpkg')) TO 'data/static/landed/transit_routes.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (FROM ST_Read(getvariable('raw') || 'transit_agencies.gpkg')) TO 'data/static/landed/transit_agencies.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT * REPLACE (Latitude::DOUBLE AS Latitude, Longitude::DOUBLE AS Longitude)
      FROM read_csv(getvariable('raw') || 'food_stores.csv', header = true, quote = '"', escape = '"', all_varchar = true)) TO 'data/static/landed/food_stores.parquet' (FORMAT parquet, COMPRESSION zstd);

-- How many homes there are, for every area the survey covers: E columns are the estimates, M columns their margins of error.
COPY (SELECT GEO_ID, COLUMNS('_E\d+$')::BIGINT, COLUMNS('_M\d+$')::BIGINT
      FROM read_csv(getvariable('raw') || 'acs_b25001.dat', delim = '|', header = true, quote = '', all_varchar = true)) TO 'data/static/landed/acs_b25001.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT GEO_ID, COLUMNS('_E\d+$')::BIGINT, COLUMNS('_M\d+$')::BIGINT
      FROM read_csv(getvariable('raw') || 'acs_b25003.dat', delim = '|', header = true, quote = '', all_varchar = true)) TO 'data/static/landed/acs_b25003.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT GEO_ID, COLUMNS('_E\d+$')::BIGINT, COLUMNS('_M\d+$')::BIGINT
      FROM read_csv(getvariable('raw') || 'acs_b25004.dat', delim = '|', header = true, quote = '', all_varchar = true)) TO 'data/static/landed/acs_b25004.parquet' (FORMAT parquet, COMPRESSION zstd);

-- What living there is like, for the country, states, counties, towns, tracts, places, ZIP code areas and school districts.
SET VARIABLE areas = '^(0100000US|0400000US|0500000US|0600000US|1400000US|1600000US|860Z200US|9700000US|9600000US|9500000US|310M700US)';
COPY (SELECT GEO_ID, COLUMNS('_E\d+$')::BIGINT FROM read_csv(getvariable('raw') || 'acs_b01003.dat', delim = '|', header = true, quote = '', all_varchar = true) WHERE regexp_matches(GEO_ID, getvariable('areas'))) TO 'data/static/landed/acs_b01003.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT GEO_ID, COLUMNS('_E\d+$')::BIGINT FROM read_csv(getvariable('raw') || 'acs_b19013.dat', delim = '|', header = true, quote = '', all_varchar = true) WHERE regexp_matches(GEO_ID, getvariable('areas'))) TO 'data/static/landed/acs_b19013.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT GEO_ID, COLUMNS('_E\d+$')::BIGINT FROM read_csv(getvariable('raw') || 'acs_b25077.dat', delim = '|', header = true, quote = '', all_varchar = true) WHERE regexp_matches(GEO_ID, getvariable('areas'))) TO 'data/static/landed/acs_b25077.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT GEO_ID, COLUMNS('_E\d+$')::BIGINT FROM read_csv(getvariable('raw') || 'acs_b25064.dat', delim = '|', header = true, quote = '', all_varchar = true) WHERE regexp_matches(GEO_ID, getvariable('areas'))) TO 'data/static/landed/acs_b25064.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT GEO_ID, COLUMNS('_E\d+$')::BIGINT FROM read_csv(getvariable('raw') || 'acs_b25103.dat', delim = '|', header = true, quote = '', all_varchar = true) WHERE regexp_matches(GEO_ID, getvariable('areas'))) TO 'data/static/landed/acs_b25103.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT GEO_ID, COLUMNS('_E\d+$')::BIGINT FROM read_csv(getvariable('raw') || 'acs_b15003.dat', delim = '|', header = true, quote = '', all_varchar = true) WHERE regexp_matches(GEO_ID, getvariable('areas'))) TO 'data/static/landed/acs_b15003.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT GEO_ID, COLUMNS('_E\d+$')::BIGINT FROM read_csv(getvariable('raw') || 'acs_b08303.dat', delim = '|', header = true, quote = '', all_varchar = true) WHERE regexp_matches(GEO_ID, getvariable('areas'))) TO 'data/static/landed/acs_b08303.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT GEO_ID, COLUMNS('_E\d+$')::BIGINT FROM read_csv(getvariable('raw') || 'acs_b08301.dat', delim = '|', header = true, quote = '', all_varchar = true) WHERE regexp_matches(GEO_ID, getvariable('areas'))) TO 'data/static/landed/acs_b08301.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT GEO_ID, COLUMNS('_E\d+$')::BIGINT FROM read_csv(getvariable('raw') || 'acs_b25035.dat', delim = '|', header = true, quote = '', all_varchar = true) WHERE regexp_matches(GEO_ID, getvariable('areas'))) TO 'data/static/landed/acs_b25035.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT GEO_ID, COLUMNS('_E\d+$')::BIGINT FROM read_csv(getvariable('raw') || 'acs_b25024.dat', delim = '|', header = true, quote = '', all_varchar = true) WHERE regexp_matches(GEO_ID, getvariable('areas'))) TO 'data/static/landed/acs_b25024.parquet' (FORMAT parquet, COMPRESSION zstd);
-- Home insurance a year, electricity a month, rent by bedrooms, internet, bedrooms.
COPY (SELECT GEO_ID, COLUMNS('_E\d+$')::BIGINT FROM read_csv(getvariable('raw') || 'acs_b25141.dat', delim = '|', header = true, quote = '', all_varchar = true) WHERE regexp_matches(GEO_ID, getvariable('areas'))) TO 'data/static/landed/acs_b25141.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT GEO_ID, COLUMNS('_E\d+$')::BIGINT FROM read_csv(getvariable('raw') || 'acs_b25132.dat', delim = '|', header = true, quote = '', all_varchar = true) WHERE regexp_matches(GEO_ID, getvariable('areas'))) TO 'data/static/landed/acs_b25132.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT GEO_ID, COLUMNS('_E\d+$')::BIGINT FROM read_csv(getvariable('raw') || 'acs_b25031.dat', delim = '|', header = true, quote = '', all_varchar = true) WHERE regexp_matches(GEO_ID, getvariable('areas'))) TO 'data/static/landed/acs_b25031.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT GEO_ID, COLUMNS('_E\d+$')::BIGINT FROM read_csv(getvariable('raw') || 'acs_b28002.dat', delim = '|', header = true, quote = '', all_varchar = true) WHERE regexp_matches(GEO_ID, getvariable('areas'))) TO 'data/static/landed/acs_b28002.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT GEO_ID, COLUMNS('_E\d+$')::BIGINT FROM read_csv(getvariable('raw') || 'acs_b25041.dat', delim = '|', header = true, quote = '', all_varchar = true) WHERE regexp_matches(GEO_ID, getvariable('areas'))) TO 'data/static/landed/acs_b25041.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Neighborhoods (tracts), school districts, and where people live.
COPY (SELECT * REPLACE (ST_SetCRS(geom, 'OGC:CRS84') AS geom) FROM ST_Read(getvariable('raw') || 'tract_shapes/cb_2024_us_tract_500k.shp')) TO 'data/static/landed/tract_shapes.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT * REPLACE (ST_SetCRS(geom, 'OGC:CRS84') AS geom) FROM (
        SELECT 'unsd' AS kind, * FROM ST_Read(getvariable('raw') || 'district_unsd/cb_2025_us_unsd_500k.shp')
        UNION ALL BY NAME SELECT 'elsd' AS kind, * FROM ST_Read(getvariable('raw') || 'district_elsd/cb_2025_us_elsd_500k.shp')
        UNION ALL BY NAME SELECT 'scsd' AS kind, * FROM ST_Read(getvariable('raw') || 'district_scsd/cb_2025_us_scsd_500k.shp'))) TO 'data/static/landed/district_shapes.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT * REPLACE (POPULATION::BIGINT AS POPULATION, LATITUDE::DOUBLE AS LATITUDE, LONGITUDE::DOUBLE AS LONGITUDE)
      FROM read_csv(getvariable('raw') || 'population_centres.txt', header = true, quote = '"', escape = '"', all_varchar = true)) TO 'data/static/landed/population_centres.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT * REPLACE (POPULATION::BIGINT AS POPULATION, LATITUDE::DOUBLE AS LATITUDE, LONGITUDE::DOUBLE AS LONGITUDE)
      FROM read_csv(getvariable('raw') || 'population_centres_2010.txt', header = true, quote = '"', escape = '"', all_varchar = true)) TO 'data/static/landed/population_centres_2010.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Students and teachers of each public school.
COPY (SELECT NCESSCH, LEAID, SCHOOL_YEAR, STUDENT_COUNT::BIGINT AS STUDENT_COUNT, DMS_FLAG FROM read_csv(getvariable('raw') || 'school_students/*.csv', header = true, quote = '"', escape = '"', all_varchar = true)
      WHERE TOTAL_INDICATOR = 'Education Unit Total') TO 'data/static/landed/school_students.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT NCESSCH, LEAID, SCHOOL_YEAR, TEACHERS::DOUBLE AS TEACHERS, DMS_FLAG FROM read_csv(getvariable('raw') || 'school_teachers/*.csv', header = true, quote = '"', escape = '"', all_varchar = true)) TO 'data/static/landed/school_teachers.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Walkability by block group. The 12-digit code is rounded in the file (4.8113E+11), so it is put together again from its parts.
COPY (SELECT lpad(STATEFP, 2, '0') || lpad(COUNTYFP, 3, '0') || lpad(TRACTCE, 6, '0') || BLKGRPCE AS GEOID10, * EXCLUDE (OBJECTID, GEOID10, GEOID20, Shape_Length, Shape_Area) REPLACE (lpad(STATEFP, 2, '0') AS STATEFP, lpad(COUNTYFP, 3, '0') AS COUNTYFP, lpad(TRACTCE, 6, '0') AS TRACTCE)
      FROM read_csv(getvariable('raw') || 'walkability.csv', header = true, sample_size = -1, types = {GEOID10: 'VARCHAR', GEOID20: 'VARCHAR', STATEFP: 'VARCHAR', COUNTYFP: 'VARCHAR', TRACTCE: 'VARCHAR', BLKGRPCE: 'VARCHAR', CSA: 'VARCHAR', CBSA: 'VARCHAR'}))
TO 'data/static/landed/walkability.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Natural hazards by tract.
COPY (SELECT * REPLACE (CFLD_EVNTS::DOUBLE AS CFLD_EVNTS, ERQK_EVNTS::DOUBLE AS ERQK_EVNTS, LNDS_EVNTS::DOUBLE AS LNDS_EVNTS, WFIR_EVNTS::DOUBLE AS WFIR_EVNTS)
      FROM read_csv(getvariable('raw') || 'risk_index/NRI_Table_CensusTracts.csv', header = true, sample_size = -1, types = {NRI_ID: 'VARCHAR', STATEFIPS: 'VARCHAR', COUNTYFIPS: 'VARCHAR', STCOFIPS: 'VARCHAR', TRACT: 'VARCHAR', TRACTFIPS: 'VARCHAR'}))
TO 'data/static/landed/risk_index.parquet' (FORMAT parquet, COMPRESSION zstd);

-- The ground that floods with a chance of one in a hundred or more in any year. Each step on its own, so that shapes of other
-- zones are never worked on; the few invalid ones are repaired; what is narrower than a metre is gone after the rounding.
CREATE OR REPLACE TEMP TABLE areas AS SELECT fid, FLD_ZONE, ZONE_SUBTY, geom FROM read_parquet(getvariable('raw') || 'flood_zones.parquet') WHERE SFHA_TF = 'T';
CREATE OR REPLACE TEMP TABLE simple AS SELECT * REPLACE (ST_SimplifyPreserveTopology(geom, 0.0001) AS geom) FROM areas;
CREATE OR REPLACE TEMP TABLE flood AS SELECT * REPLACE (ST_ReducePrecision(CASE WHEN ST_IsValid(geom) THEN geom ELSE ST_MakeValid(geom) END, 0.00001) AS geom) FROM simple;
COPY (SELECT FLD_ZONE, ZONE_SUBTY, geom FROM flood WHERE NOT ST_IsEmpty(geom)) TO 'data/static/landed/flood' (FORMAT parquet, COMPRESSION zstd, PER_THREAD_OUTPUT, OVERWRITE_OR_IGNORE);
DROP TABLE areas; DROP TABLE simple; DROP TABLE flood;

-- Crimes reported to the police in the newest year there is, which stands in the title. The digits behind some names are the numbers of footnotes.
INSTALL excel; LOAD excel;
CREATE OR REPLACE TEMP MACRO crime_year(file) AS (SELECT coalesce(max(TRY_CAST(regexp_extract(A, '\b(20\d\d)\b', 1) AS INTEGER)), error('no year in the title of ' || file)) FROM read_xlsx(getvariable('raw') || file, header = false, all_varchar = true, range = 'A1:A4', stop_at_empty = false));
SELECT CASE WHEN crime_year('crime_table8.xlsx') <> crime_year('crime_table10.xlsx') THEN error('the crimes of cities and counties are of two different years') END;
COPY (SELECT regexp_replace(A, '\d+$', '') AS state, regexp_replace(B, '\d+$', '') AS city, crime_year('crime_table8.xlsx') AS year, C::DOUBLE::BIGINT AS population, D::DOUBLE::BIGINT AS violent_crime, E::DOUBLE::BIGINT AS murder, F::DOUBLE::BIGINT AS rape, G::DOUBLE::BIGINT AS robbery,
        H::DOUBLE::BIGINT AS aggravated_assault, I::DOUBLE::BIGINT AS property_crime, J::DOUBLE::BIGINT AS burglary, K::DOUBLE::BIGINT AS larceny_theft, L::DOUBLE::BIGINT AS motor_vehicle_theft, M::DOUBLE::BIGINT AS arson
      FROM read_xlsx(getvariable('raw') || 'crime_table8.xlsx', header = false, all_varchar = true, range = 'A5:M9000', stop_at_empty = false) WHERE B IS NOT NULL) TO 'data/static/landed/crime_city.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT regexp_replace(A, '\d+$', '') AS state, B AS county_type, regexp_replace(C, '\d+$', '') AS county, crime_year('crime_table10.xlsx') AS year, D::DOUBLE::BIGINT AS violent_crime, E::DOUBLE::BIGINT AS murder, F::DOUBLE::BIGINT AS rape, G::DOUBLE::BIGINT AS robbery,
        H::DOUBLE::BIGINT AS aggravated_assault, I::DOUBLE::BIGINT AS property_crime, J::DOUBLE::BIGINT AS burglary, K::DOUBLE::BIGINT AS larceny_theft, L::DOUBLE::BIGINT AS motor_vehicle_theft, M::DOUBLE::BIGINT AS arson
      FROM read_xlsx(getvariable('raw') || 'crime_table10.xlsx', header = false, all_varchar = true, range = 'A6:M2560', stop_at_empty = false) WHERE C IS NOT NULL) TO 'data/static/landed/crime_county.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Airports with airline flights (at least 2,500 passengers a year), without the totals at the end of the sheet.
COPY (SELECT Locid AS ARPT_ID, ST AS state, City AS city, "Airport Name" AS airport_name, "S/L" AS service_level, Hub AS hub, Rank::BIGINT AS rank, 2025 AS year, "CY 25 Enplanements"::BIGINT AS enplanements
      FROM read_xlsx(getvariable('raw') || 'airport_passengers.xlsx', header = true, all_varchar = true, stop_at_empty = false) WHERE Rank IS NOT NULL AND ST IS NOT NULL) TO 'data/static/landed/airport_passengers.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Weather stations: the low of winter nights, the high of summer days (Fahrenheit), rain and snow in a year (inches), and in a year
-- the days above 90 F, the nights below freezing, the days with snow, and how much heating and cooling a home needs (degree days).
-- Read as text, because read_csv would open all 15,616 files at once, which is more than a Mac allows.
COPY (SELECT v['STATION'] AS STATION, v['LATITUDE']::DOUBLE AS LATITUDE, v['LONGITUDE']::DOUBLE AS LONGITUDE, v['ELEVATION']::DOUBLE AS ELEVATION, v['NAME'] AS NAME, trim(v['DJF-TMIN-NORMAL'])::DOUBLE AS "DJF-TMIN-NORMAL", trim(v['JJA-TMAX-NORMAL'])::DOUBLE AS "JJA-TMAX-NORMAL",
             trim(v['ANN-PRCP-NORMAL'])::DOUBLE AS "ANN-PRCP-NORMAL", trim(v['ANN-SNOW-NORMAL'])::DOUBLE AS "ANN-SNOW-NORMAL",
             trim(v['ANN-TMAX-AVGNDS-GRTH090'])::DOUBLE AS "ANN-TMAX-AVGNDS-GRTH090", trim(v['ANN-TMIN-AVGNDS-LSTH032'])::DOUBLE AS "ANN-TMIN-AVGNDS-LSTH032", trim(v['ANN-SNOW-AVGNDS-GE001TI'])::DOUBLE AS "ANN-SNOW-AVGNDS-GE001TI", trim(v['ANN-HTDD-NORMAL'])::DOUBLE AS "ANN-HTDD-NORMAL", trim(v['ANN-CLDD-NORMAL'])::DOUBLE AS "ANN-CLDD-NORMAL"
      FROM (SELECT map(string_split(trim(split_part(content, chr(10), 1), '"' || chr(13)), '","'), string_split(trim(split_part(content, chr(10), 2), '"' || chr(13)), '","')) AS v
            FROM read_text(getvariable('raw') || 'climate/*.csv'))) TO 'data/static/landed/climate.parquet' (FORMAT parquet, COMPRESSION zstd);
-- Superfund sites.
COPY (SELECT a.Site_Name, a.Site_EPA_ID, a.State, a.City, a.Status, a.Longitude, a.Latitude
      FROM (SELECT f.attributes AS a FROM features('superfund.json', '{"attributes": {"Site_Name": "VARCHAR", "Site_EPA_ID": "VARCHAR", "State": "VARCHAR", "City": "VARCHAR", "Status": "VARCHAR", "Longitude": "DOUBLE", "Latitude": "DOUBLE"}}'))) TO 'data/static/landed/superfund.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Three government layers that the opendata extension reads by itself. The hospitals' date columns are garbled, and -999 means unknown.
INSTALL opendata FROM community; LOAD opendata;
COPY (SELECT * EXCLUDE (TELEPHONE) FROM hifld_hospitals()) TO 'data/static/landed/hospitals.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (FROM bts_amtrak_stations('-180,15,-60,72')) TO 'data/static/landed/amtrak_stations.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT * EXCLUDE (PHONE_NO, TOLL_FREE_NO, ALT_TOLL_FREE_NO) FROM bts_airports('-180,15,-60,72')) TO 'data/static/landed/airports.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Metro areas: which counties belong to each (micro: a town of 10,000 to 50,000 with its surroundings).
COPY (SELECT "CBSA Code" AS metro_id, "CBSA Title" AS metro, CASE WHEN "Metropolitan/Micropolitan Statistical Area" LIKE 'Metro%' THEN 'metro' ELSE 'micro' END AS size, lpad("FIPS State Code", 2, '0') || lpad("FIPS County Code", 3, '0') AS county_id
      FROM read_xlsx(getvariable('raw') || 'metros.xlsx', header = true, all_varchar = true, range = 'A3:L3000') WHERE "FIPS County Code" IS NOT NULL AND "FIPS State Code" <> '72') TO 'data/static/landed/metros.parquet' (FORMAT parquet, COMPRESSION zstd);

-- WHAT ELSE A PLACE COSTS, HOLDS AND SUFFERS.
-- How clear the sky and how sticky the air is, by the hour, at the 467 stations that measure it: here by season, from 8 to 18 o'clock.
COPY (SELECT STATION, any_value(trim(LATITUDE))::DOUBLE AS LATITUDE, any_value(trim(LONGITUDE))::DOUBLE AS LONGITUDE,
             avg(trim("HLY-CLOD-PCTCLR")::DOUBLE + trim("HLY-CLOD-PCTFEW")::DOUBLE) FILTER (trim("HLY-CLOD-PCTCLR")::DOUBLE >= 0 AND trim("HLY-CLOD-PCTFEW")::DOUBLE >= 0 AND hour::INTEGER BETWEEN 8 AND 18) AS clear_sky_percent,
             avg(trim("HLY-DEWP-NORMAL")::DOUBLE) FILTER (trim("HLY-DEWP-NORMAL")::DOUBLE > -99 AND month::INTEGER IN (6, 7, 8)) AS summer_dew_point
      FROM read_csv(getvariable('raw') || 'climate_hourly/*.csv', header = true, quote = '"', escape = '"', all_varchar = true, union_by_name = true) GROUP BY STATION) TO 'data/static/landed/climate_hourly.parquet' (FORMAT parquet, COMPRESSION zstd);
-- Home prices by year (Federal Housing Finance Agency, repeat sales of the same homes; 100 is the first year of each area).
COPY (SELECT tract, year::INTEGER AS year, TRY_CAST(hpi AS DOUBLE) AS hpi FROM read_csv(getvariable('raw') || 'hpi_tract.csv', header = true, quote = '"', escape = '"', all_varchar = true) WHERE year::INTEGER >= 2013) TO 'data/static/landed/hpi_tract.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT lpad(#1, 5, '0') AS zip_code, TRY_CAST(#2 AS INTEGER) AS year, TRY_CAST(#4 AS DOUBLE) AS hpi FROM read_xlsx(getvariable('raw') || 'hpi_zip5.xlsx', header = true, all_varchar = true, range = 'A6:F1048576', stop_at_empty = true) WHERE TRY_CAST(#2 AS INTEGER) >= 2013) TO 'data/static/landed/hpi_zip5.parquet' (FORMAT parquet, COMPRESSION zstd);
-- Home insurance (US Treasury): the mean premium and how many policies insurers did not renew, by ZIP code.
COPY (SELECT lpad("ZIP Code", 5, '0') AS zip_code, "Year"::INTEGER AS year, TRY_CAST("Premiums Per Policy" AS DOUBLE) AS premium, TRY_CAST("Nonrenewal Rate" AS DOUBLE) AS not_renewed FROM read_xlsx(getvariable('raw') || 'homeowners_insurance.xlsx', sheet = 'Supporting Underlying Metrics', header = true, all_varchar = true, stop_at_empty = true) WHERE TRY_CAST("Year" AS INTEGER) IS NOT NULL) TO 'data/static/landed/homeowners_insurance.parquet' (FORMAT parquet, COMPRESSION zstd);
-- What a kilowatt hour costs a home, by ZIP code and utility (OpenEI).
COPY (SELECT lpad(zip, 5, '0') AS zip_code, utility_name, service_type, res_rate::DOUBLE AS res_rate FROM read_csv([getvariable('raw') || 'power_rates_iou.csv', getvariable('raw') || 'power_rates_non_iou.csv'], header = true, quote = '"', escape = '"', all_varchar = true)) TO 'data/static/landed/power_rates.parquet' (FORMAT parquet, COMPRESSION zstd);
-- Fine particles in the air by tract (CDC and EPA), and the EPA's radon zones by county (1 the highest).
COPY (SELECT lpad(ctfips, 11, '0') AS tract, pm25_avg::DOUBLE AS pm25 FROM read_csv(getvariable('raw') || 'pm25_tract_2022.csv', header = true, quote = '"', escape = '"', all_varchar = true)) TO 'data/static/landed/pm25_tract.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (FROM read_csv(getvariable('raw') || 'radon_zones.csv', header = true, quote = '"', escape = '"', all_varchar = true)) TO 'data/static/landed/radon_zones.parquet' (FORMAT parquet, COMPRESSION zstd);
-- Chargers for electric cars that anybody may use (Department of Energy).
COPY (SELECT "ID" AS id, "Station Name" AS name, "State" AS state, "ZIP" AS zip, TRY_CAST("EV Level2 EVSE Num" AS INTEGER) AS plugs, TRY_CAST("EV DC Fast Count" AS INTEGER) AS fast_plugs, "EV Network" AS network, "Latitude"::DOUBLE AS latitude, "Longitude"::DOUBLE AS longitude
      FROM read_csv(getvariable('raw') || 'ev_chargers.csv', header = true, quote = '"', escape = '"', all_varchar = true)) TO 'data/static/landed/ev_chargers.parquet' (FORMAT parquet, COMPRESSION zstd);
-- Crashes that killed somebody, 2022 to 2024 (NHTSA), and the disasters declared since 1953, by county (FEMA).
COPY (SELECT "YEAR"::INTEGER AS year, "FATALS"::INTEGER AS deaths, TRY_CAST("PEDS" AS INTEGER) AS on_foot, "LATITUDE"::DOUBLE AS latitude, "LONGITUD"::DOUBLE AS longitude
      FROM read_csv(getvariable('raw') || 'fars_accident_*.csv', header = true, quote = '"', escape = '"', all_varchar = true, union_by_name = true, encoding = 'latin-1') WHERE "LATITUDE"::DOUBLE BETWEEN 15 AND 72 AND "LONGITUD"::DOUBLE BETWEEN -180 AND -60) TO 'data/static/landed/fatal_crashes.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT disasterNumber, state, declarationType, declarationDate::TIMESTAMP::DATE AS declared, incidentType, lpad(fipsStateCode, 2, '0') || lpad(fipsCountyCode, 3, '0') AS county_id
      FROM read_csv(getvariable('raw') || 'disasters.csv', header = true, quote = '"', escape = '"', all_varchar = true)) TO 'data/static/landed/disasters.parquet' (FORMAT parquet, COMPRESSION zstd);
-- New homes allowed in 2025, by county (Census Bureau): the second to fourth groups of columns are homes in larger buildings.
COPY (SELECT lpad(trim(column01), 2, '0') || lpad(trim(column02), 3, '0') AS county_id, TRY_CAST(column07 AS INTEGER) + TRY_CAST(column10 AS INTEGER) + TRY_CAST(column13 AS INTEGER) + TRY_CAST(column16 AS INTEGER) AS homes
      FROM read_csv(getvariable('raw') || 'permits_county_2025.txt', header = false, skip = 3, all_varchar = true, null_padding = true) WHERE TRY_CAST(column02 AS INTEGER) IS NOT NULL) TO 'data/static/landed/permits_county.parquet' (FORMAT parquet, COMPRESSION zstd);
-- What each state collects, in thousands of dollars (Census Bureau, fiscal 2025): T40 is income tax of people, T09 general sales tax.
COPY (SELECT * REPLACE (regexp_replace(state_name, '\s+', ' ', 'g') AS state_name) FROM (UNPIVOT (FROM read_xlsx(getvariable('raw') || 'state_taxes_2025.xlsx', header = true, all_varchar = true, range = 'A5:BB100')) ON COLUMNS(* EXCLUDE ("Tax Type", "Item")) INTO NAME state_name VALUE thousands)) TO 'data/static/landed/state_taxes.parquet' (FORMAT parquet, COMPRESSION zstd);
-- School results (US Department of Education's EDFacts through the Urban Institute's Education Data Portal, ODC-By 1.0): of all
-- students tested, how many percent were proficient. The latest years without gaps from the pandemic; below 0 is unknown.
COPY (SELECT lpad(ncessch, 12, '0') AS NCESSCH, year::INTEGER AS year, read_test_num_valid::DOUBLE AS read_tested, read_test_pct_prof_midpt::DOUBLE AS read_percent, math_test_num_valid::DOUBLE AS math_tested, math_test_pct_prof_midpt::DOUBLE AS math_percent
      FROM read_csv(getvariable('raw') || 'school_results_all_students_*.csv', header = true, quote = '"', escape = '"', all_varchar = true, union_by_name = true) WHERE grade_edfacts = '99') TO 'data/static/landed/school_results.parquet' (FORMAT parquet, COMPRESSION zstd);
-- Of those who began a high school, how many percent finished in four years (2019-20).
COPY (SELECT lpad(ncessch, 12, '0') AS NCESSCH, any_value(round(grad_rate_midpt::DOUBLE))::UTINYINT AS graduation_percent FROM read_csv(getvariable('raw') || 'school_graduation_2019.csv', header = true, quote = '"', escape = '"', all_varchar = true)
      WHERE race = '99' AND lep = '99' AND homeless = '99' AND disability = '99' AND econ_disadvantaged = '99' AND foster_care = '99' AND grad_rate_midpt::DOUBLE >= 0 GROUP BY ALL) TO 'data/static/landed/school_graduation.parquet' (FORMAT parquet, COMPRESSION zstd);

-- The National Register of Historic Places, one row for each number: districts by their middle, and everything else.
CREATE OR REPLACE TEMP TABLE historic AS
SELECT NRIS_Refnum AS reference_number, any_value(RESNAME) AS name, any_value(lower(ResType)) AS category, avg(ST_Y(ST_Centroid(geom))) AS latitude, avg(ST_X(ST_Centroid(geom))) AS longitude
FROM (SELECT unnest(f.properties), ST_GeomFromGeoJSON(f.geometry) AS geom
      FROM features('historic_*.geojson', '{"geometry": "JSON", "properties": {"NRIS_Refnum": "VARCHAR", "RESNAME": "VARCHAR", "ResType": "VARCHAR"}}') WHERE f.geometry IS NOT NULL)
WHERE geom IS NOT NULL AND NRIS_Refnum IS NOT NULL GROUP BY NRIS_Refnum;
COPY (SELECT name, reference_number, category, latitude, longitude FROM historic WHERE category IS DISTINCT FROM 'district') TO 'data/static/landed/historic_places.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT name, reference_number, latitude, longitude FROM historic WHERE category = 'district') TO 'data/static/landed/historic_districts.parquet' (FORMAT parquet, COMPRESSION zstd);
-- Minutes by car between ZIP codes, up to an hour and a half.
COPY (SELECT origin_id AS origin, destination_id AS destination, round(min(duration_sec) / 60)::USMALLINT AS minutes FROM read_parquet(getvariable('raw') || 'drive_times/*.parquet') WHERE duration_sec <= 5400 GROUP BY ALL) TO 'data/static/landed/drive_times.parquet' (FORMAT parquet, COMPRESSION zstd);
-- What a modest home rents for with heat and power, by ZIP code (HUD's open table). A ZIP code in two metro areas has several rows.
COPY (SELECT f.attributes.ID AS zip_code, median(f.attributes.SAFMR_0BR)::INTEGER AS studio, median(f.attributes.SAFMR_1BR)::INTEGER AS bedrooms_1, median(f.attributes.SAFMR_2BR)::INTEGER AS bedrooms_2, median(f.attributes.SAFMR_3BR)::INTEGER AS bedrooms_3, median(f.attributes.SAFMR_4BR)::INTEGER AS bedrooms_4
      FROM features('fair_market_rents_*.geojson', '{"attributes": {"ID": "VARCHAR", "SAFMR_0BR": "DOUBLE", "SAFMR_1BR": "DOUBLE", "SAFMR_2BR": "DOUBLE", "SAFMR_3BR": "DOUBLE", "SAFMR_4BR": "DOUBLE"}}') WHERE regexp_matches(f.attributes.ID, '^\d{5}$') GROUP BY ALL) TO 'data/static/landed/fair_market_rents.parquet' (FORMAT parquet, COMPRESSION zstd);
-- The largest ordinary mortgage by county. The sheet's headings hold line breaks and its amounts a dollar sign and commas.
COPY (SELECT lpad(trim(#1), 2, '0') || lpad(trim(#2), 3, '0') AS county_id, regexp_replace(#6, '[^0-9]', '', 'g')::INTEGER AS loan_limit FROM read_csv(getvariable('raw') || 'loan_limits.csv', header = false, all_varchar = true, delim = ',', quote = '"', escape = '"', strict_mode = false) WHERE regexp_matches(trim(#1), '^\d{1,2}$')) TO 'data/static/landed/loan_limits.parquet' (FORMAT parquet, COMPRESSION zstd);
-- Where a road or a path crosses a railway on the same level, and the trains a day.
COPY (SELECT crossingid, TRY_CAST(latitude AS DOUBLE) AS latitude, TRY_CAST(longitude AS DOUBLE) AS longitude, coalesce(TRY_CAST(totaldaylightthrutrains AS INTEGER), 0) + coalesce(TRY_CAST(totalnighttimethrutrains AS INTEGER), 0) + coalesce(TRY_CAST(totalswitchingtrains AS INTEGER), 0) AS trains, whistleban, crossingpurpose, crossingtype
      FROM read_csv(getvariable('raw') || 'railway_crossings.csv', header = true, quote = '"', escape = '"', all_varchar = true) WHERE crossingclosed = 'No' AND crossingposition ILIKE 'at grade%' AND TRY_CAST(latitude AS DOUBLE) BETWEEN 17 AND 72 AND TRY_CAST(longitude AS DOUBLE) BETWEEN -180 AND -64 QUALIFY row_number() OVER (PARTITION BY crossingid ORDER BY revisiondate DESC) = 1) TO 'data/static/landed/railway_crossings.parquet' (FORMAT parquet, COMPRESSION zstd);
-- The towns where the Department of Agriculture does not lend; some outlines cross themselves and are mended.
COPY (SELECT ST_CollectionExtract(ST_MakeValid(ST_GeomFromGeoJSON(f.geometry)), 3) AS shape
      FROM features('rural_ineligible_*.geojson', '{"geometry": "JSON"}') WHERE f.geometry IS NOT NULL AND NOT ST_IsEmpty(ST_CollectionExtract(ST_MakeValid(ST_GeomFromGeoJSON(f.geometry)), 3))) TO 'data/static/landed/rural_ineligible.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT "Facility ID" AS facility_id, "Facility Name" AS name, "Address" AS address, "City/Town" AS city, "State" AS state, lpad("ZIP Code", 5, '0') AS zip_code, "Hospital Type" AS type, TRY_CAST("Hospital overall rating" AS UTINYINT) AS stars
      FROM read_csv(getvariable('raw') || 'hospital_ratings.csv', header = true, quote = '"', escape = '"', all_varchar = true)) TO 'data/static/landed/hospital_ratings.parquet' (FORMAT parquet, COMPRESSION zstd);
