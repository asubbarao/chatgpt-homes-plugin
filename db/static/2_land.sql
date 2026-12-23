-- Step 2 of the static layer: land each downloaded file as Parquet, one statement for each, with only the columns and rows that
-- step 4 reads: a column added there needs adding here. Codes stay text, so that ZIP codes keep their leading zeros. Every file
-- is read by a reader that streams it (read_csv, read_json with a feature on each line, read_parquet), never as one text. The
-- Census outlines are in NAD83, which is within a metre of the WGS 84 used everywhere else, so they are only relabelled.
.read db/static/0_setup.sql
SET VARIABLE raw = 'data/static/raw/';

COPY (SELECT ZCTA5CE20, ST_SetCRS(geom, 'OGC:CRS84') AS geom
  FROM ST_Read(getvariable('raw') || 'zcta_shapes/cb_2020_us_zcta520_500k.shp')) TO 'data/static/landed/zcta_shapes.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT STATEFP, GEOID, NAME, NAMELSAD, STUSPS, ST_SetCRS(geom, 'OGC:CRS84') AS geom
  FROM ST_Read(getvariable('raw') || 'place_shapes/cb_2025_us_place_500k.shp')) TO 'data/static/landed/place_shapes.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT STATEFP, GEOID, NAMELSAD, STUSPS, STATE_NAME, ST_SetCRS(geom, 'OGC:CRS84') AS geom
  FROM ST_Read(getvariable('raw') || 'county_shapes/cb_2025_us_county_500k.shp')) TO 'data/static/landed/county_shapes.parquet' (FORMAT parquet,
  COMPRESSION zstd);
