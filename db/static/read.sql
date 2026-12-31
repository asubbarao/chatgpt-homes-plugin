-- The static layer as the plugin reads it while it runs: three files that db/static/4_build.sql makes (part 8 there). What only the build and
-- its checks ask, and every other column, is in whole.sql. Run from the repo folder, after db/addresses.sql. Needs no extension and no network.
SET GLOBAL parquet_metadata_cache = true;  -- the files' headers are read once: half a megabyte in memory for all of them
-- The areas a search asks about: ZIP codes, cities, towns, the names of cities, and neighborhoods with a name.
CREATE OR REPLACE VIEW static_us AS SELECT * REPLACE (latitude::DOUBLE AS latitude, longitude::DOUBLE AS longitude)
  FROM 'db/static/data/us/areas.parquet';

-- Things to be near. Schools also have level, low_grade, high_grade, students, students_per_teacher and run_by (the district
-- or charter that runs it), and how its students did: test_rank (0 to 100 among schools of its state and level), the percent
-- proficient in reading and math (2018-19) and the percent who graduated in four years (2019-20).
-- Those with a pin are in the file ChatGPT asks as well (ask.sql). The others are edges and lines (outline), and bus stops without a name.
CREATE OR REPLACE VIEW static_points AS
SELECT state, x, y, kind, name, detail, latitude::DOUBLE AS latitude, longitude::DOUBLE AS longitude, false AS outline, zip_code, source,
  school_level AS level, low_grade, high_grade, students, students_per_teacher, district AS run_by, test_rank, reading_percent, math_percent, graduation_percent
  FROM 'db/static/data/ask/places.parquet'
UNION ALL BY NAME
SELECT state, x, y, kind, name, detail, latitude::DOUBLE AS latitude, longitude::DOUBLE AS longitude, outline, zip_code, source
  FROM 'db/static/data/us/outlines.parquet';
CREATE OR REPLACE VIEW static_zips AS SELECT zip_code, state, latitude, longitude, zip_facts.*, homes, people, living, crime, risk, climate, market,
  school_rank, getting_around, school_district FROM static_us WHERE kind = 'zip';
-- The list is opened in the SELECT: opened in a join, with its positions beside it, the scan lost its filter and naming a place took 5.3 s, not 0.7 s.
CREATE OR REPLACE VIEW static_city_zips AS SELECT state, city_key AS city, rank, unnest(zip_codes) AS zip_code, unnest(range(1, len(zip_codes) + 1)) AS turn
  FROM static_us WHERE kind = 'city_name';
-- Neighborhoods by the names people use: Capitol Hill in Seattle. zip_codes: the ZIP codes it stands in, the one with most
-- of it first. outline: false where only its middle is known, and it is taken as a circle of half a mile (a mile for a big
-- part of a city): say so. parts: what it lies in, such as New York and Queens. city is the county where there is no city.
CREATE OR REPLACE VIEW static_named_neighborhoods AS SELECT name, city_key AS name_key, also_called, in_city AS city, parts, in_county AS county,
  in_metro AS metro, state, zip_code, zip_codes, outline, latitude, longitude, 'overture:' || detail AS id FROM static_us
  WHERE kind = 'named_neighborhood';
-- The neighborhoods of a name in a state, and in a city if that is known: neighborhoods_called('Capitol Hill', 'WA', NULL).
-- More than one row: several cities have one of that name, so ask which.
CREATE OR REPLACE MACRO neighborhoods_called(p_name, p_state, p_city) AS TABLE
SELECT * FROM static_named_neighborhoods
WHERE state = upper(p_state) AND list_contains(list_prepend(name_key, also_called), city_key(p_name))
  AND CASE WHEN p_city IS NULL THEN true ELSE list_contains([city_key(p) FOR p IN list_prepend(city, parts)], city_key(p_city)) END;
CREATE OR REPLACE MACRO static_miles(lat1, lon1, lat2, lon2) AS
  7917.5 * asin(sqrt(sin(radians(lat2 - lat1) / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(radians(lon2 - lon1) / 2) ** 2));
