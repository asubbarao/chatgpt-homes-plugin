-- Step 3 of the static layer: land the US part of Overture Maps (open data, overturemaps.org) as Parquet, only the
-- features and columns the later steps read. About ten minutes on a fast line. Run from the repo folder.
.read db/static/0_setup.sql
SET threads = 24;  -- the scans wait for many small reads over the network, not for the processor
SET VARIABLE overture = 's3://overturemaps-us-west-2/release/2026-12-16.0/';  -- a release stays online for about two months
-- A box around the 50 states. It also holds parts of Canada, Mexico and the Caribbean; step 4 drops what is in no US county.
CREATE OR REPLACE TEMP MACRO us_box(b) AS b.xmin BETWEEN -180 AND -66 AND b.ymin BETWEEN 18 AND 72;

-- Pharmacies and libraries.
COPY (
  SELECT id, taxonomy."primary" AS category, names."primary" AS name, confidence, (bbox.xmin + bbox.xmax) / 2 AS longitude, (bbox.ymin + bbox.ymax) / 2 AS latitude
  FROM read_parquet(getvariable('overture') || 'theme=places/type=place/*.parquet')
  WHERE us_box(bbox) AND addresses[1].country = 'US' AND confidence >= 0.7 AND operating_status IS DISTINCT FROM 'permanently_closed'
    AND taxonomy."primary" IN ('pharmacy', 'library')
) TO 'data/static/landed/overture_places.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Stops, stations, ferry terminals and airports (from OpenStreetMap).
COPY (
  SELECT id, class, names."primary" AS name, source_tags AS tags, ST_X(ST_Centroid(geometry)) AS longitude, ST_Y(ST_Centroid(geometry)) AS latitude
  FROM read_parquet(getvariable('overture') || 'theme=base/type=infrastructure/*.parquet')
  WHERE us_box(bbox) AND class IN ('bus_stop', 'bus_station', 'railway_station', 'railway_halt', 'subway_station', 'ferry_terminal', 'international_airport', 'regional_airport', 'municipal_airport', 'airport')
) TO 'data/static/landed/overture_transit.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Parks and playgrounds with their outlines (from OpenStreetMap).
COPY (
  SELECT id, class, names."primary" AS name, source_tags AS tags, geometry
  FROM read_parquet(getvariable('overture') || 'theme=base/type=land_use/*.parquet')
  WHERE us_box(bbox) AND class IN ('park', 'state_park', 'national_park', 'nature_reserve', 'dog_park', 'playground')
) TO 'data/static/landed/overture_land.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Which ZIP code and city 117 million street addresses give, as counts on a grid of about 100 metres: where in a ZIP code
-- people live, and what its post office calls the town.
COPY (
  SELECT left(postcode, 5) AS zip_code, address_levels[1]."value" AS state, upper(coalesce(postal_city, address_levels[2]."value")) AS city,
         round((bbox.xmin + bbox.xmax) / 2, 3) AS longitude, round((bbox.ymin + bbox.ymax) / 2, 3) AS latitude, count(*) AS addresses
  FROM read_parquet(getvariable('overture') || 'theme=addresses/type=address/*.parquet')
  WHERE country = 'US' AND regexp_matches(postcode, '^\d{5}')
  GROUP BY ALL
) TO 'data/static/landed/overture_addresses.parquet' (FORMAT parquet, COMPRESSION zstd);
