-- Step 4 of the static layer: which city has which ZIP codes, and the outlines of both. Needs no network.
.read db/static/0_setup.sql
.read db/addresses.sql

-- 1. city_zips: the ZIP codes of a city, from the Census Bureau's lists of how ZIP code areas and places overlap.
-- rank 1: cities and other places; rank 2: towns, townships and New York's boroughs, asked only when no place has the name.
CREATE OR REPLACE TEMP TABLE states AS SELECT DISTINCT STATEFP AS fips, STUSPS AS state, STATE_NAME AS state_name FROM 'data/static/landed/county_shapes.parquet' WHERE STATEFP <= '56';
-- The everyday names of a Census place: 'Boise City city' is 'boise city' and 'boise', 'Nashville-Davidson
-- metropolitan government (balance)' is 'nashville-davidson' and 'nashville'.
CREATE OR REPLACE TEMP MACRO census_names(name) AS list_distinct(list_transform([
    regexp_replace(regexp_replace(name, ' \(balance\)$', ''), ' (city and borough|(metropolitan|metro|consolidated|unified) government|urban county|[a-z]+|CDP|County)$', ''),
    regexp_replace(name, ' City city$', ''),
    CASE WHEN regexp_matches(name, ' government| urban county') THEN regexp_extract(name, '^[^-/]+') ELSE name END,
    regexp_replace(name, '^Urban (.*) CDP$', '\1'),
    regexp_replace(name, '^.*\((.*)\) city$', '\1')], lambda n: city_key(n)));
COPY (
  WITH shared AS (
    SELECT 1 AS rank, GEOID_ZCTA5_20 AS zip_code, GEOID_PLACE_20 AS place, NAMELSAD_PLACE_20 AS name, AREALAND_PART::DOUBLE AS part, AREALAND_ZCTA5_20::DOUBLE AS land, AREALAND_PLACE_20::DOUBLE AS city_land
    FROM 'data/static/landed/zcta_place.parquet'
    UNION ALL
    SELECT 2, GEOID_ZCTA5_20, GEOID_COUSUB_20, NAMELSAD_COUSUB_20, AREALAND_PART::DOUBLE, AREALAND_ZCTA5_20::DOUBLE, AREALAND_COUSUB_20::DOUBLE
    FROM 'data/static/landed/zcta_cousub.parquet' WHERE regexp_matches(NAMELSAD_COUSUB_20, ' (town|township|borough|village|city)$')
  ), named AS (
    SELECT state, unnest(census_names(name)) AS city, zip_code, rank, part / nullif(land, 0) AS share, land
    FROM shared JOIN states ON fips = left(place, 2)
    WHERE zip_code IS NOT NULL AND (part > 0.01 * land OR part > 0.01 * city_land)  -- not a ZIP code that only touches the city's edge
  )
  -- in the order worth reading them: mostly inside the city first, then built-up (small) before rural
  SELECT state, city, rank::UTINYINT AS rank, zip_code, (row_number() OVER (PARTITION BY state, city, rank ORDER BY share >= 0.5 DESC, land >= 2600000 DESC, land, zip_code))::USMALLINT AS turn
  FROM (SELECT state, city, rank, zip_code, max(share) AS share, max(land) AS land FROM named GROUP BY ALL)
  ORDER BY state, city, rank, turn
) TO 'db/static/data/city_zips.parquet' (FORMAT parquet, COMPRESSION zstd);

-- 2. Outlines for the map, true to about 100 metres.
CREATE OR REPLACE TEMP TABLE zip_county AS  -- the county, and so the state, that holds most of a ZIP code area
SELECT GEOID_ZCTA5_20 AS zip_code, NAMELSAD_COUNTY_20 AS county, state, state_name
FROM 'data/static/landed/zcta_county.parquet' JOIN states ON fips = left(GEOID_COUNTY_20, 2) WHERE GEOID_ZCTA5_20 IS NOT NULL
QUALIFY row_number() OVER (PARTITION BY GEOID_ZCTA5_20 ORDER BY AREALAND_PART DESC, AREAWATER_PART DESC) = 1;
CREATE OR REPLACE TEMP MACRO map_shape(shape) AS ST_ReducePrecision(ST_SimplifyPreserveTopology(shape, 0.001), 0.0001);
COPY (
  SELECT ZCTA5CE20 AS zip_code, state, map_shape(geom) AS shape FROM 'data/static/landed/zcta_shapes.parquet' JOIN zip_county ON zip_code = ZCTA5CE20 ORDER BY zip_code
) TO 'db/static/data/zip_shapes.parquet' (FORMAT parquet, COMPRESSION zstd, ROW_GROUP_SIZE 2048);
COPY (
  SELECT GEOID AS place_id, NAME AS city, city_key(NAME) AS city_key, STUSPS AS state, INTPTLAT AS latitude, INTPTLONG AS longitude, map_shape(geom) AS shape
  FROM 'data/static/landed/place_shapes.parquet' JOIN states ON fips = STATEFP LEFT JOIN (SELECT GEOID, INTPTLAT, INTPTLONG FROM 'data/static/landed/place_points.parquet') USING (GEOID)
  ORDER BY state, city, place_id
) TO 'db/static/data/places.parquet' (FORMAT parquet, COMPRESSION zstd, ROW_GROUP_SIZE 2048);