COPY (SELECT GEOID, INTPTLAT, INTPTLONG, ALAND_SQMI FROM read_csv(getvariable('raw') || 'zcta_points/*.txt', delim = '|', header = true, quote = '',
  types = {GEOID: 'VARCHAR'})) TO 'data/static/landed/zcta_points.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT GEOID, INTPTLAT, INTPTLONG FROM read_csv(getvariable('raw') || 'place_points/*.txt', delim = '|', header = true, quote = '',
  types = {GEOID: 'VARCHAR'})) TO 'data/static/landed/place_points.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT GEOID_ZCTA5_20, GEOID_PLACE_20, NAMELSAD_PLACE_20, AREALAND_ZCTA5_20::BIGINT AS AREALAND_ZCTA5_20, AREALAND_PLACE_20::BIGINT AS AREALAND_PLACE_20,
  AREALAND_PART::BIGINT AS AREALAND_PART
      FROM read_csv(getvariable('raw') || 'zcta_place.txt', delim = '|', header = true, quote = '',
        all_varchar = true)) TO 'data/static/landed/zcta_place.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT GEOID_ZCTA5_20, GEOID_COUSUB_20, NAMELSAD_COUSUB_20, AREALAND_ZCTA5_20::BIGINT AS AREALAND_ZCTA5_20,
  AREALAND_COUSUB_20::BIGINT AS AREALAND_COUSUB_20, AREALAND_PART::BIGINT AS AREALAND_PART
      FROM read_csv(getvariable('raw') || 'zcta_cousub.txt', delim = '|', header = true, quote = '',
        all_varchar = true)) TO 'data/static/landed/zcta_cousub.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT GEOID_ZCTA5_20, GEOID_COUNTY_20, NAMELSAD_COUNTY_20, AREALAND_PART::BIGINT AS AREALAND_PART, AREAWATER_PART::BIGINT AS AREAWATER_PART
      FROM read_csv(getvariable('raw') || 'zcta_county.txt', delim = '|', header = true, quote = '',
        all_varchar = true)) TO 'data/static/landed/zcta_county.parquet' (FORMAT parquet, COMPRESSION zstd);

COPY (SELECT NCESSCH, NAME, LAT, LON
  FROM ST_Read(getvariable('raw') || 'public_schools/EDGE_GEOCODE_PUBLICSCH_2526.shp')) TO 'data/static/landed/public_schools.parquet' (FORMAT parquet,
  COMPRESSION zstd);
COPY (SELECT NAME, LAT, LON
  FROM ST_Read(getvariable('raw') || 'private_schools/EDGE_GEOCODE_PRIVATESCH_2324.shp')) TO 'data/static/landed/private_schools.parquet' (FORMAT parquet,
  COMPRESSION zstd);
COPY (SELECT NAME, LAT, LON FROM ST_Read(getvariable('raw') || 'colleges/EDGE_GEOCODE_POSTSECSCH_2526.shp')) TO 'data/static/landed/colleges.parquet' (
  FORMAT parquet, COMPRESSION zstd);
COPY (SELECT NCESSCH, LEAID, LEA_NAME, SY_STATUS_TEXT, CHARTER_TEXT, LEVEL, GSLO, GSHI
      FROM read_csv(getvariable('raw') || 'school_grades/*.csv', header = true, quote = '"', escape = '"',
        all_varchar = true)) TO 'data/static/landed/school_grades.parquet' (FORMAT parquet, COMPRESSION zstd);

COPY (SELECT feed_id, stop_id, stop_name, stop_lat, stop_lon, ntd_id, stop_type_text, location_type, parent_station
  FROM ST_Read(getvariable('raw') || 'transit_stops.gpkg')) TO 'data/static/landed/transit_stops.parquet' (FORMAT parquet, COMPRESSION zstd);
-- Trains and ferries only: nearly every other line is a bus.
COPY (SELECT ntd_id, route_id, route_long_name, route_short_name, route_type_text, route_color, SHAPE FROM ST_Read(getvariable('raw') || 'transit_routes.gpkg')
      WHERE regexp_matches(route_type_text, 'Subway|Tram,|^Rail$|Ferry|Cable tram|Monorail|Funicular')) TO 'data/static/landed/transit_routes.parquet' (
        FORMAT parquet, COMPRESSION zstd);
COPY (SELECT NTAD_NTD_ID, Common_Name, Agency_Name, State
  FROM ST_Read(getvariable('raw') || 'transit_agencies.gpkg')) TO 'data/static/landed/transit_agencies.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT Store_Name, Store_Type, Latitude::DOUBLE AS Latitude, Longitude::DOUBLE AS Longitude
  FROM read_csv(getvariable('raw') || 'food_stores.csv', header = true, quote = '"', escape = '"', all_varchar = true)
      WHERE Store_Type IN ('Supermarket', 'Super Store', 'Grocery Store')) TO 'data/static/landed/food_stores.parquet' (FORMAT parquet, COMPRESSION zstd);

-- The American Community Survey: the homes, and what living there is like, for the country, states, counties, towns, tracts, places, ZIP
-- code areas, metro areas and school districts. Only the estimates (E) that step 4 asks for.
CREATE OR REPLACE TEMP MACRO survey_table(name) AS TABLE
FROM read_csv(getvariable('raw') || 'acs_' || name || '.dat', delim = '|', header = true, quote = '', all_varchar = true)
WHERE GEO_ID[1:9] IN ('0100000US', '0400000US', '0500000US', '0600000US', '1400000US', '1600000US', '860Z200US', '9700000US', '9600000US', '9500000US',
  '310M700US');
-- all homes
COPY (SELECT GEO_ID, COLUMNS('_E(001)$')::BIGINT FROM survey_table('b25001')) TO 'data/static/landed/acs_b25001.parquet' (FORMAT parquet, COMPRESSION zstd);
-- owned, rented
COPY (SELECT GEO_ID, COLUMNS('_E(002|003)$')::BIGINT FROM survey_table('b25003')) TO 'data/static/landed/acs_b25003.parquet' (FORMAT parquet, COMPRESSION zstd);
-- empty: for rent, for sale
COPY (SELECT GEO_ID, COLUMNS('_E(002|004)$')::BIGINT FROM survey_table('b25004')) TO 'data/static/landed/acs_b25004.parquet' (FORMAT parquet, COMPRESSION zstd);
-- people
COPY (SELECT GEO_ID, COLUMNS('_E(001)$')::BIGINT FROM survey_table('b01003')) TO 'data/static/landed/acs_b01003.parquet' (FORMAT parquet, COMPRESSION zstd);
-- income
COPY (SELECT GEO_ID, COLUMNS('_E(001)$')::BIGINT FROM survey_table('b19013')) TO 'data/static/landed/acs_b19013.parquet' (FORMAT parquet, COMPRESSION zstd);
-- home value
COPY (SELECT GEO_ID, COLUMNS('_E(001)$')::BIGINT FROM survey_table('b25077')) TO 'data/static/landed/acs_b25077.parquet' (FORMAT parquet, COMPRESSION zstd);
-- rent
COPY (SELECT GEO_ID, COLUMNS('_E(001)$')::BIGINT FROM survey_table('b25064')) TO 'data/static/landed/acs_b25064.parquet' (FORMAT parquet, COMPRESSION zstd);
-- property tax
COPY (SELECT GEO_ID, COLUMNS('_E(001)$')::BIGINT FROM survey_table('b25103')) TO 'data/static/landed/acs_b25103.parquet' (FORMAT parquet, COMPRESSION zstd);
-- schooling
COPY (SELECT GEO_ID, COLUMNS('_E(001|022|023|024|025)$')::BIGINT FROM survey_table('b15003')) TO 'data/static/landed/acs_b15003.parquet' (FORMAT parquet,
  COMPRESSION zstd);
-- minutes to work
COPY (SELECT GEO_ID, COLUMNS('_E(001|002|003|004|005|006|007|008|009|010|011|012|013)$')::BIGINT
  FROM survey_table('b08303')) TO 'data/static/landed/acs_b08303.parquet' (FORMAT parquet, COMPRESSION zstd);
-- ways to work
COPY (SELECT GEO_ID, COLUMNS('_E(001|010|019|021)$')::BIGINT FROM survey_table('b08301')) TO 'data/static/landed/acs_b08301.parquet' (FORMAT parquet,
  COMPRESSION zstd);
-- year built
COPY (SELECT GEO_ID, COLUMNS('_E(001)$')::BIGINT FROM survey_table('b25035')) TO 'data/static/landed/acs_b25035.parquet' (FORMAT parquet, COMPRESSION zstd);
-- homes in the building
COPY (SELECT GEO_ID, COLUMNS('_E(001|002|003|006|007|008|009)$')::BIGINT
  FROM survey_table('b25024')) TO 'data/static/landed/acs_b25024.parquet' (FORMAT parquet, COMPRESSION zstd);
-- home insurance a year
COPY (SELECT GEO_ID, COLUMNS('_E(004|005|006|007|008|009|010|011|012|013|014|017|018|019|020|021|022|023|024|025|026|027)$')::BIGINT
  FROM survey_table('b25141')) TO 'data/static/landed/acs_b25141.parquet' (FORMAT parquet, COMPRESSION zstd);
-- electricity a month
COPY (SELECT GEO_ID, COLUMNS('_E(004|005|006|007|008|009)$')::BIGINT FROM survey_table('b25132')) TO 'data/static/landed/acs_b25132.parquet' (FORMAT parquet,
  COMPRESSION zstd);
-- rent by bedrooms
COPY (SELECT GEO_ID, COLUMNS('_E(003|004|005)$')::BIGINT FROM survey_table('b25031')) TO 'data/static/landed/acs_b25031.parquet' (FORMAT parquet,
  COMPRESSION zstd);
-- internet
COPY (SELECT GEO_ID, COLUMNS('_E(001|007)$')::BIGINT FROM survey_table('b28002')) TO 'data/static/landed/acs_b28002.parquet' (FORMAT parquet, COMPRESSION zstd);
-- bedrooms
COPY (SELECT GEO_ID, COLUMNS('_E(001|005|006|007)$')::BIGINT FROM survey_table('b25041')) TO 'data/static/landed/acs_b25041.parquet' (FORMAT parquet,
  COMPRESSION zstd);

-- Neighborhoods (tracts), school districts, and where people live.
COPY (SELECT STATEFP, GEOID, NAMELSAD, NAMELSADCO, STUSPS, ST_SetCRS(geom, 'OGC:CRS84') AS geom
  FROM ST_Read(getvariable('raw') || 'tract_shapes/cb_2024_us_tract_500k.shp')) TO 'data/static/landed/tract_shapes.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT kind, STATEFP, GEOID, NAME, STUSPS, LOGRADE, HIGRADE, ST_SetCRS(geom, 'OGC:CRS84') AS geom FROM (
        SELECT 'unsd' AS kind, * FROM ST_Read(getvariable('raw') || 'district_unsd/cb_2025_us_unsd_500k.shp')
        UNION ALL BY NAME SELECT 'elsd' AS kind, * FROM ST_Read(getvariable('raw') || 'district_elsd/cb_2025_us_elsd_500k.shp')
        UNION ALL BY NAME SELECT 'scsd' AS kind, *
          FROM ST_Read(getvariable('raw') || 'district_scsd/cb_2025_us_scsd_500k.shp'))) TO 'data/static/landed/district_shapes.parquet' (FORMAT parquet,
          COMPRESSION zstd);
COPY (SELECT STATEFP, POPULATION::BIGINT AS POPULATION, LATITUDE::DOUBLE AS LATITUDE, LONGITUDE::DOUBLE AS LONGITUDE
      FROM read_csv(getvariable('raw') || 'population_centres.txt', header = true, quote = '"', escape = '"',
        all_varchar = true)) TO 'data/static/landed/population_centres.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT STATEFP, COUNTYFP, TRACTCE, BLKGRPCE, POPULATION::BIGINT AS POPULATION, LATITUDE::DOUBLE AS LATITUDE, LONGITUDE::DOUBLE AS LONGITUDE
      FROM read_csv(getvariable('raw') || 'population_centres_2010.txt', header = true, quote = '"', escape = '"',
        all_varchar = true)) TO 'data/static/landed/population_centres_2010.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Students and teachers of each public school.
COPY (SELECT NCESSCH, LEAID, STUDENT_COUNT::BIGINT AS STUDENT_COUNT
  FROM read_csv(getvariable('raw') || 'school_students/*.csv', header = true, quote = '"', escape = '"', all_varchar = true)
      WHERE TOTAL_INDICATOR = 'Education Unit Total') TO 'data/static/landed/school_students.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT NCESSCH, TEACHERS::DOUBLE AS TEACHERS FROM read_csv(getvariable('raw') || 'school_teachers/*.csv', header = true, quote = '"', escape = '"',
  all_varchar = true)) TO 'data/static/landed/school_teachers.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Walkability by block group, and the jobs in reach. The 12-digit code is rounded in the file (4.8113E+11), so it is put together again from its parts.
COPY (SELECT lpad(STATEFP, 2, '0') || lpad(COUNTYFP, 3, '0') || lpad(TRACTCE, 6, '0') || BLKGRPCE AS GEOID10, NatWalkInd::DOUBLE AS NatWalkInd,
  D5AR::DOUBLE::BIGINT AS D5AR, D5BR::DOUBLE::BIGINT AS D5BR
      FROM read_csv(getvariable('raw') || 'walkability.csv', header = true, quote = '"', escape = '"',
        all_varchar = true)) TO 'data/static/landed/walkability.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Natural hazards by tract: of 100 tracts, how many lose less to each.
COPY (SELECT TRACTFIPS, COLUMNS('^(IFLD|CFLD|WFIR|HRCN|TRND|ERQK|HWAV|WNTW|HAIL)_ALR_NPCTL$')::DOUBLE
      FROM read_csv(getvariable('raw') || 'risk_index/NRI_Table_CensusTracts.csv', header = true, quote = '"', escape = '"',
        all_varchar = true)) TO 'data/static/landed/risk_index.parquet' (FORMAT parquet, COMPRESSION zstd);

-- The ground that floods with a chance of one in a hundred or more in any year, streamed from file to file. Invalid outlines are
-- repaired. One narrower than a metre is empty after the rounding, and an empty outline meets no building.
COPY (SELECT FLD_ZONE, ST_ReducePrecision(CASE WHEN ST_IsValid(simple) THEN simple ELSE ST_MakeValid(simple) END, 0.00001) AS geom
      FROM (SELECT FLD_ZONE, ST_SimplifyPreserveTopology(geom, 0.0001) AS simple FROM read_parquet(getvariable('raw') || 'flood_zones.parquet')
        WHERE SFHA_TF = 'T'))
TO 'data/static/landed/flood' (FORMAT parquet, COMPRESSION zstd, PER_THREAD_OUTPUT, OVERWRITE_OR_IGNORE);

-- Crimes reported to the police in the newest year there is, which stands in the title. The digits behind some names are the numbers of footnotes.
INSTALL excel; LOAD excel;
CREATE OR REPLACE TEMP MACRO crime_year(file) AS (SELECT coalesce(max(TRY_CAST(regexp_extract(A, '\b(20\d\d)\b', 1) AS INTEGER)),
  error('no year in the title of ' || file)) FROM read_xlsx(getvariable('raw') || file, header = false, all_varchar = true, range = 'A1:A4',
  stop_at_empty = false));
SELECT CASE WHEN crime_year('crime_table8.xlsx') <> crime_year('crime_table10.xlsx') THEN error('the crimes of cities and counties are of two different years')
  END;
COPY (SELECT regexp_replace(A, '\d+$', '') AS state, regexp_replace(B, '\d+$', '') AS city, C::DOUBLE::BIGINT AS population, D::DOUBLE::BIGINT AS violent_crime,
  I::DOUBLE::BIGINT AS property_crime
      FROM read_xlsx(getvariable('raw') || 'crime_table8.xlsx', header = false, all_varchar = true, range = 'A5:M9000', stop_at_empty = false)
        WHERE B IS NOT NULL) TO 'data/static/landed/crime_city.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT regexp_replace(A, '\d+$', '') AS state, regexp_replace(C, '\d+$', '') AS county, D::DOUBLE::BIGINT AS violent_crime,
  I::DOUBLE::BIGINT AS property_crime
      FROM read_xlsx(getvariable('raw') || 'crime_table10.xlsx', header = false, all_varchar = true, range = 'A6:M2560', stop_at_empty = false)
        WHERE C IS NOT NULL) TO 'data/static/landed/crime_county.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Airports with airline flights (at least 2,500 passengers a year), without the totals at the end of the sheet.
COPY (SELECT Locid AS ARPT_ID, Hub AS hub FROM read_xlsx(getvariable('raw') || 'airport_passengers.xlsx', header = true, all_varchar = true,
  stop_at_empty = false) WHERE Rank IS NOT NULL AND ST IS NOT NULL) TO 'data/static/landed/airport_passengers.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Weather stations: the low of winter nights, the high of summer days (Fahrenheit), rain and snow in a year (inches), and in a year
-- the days above 90 F, the nights below freezing, the days with snow, and how much heating and cooling a home needs (degree days).
-- 15,616 files of two lines, names and values, each with names of its own. Read line by line, because matching the names of all
-- the files (union_by_name) opens them all at once, which is more than a Mac allows.
COPY (SELECT v['STATION'] AS STATION, v['LATITUDE']::DOUBLE AS LATITUDE, v['LONGITUDE']::DOUBLE AS LONGITUDE,
             trim(v['DJF-TMIN-NORMAL'])::DOUBLE AS "DJF-TMIN-NORMAL", trim(v['JJA-TMAX-NORMAL'])::DOUBLE AS "JJA-TMAX-NORMAL",
             trim(v['ANN-PRCP-NORMAL'])::DOUBLE AS "ANN-PRCP-NORMAL",
             trim(v['ANN-SNOW-NORMAL'])::DOUBLE AS "ANN-SNOW-NORMAL", trim(v['ANN-TMAX-AVGNDS-GRTH090'])::DOUBLE AS "ANN-TMAX-AVGNDS-GRTH090",
             trim(v['ANN-TMIN-AVGNDS-LSTH032'])::DOUBLE AS "ANN-TMIN-AVGNDS-LSTH032",
             trim(v['ANN-SNOW-AVGNDS-GE001TI'])::DOUBLE AS "ANN-SNOW-AVGNDS-GE001TI", trim(v['ANN-HTDD-NORMAL'])::DOUBLE AS "ANN-HTDD-NORMAL",
             trim(v['ANN-CLDD-NORMAL'])::DOUBLE AS "ANN-CLDD-NORMAL"
      FROM (SELECT map(string_split(trim(max(line) FILTER (starts_with(line, '"STATION"')), '"'), '","'),
        string_split(trim(max(line) FILTER (NOT starts_with(line, '"STATION"')), '"'), '","')) AS v
            FROM read_csv(getvariable('raw') || 'climate/*.csv', columns = {'line': 'VARCHAR'}, header = false, delim = chr(1), quote = '', escape = '',
              auto_detect = false, filename = 'file', buffer_size = 500000, max_line_size = 200000)
              GROUP BY file)) TO 'data/static/landed/climate.parquet' (FORMAT parquet, COMPRESSION zstd);
-- Superfund sites.
COPY (SELECT a.Site_Name, a.Status, a.Longitude, a.Latitude
      FROM (SELECT feature.attributes AS a FROM read_json(getvariable('raw') || 'superfund_sites_*.ndjson', format = 'newline_delimited',
        columns = {'feature': 'STRUCT(attributes STRUCT(Site_Name VARCHAR, Status VARCHAR, Longitude DOUBLE, Latitude DOUBLE))'})))
        TO 'data/static/landed/superfund.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Three government layers that the opendata extension reads by itself. The hospitals' date columns are garbled, and -999 means unknown.
INSTALL opendata FROM community; LOAD opendata;
COPY (SELECT ID, NAME, ADDRESS, ZIP, TYPE, STATUS, TRAUMA, LATITUDE, LONGITUDE
  FROM hifld_hospitals()) TO 'data/static/landed/hospitals.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT StationName, StnType, StaType, lat, lon FROM bts_amtrak_stations('-180,15,-60,72')) TO 'data/static/landed/amtrak_stations.parquet' (
  FORMAT parquet, COMPRESSION zstd);
COPY (SELECT ARPT_ID, ARPT_NAME, SITE_TYPE_CODE, LAT_DECIMAL, LONG_DECIMAL FROM bts_airports('-180,15,-60,72')) TO 'data/static/landed/airports.parquet' (
  FORMAT parquet, COMPRESSION zstd);

-- Metro areas: which counties belong to each (micro: a town of 10,000 to 50,000 with its surroundings).
COPY (SELECT "CBSA Code" AS metro_id, "CBSA Title" AS metro, CASE WHEN starts_with("Metropolitan/Micropolitan Statistical Area", 'Metro') THEN 'metro'
  ELSE 'micro' END AS size, lpad("FIPS State Code", 2, '0') || lpad("FIPS County Code", 3, '0') AS county_id
      FROM read_xlsx(getvariable('raw') || 'metros.xlsx', header = true, all_varchar = true, range = 'A3:L3000') WHERE "FIPS County Code" IS NOT NULL
        AND "FIPS State Code" <> '72') TO 'data/static/landed/metros.parquet' (FORMAT parquet, COMPRESSION zstd);

-- WHAT ELSE A PLACE COSTS, HOLDS AND SUFFERS.
-- How clear the sky and how sticky the air is, by the hour, at the 467 stations that measure it: here the share of clear hours from 8
-- to 18 o'clock, and the dew point of the summer. Each file has columns of its own, so they are matched by name.
-- A buffer of 2 MB a file and not the usual 32: with 467 files open that is most of the memory.
COPY (SELECT STATION, LATITUDE, LONGITUDE, avg(clear + few) FILTER (clear >= 0 AND few >= 0 AND hour BETWEEN 8 AND 18) AS clear_sky_percent,
  avg(dew_point) FILTER (dew_point > -99 AND month IN (6, 7, 8)) AS summer_dew_point
      FROM (SELECT STATION, trim(LATITUDE)::DOUBLE AS LATITUDE, trim(LONGITUDE)::DOUBLE AS LONGITUDE, month::INTEGER AS month, hour::INTEGER AS hour,
        trim("HLY-CLOD-PCTCLR")::DOUBLE AS clear, trim("HLY-CLOD-PCTFEW")::DOUBLE AS few, trim("HLY-DEWP-NORMAL")::DOUBLE AS dew_point
            FROM read_csv(getvariable('raw') || 'climate_hourly/*.csv', header = true, quote = '"', escape = '"', all_varchar = true, union_by_name = true,
              buffer_size = 2000000, max_line_size = 100000)) GROUP BY ALL) TO 'data/static/landed/climate_hourly.parquet' (FORMAT parquet, COMPRESSION zstd);
-- Home prices by year (Federal Housing Finance Agency, repeat sales of the same homes; 100 is the first year of each area).
COPY (SELECT tract, year::INTEGER AS year, TRY_CAST(hpi AS DOUBLE) AS hpi
  FROM read_csv(getvariable('raw') || 'hpi_tract.csv', header = true, quote = '"', escape = '"', all_varchar = true)
  WHERE year::INTEGER >= 2013) TO 'data/static/landed/hpi_tract.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT lpad(#1, 5, '0') AS zip_code, TRY_CAST(#2 AS INTEGER) AS year, TRY_CAST(#4 AS DOUBLE) AS hpi
  FROM read_xlsx(getvariable('raw') || 'hpi_zip5.xlsx', header = true, all_varchar = true, range = 'A6:F1048576', stop_at_empty = true)
  WHERE TRY_CAST(#2 AS INTEGER) >= 2013) TO 'data/static/landed/hpi_zip5.parquet' (FORMAT parquet, COMPRESSION zstd);
-- Home insurance (US Treasury): the mean premium and how many policies insurers did not renew, by ZIP code.
COPY (SELECT lpad("ZIP Code", 5, '0') AS zip_code, "Year"::INTEGER AS year, TRY_CAST("Premiums Per Policy" AS DOUBLE) AS premium,
  TRY_CAST("Nonrenewal Rate" AS DOUBLE) AS not_renewed
  FROM read_xlsx(getvariable('raw') || 'homeowners_insurance.xlsx', sheet = 'Supporting Underlying Metrics', header = true, all_varchar = true,
  stop_at_empty = true) WHERE TRY_CAST("Year" AS INTEGER) IS NOT NULL) TO 'data/static/landed/homeowners_insurance.parquet' (FORMAT parquet, COMPRESSION zstd);
-- What a kilowatt hour costs a home, by ZIP code and utility (OpenEI).
COPY (SELECT lpad(zip, 5, '0') AS zip_code, utility_name, service_type, res_rate::DOUBLE AS res_rate
  FROM read_csv([getvariable('raw') || 'power_rates_iou.csv', getvariable('raw') || 'power_rates_non_iou.csv'], header = true, quote = '"', escape = '"',
  all_varchar = true)) TO 'data/static/landed/power_rates.parquet' (FORMAT parquet, COMPRESSION zstd);
-- Fine particles in the air by tract (CDC and EPA), and the EPA's radon zones by county (1 the highest).
COPY (SELECT lpad(ctfips, 11, '0') AS tract, pm25_avg::DOUBLE AS pm25
  FROM read_csv(getvariable('raw') || 'pm25_tract_2022.csv', header = true, quote = '"', escape = '"',
  all_varchar = true)) TO 'data/static/landed/pm25_tract.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT state, county, zone FROM read_csv(getvariable('raw') || 'radon_zones.csv', header = true, quote = '"', escape = '"',
  all_varchar = true)) TO 'data/static/landed/radon_zones.parquet' (FORMAT parquet, COMPRESSION zstd);
-- Chargers for electric cars that anybody may use (Department of Energy).
COPY (SELECT "Station Name" AS name, TRY_CAST("EV Level2 EVSE Num" AS INTEGER) AS plugs, TRY_CAST("EV DC Fast Count" AS INTEGER) AS fast_plugs,
  "EV Network" AS network, "Latitude"::DOUBLE AS latitude, "Longitude"::DOUBLE AS longitude
      FROM read_csv(getvariable('raw') || 'ev_chargers.csv', header = true, quote = '"', escape = '"',
        all_varchar = true)) TO 'data/static/landed/ev_chargers.parquet' (FORMAT parquet, COMPRESSION zstd);
-- Crashes that killed somebody, 2022 to 2024 (NHTSA), and the disasters declared since 1953, by county (FEMA).
COPY (SELECT "YEAR"::INTEGER AS year, TRY_CAST("PEDS" AS INTEGER) AS on_foot, "LATITUDE"::DOUBLE AS latitude, "LONGITUD"::DOUBLE AS longitude
      FROM read_csv(getvariable('raw') || 'fars_accident_*.csv', header = true, quote = '"', escape = '"', all_varchar = true, union_by_name = true,
        encoding = 'latin-1') WHERE "LATITUDE"::DOUBLE BETWEEN 15 AND 72
        AND "LONGITUD"::DOUBLE BETWEEN -180 AND -60) TO 'data/static/landed/fatal_crashes.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT disasterNumber, declarationType, declarationDate::TIMESTAMP::DATE AS declared, incidentType, lpad(fipsStateCode, 2, '0')
  || lpad(fipsCountyCode, 3, '0') AS county_id
      FROM read_csv(getvariable('raw') || 'disasters.csv', header = true, quote = '"', escape = '"',
        all_varchar = true)) TO 'data/static/landed/disasters.parquet' (FORMAT parquet, COMPRESSION zstd);
-- New homes allowed in 2025, by county (Census Bureau): the second to fourth groups of columns are homes in larger buildings.
COPY (SELECT lpad(trim(column01), 2, '0') || lpad(trim(column02), 3, '0') AS county_id, TRY_CAST(column07 AS INTEGER) + TRY_CAST(column10 AS INTEGER)
  + TRY_CAST(column13 AS INTEGER) + TRY_CAST(column16 AS INTEGER) AS homes
      FROM read_csv(getvariable('raw') || 'permits_county_2025.txt', header = false, skip = 3, all_varchar = true, null_padding = true)
        WHERE TRY_CAST(column02 AS INTEGER) IS NOT NULL) TO 'data/static/landed/permits_county.parquet' (FORMAT parquet, COMPRESSION zstd);
-- What each state collects, in thousands of dollars (Census Bureau, fiscal 2025): T40 is income tax of people, T09 general sales tax.
COPY (SELECT regexp_replace(state_name, '\s+', ' ', 'g') AS state_name, "Item", thousands
  FROM (UNPIVOT (FROM read_xlsx(getvariable('raw') || 'state_taxes_2025.xlsx', header = true, all_varchar = true, range = 'A5:BB100'))
  ON COLUMNS(* EXCLUDE ("Tax Type", "Item")) INTO NAME state_name VALUE thousands)
  WHERE trim("Item") IN ('T40', 'T09')) TO 'data/static/landed/state_taxes.parquet' (FORMAT parquet, COMPRESSION zstd);
-- School results (US Department of Education's EDFacts through the Urban Institute's Education Data Portal, ODC-By 1.0): of all
-- students tested, how many percent were proficient. The latest years without gaps from the pandemic; below 0 is unknown.
COPY (SELECT lpad(ncessch, 12, '0') AS NCESSCH, year::INTEGER AS year, read_test_num_valid::DOUBLE AS read_tested,
  read_test_pct_prof_midpt::DOUBLE AS read_percent, math_test_num_valid::DOUBLE AS math_tested, math_test_pct_prof_midpt::DOUBLE AS math_percent
      FROM read_csv(getvariable('raw') || 'school_results_all_students_*.csv', header = true, quote = '"', escape = '"', all_varchar = true,
        union_by_name = true) WHERE grade_edfacts = '99') TO 'data/static/landed/school_results.parquet' (FORMAT parquet, COMPRESSION zstd);
-- Of those who began a high school, how many percent finished in four years (2019-20).
COPY (SELECT lpad(ncessch, 12, '0') AS NCESSCH, max(round(grad_rate_midpt::DOUBLE))::UTINYINT AS graduation_percent
  FROM read_csv(getvariable('raw') || 'school_graduation_2019.csv', header = true, quote = '"', escape = '"', all_varchar = true)
      WHERE race = '99' AND lep = '99' AND homeless = '99' AND disability = '99' AND econ_disadvantaged = '99' AND foster_care = '99'
        AND grad_rate_midpt::DOUBLE >= 0 GROUP BY ALL) TO 'data/static/landed/school_graduation.parquet' (FORMAT parquet, COMPRESSION zstd);

-- The National Register of Historic Places, one row for each number: districts by their middle, and everything else. The table is
-- there because the outlines are read once for two files. A number that one layer calls a district and the other a building is a district.
CREATE OR REPLACE TEMP TABLE historic AS
SELECT reference_number, min(name) AS name, CASE WHEN bool_or(category = 'district') THEN 'district' ELSE min(category) END AS category,
  avg(ST_Y(middle)) AS latitude, avg(ST_X(middle)) AS longitude
FROM (SELECT feature.properties.NRIS_Refnum AS reference_number, feature.properties.RESNAME AS name, lower(feature.properties.ResType) AS category,
  ST_Centroid(ST_GeomFromGeoJSON(feature.geometry)) AS middle
      FROM read_json(getvariable('raw') || 'nrhp_*.ndjson', format = 'newline_delimited',
        columns = {'feature': 'STRUCT(geometry JSON, properties STRUCT(NRIS_Refnum VARCHAR, RESNAME VARCHAR, ResType VARCHAR))'}))
WHERE middle IS NOT NULL AND reference_number IS NOT NULL GROUP BY reference_number;
COPY (SELECT name, reference_number, category, latitude, longitude FROM historic WHERE category IS DISTINCT
  FROM 'district') TO 'data/static/landed/historic_places.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT name, reference_number, latitude, longitude FROM historic WHERE category = 'district') TO 'data/static/landed/historic_districts.parquet' (
  FORMAT parquet, COMPRESSION zstd);
DROP TABLE historic;
-- Minutes by car between ZIP codes, up to an hour and a half.
COPY (SELECT origin_id AS origin, destination_id AS destination, round(min(duration_sec) / 60)::USMALLINT AS minutes
  FROM read_parquet(getvariable('raw') || 'drive_times/*.parquet') WHERE duration_sec <= 5400
  GROUP BY ALL) TO 'data/static/landed/drive_times.parquet' (FORMAT parquet, COMPRESSION zstd);
-- What a modest home rents for with heat and power, by ZIP code (HUD's open table). A ZIP code in two metro areas has several rows.
COPY (SELECT a.ID AS zip_code, median(a.SAFMR_0BR)::INTEGER AS studio, median(a.SAFMR_1BR)::INTEGER AS bedrooms_1, median(a.SAFMR_2BR)::INTEGER AS bedrooms_2,
  median(a.SAFMR_3BR)::INTEGER AS bedrooms_3, median(a.SAFMR_4BR)::INTEGER AS bedrooms_4
      FROM (SELECT feature.attributes AS a
        FROM read_json(getvariable('raw') || 'fair_rents_*.ndjson', format = 'newline_delimited',
        columns = {'feature': 'STRUCT(attributes STRUCT(ID VARCHAR, SAFMR_0BR DOUBLE, SAFMR_1BR DOUBLE, SAFMR_2BR DOUBLE, SAFMR_3BR DOUBLE, SAFMR_4BR '
        'DOUBLE))'}))
      WHERE regexp_full_match(a.ID, '\d{5}') GROUP BY ALL) TO 'data/static/landed/fair_market_rents.parquet' (FORMAT parquet, COMPRESSION zstd);
-- The largest ordinary mortgage by county. The sheet's headings hold line breaks and its amounts a dollar sign and commas.
COPY (SELECT lpad(trim(#1), 2, '0') || lpad(trim(#2), 3, '0') AS county_id, regexp_replace(#6, '[^0-9]', '', 'g')::INTEGER AS loan_limit
  FROM read_csv(getvariable('raw') || 'loan_limits.csv', header = false, all_varchar = true, delim = ',', quote = '"', escape = '"', strict_mode = false)
  WHERE regexp_matches(trim(#1), '^\d{1,2}$')) TO 'data/static/landed/loan_limits.parquet' (FORMAT parquet, COMPRESSION zstd);
-- Where a road or a path crosses a railway on the same level, and the trains a day.
COPY (SELECT TRY_CAST(latitude AS DOUBLE) AS latitude, TRY_CAST(longitude AS DOUBLE) AS longitude, coalesce(TRY_CAST(totaldaylightthrutrains AS INTEGER), 0)
  + coalesce(TRY_CAST(totalnighttimethrutrains AS INTEGER), 0) + coalesce(TRY_CAST(totalswitchingtrains AS INTEGER), 0) AS trains, whistleban, crossingtype
      FROM read_csv(getvariable('raw') || 'railway_crossings.csv', header = true, quote = '"', escape = '"', all_varchar = true) WHERE crossingclosed = 'No'
        AND starts_with(lower(crossingposition), 'at grade') AND TRY_CAST(latitude AS DOUBLE) BETWEEN 17 AND 72 AND TRY_CAST(longitude AS DOUBLE)
        BETWEEN -180 AND -64 QUALIFY row_number()
        OVER (PARTITION BY crossingid ORDER BY revisiondate DESC) = 1) TO 'data/static/landed/railway_crossings.parquet' (FORMAT parquet, COMPRESSION zstd);
-- The towns where the Department of Agriculture does not lend; some outlines cross themselves and are mended.
COPY (SELECT ST_CollectionExtract(ST_MakeValid(ST_GeomFromGeoJSON(feature.geometry)), 3) AS shape
      FROM read_json(getvariable('raw') || 'no_rural_loans_*.ndjson', format = 'newline_delimited', columns = {'feature': 'STRUCT(geometry JSON)'})
        WHERE feature.geometry IS NOT NULL) TO 'data/static/landed/rural_ineligible.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT "Facility Name" AS name, "Address" AS address, lpad("ZIP Code", 5, '0') AS zip_code, TRY_CAST("Hospital overall rating" AS UTINYINT) AS stars
      FROM read_csv(getvariable('raw') || 'hospital_ratings.csv', header = true, quote = '"', escape = '"', all_varchar = true)
        WHERE stars IS NOT NULL) TO 'data/static/landed/hospital_ratings.parquet' (FORMAT parquet, COMPRESSION zstd);