-- 3. ZIP codes with their city, county and middle: the start of the table that step 6 enriches.
-- The middle is where the addresses are, not the middle of the land, so that distances are those of a typical home.
-- ZIP codes made since the 2020 census have no outline but do have addresses.
CREATE OR REPLACE TEMP TABLE address_zips AS
SELECT zip_code, arg_max(state, addresses) AS state, sum(addresses)::INTEGER AS addresses, sum(latitude * addresses) / sum(addresses) AS latitude, sum(longitude * addresses) / sum(addresses) AS longitude
FROM (  -- a ZIP code mistyped in a far away county must not move the middle: keep what is within about 30 miles of the median
  SELECT *, median(latitude) OVER z AS mid_lat, median(longitude) OVER z AS mid_lon FROM 'data/static/landed/overture_addresses.parquet' WINDOW z AS (PARTITION BY zip_code)
) WHERE abs(latitude - mid_lat) < 0.45 AND abs(longitude - mid_lon) < 0.6 GROUP BY zip_code;
CREATE OR REPLACE TEMP TABLE post_cities AS  -- what the addresses call the city; NULL city: they don't say
SELECT zip_code, city FROM (SELECT zip_code, city, sum(addresses) AS n FROM 'data/static/landed/overture_addresses.parquet' WHERE length(city) > 1 GROUP BY ALL)
QUALIFY row_number() OVER (PARTITION BY zip_code ORDER BY n DESC, city) = 1;
CREATE OR REPLACE TEMP TABLE place_cities AS  -- the Census place that holds most of the ZIP code area
SELECT GEOID_ZCTA5_20 AS zip_code, NAME AS city FROM 'data/static/landed/zcta_place.parquet' JOIN (SELECT GEOID, NAME FROM 'data/static/landed/place_shapes.parquet') ON GEOID = GEOID_PLACE_20
QUALIFY row_number() OVER (PARTITION BY GEOID_ZCTA5_20 ORDER BY AREALAND_PART DESC) = 1;
COPY (
  SELECT zip_code, coalesce(c.state, a.state) AS state,
         -- 'Bozeman' on an envelope, 'Four Corners' on the map: people use both
         array_to_string(list_transform(string_split(lower(o.city), ' '), lambda w: upper(w[1]) || w[2:]), ' ') AS post_city, regexp_replace(p.city, '^Urban ', '') AS place, c.county,
         round(coalesce(a.latitude, z.INTPTLAT), 5) AS latitude, round(coalesce(a.longitude, z.INTPTLONG), 5) AS longitude,
         round(z.ALAND_SQMI, 2) AS land_sq_miles, coalesce(a.addresses, 0) AS addresses, z.INTPTLAT IS NOT NULL AS has_shape
  FROM (SELECT GEOID AS zip_code, INTPTLAT, INTPTLONG, ALAND_SQMI FROM 'data/static/landed/zcta_points.parquet' SEMI JOIN zip_county ON zip_code = GEOID) z
  FULL JOIN address_zips a USING (zip_code) LEFT JOIN zip_county c USING (zip_code) LEFT JOIN place_cities p USING (zip_code) LEFT JOIN post_cities o USING (zip_code)
  WHERE z.INTPTLAT IS NOT NULL OR a.addresses >= 50  -- fewer, without an outline: typing mistakes
) TO 'data/static/landed/zip_middles.parquet' (FORMAT parquet, COMPRESSION zstd);
