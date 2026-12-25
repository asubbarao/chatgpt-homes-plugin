-- Step 3 of the static layer: land the US part of Overture Maps (open data, overturemaps.org) as Parquet, only the
-- features and columns the later steps read. About ten minutes on a fast line. Run from the repo folder.
.read db/static/0_setup.sql
SET threads = 24;  -- the scans wait for many small reads over the network, not for the processor
-- The newest release: one stays online for about two months.
SET VARIABLE overture = (
  SELECT 's3://overturemaps-us-west-2/release/' || max(release) || '/'
  FROM (SELECT parse_path(file)[list_position(parse_path(file), 'release') + 1] AS release
        FROM glob('s3://overturemaps-us-west-2/release/*/theme=divisions/type=division/*.parquet')));
SELECT coalesce(getvariable('overture'), error('Overture Maps lists no release')) AS taken_from;
-- A box around the 50 states. It also holds parts of Canada, Mexico and the Caribbean; step 4 drops what is in no US county.
CREATE OR REPLACE TEMP MACRO us_box(b) AS b.xmin BETWEEN -180 AND -66 AND b.ymin BETWEEN 18 AND 72;

-- Pharmacies, libraries and the other places people like to have near. Not places of worship: which ones are near a home
-- is not something to choose homes by on a person's behalf.
COPY (
  SELECT id, taxonomy."primary" AS category, names."primary" AS name, confidence, (bbox.xmin + bbox.xmax) / 2 AS longitude,
    (bbox.ymin + bbox.ymax) / 2 AS latitude
  FROM read_parquet(getvariable('overture') || 'theme=places/type=place/*.parquet')
  WHERE us_box(bbox) AND addresses[1].country = 'US' AND confidence >= 0.7 AND operating_status IS DISTINCT FROM 'permanently_closed'
    AND CASE WHEN taxonomy."primary" IN ('restaurant', 'pharmacy', 'library', 'coffee_shop', 'cafe', 'bakery', 'bar', 'pub', 'gastropub', 'brewery',
      'cocktail_bar', 'gym', 'sport_or_fitness_facility', 'yoga_studio', 'rock_climbing_gym',
                                 'preschool', 'day_care_preschool', 'child_care_and_day_care', 'urgent_care_clinic', 'emergency_department',
                                 'emergency_or_urgent_care_facility', 'veterinarian', 'farmers_market',
                                 'movie_theater', 'theatre_venue', 'music_venue', 'museum', 'history_museum', 'art_museum', 'science_museum',
                                 'childrens_museum', 'zoo', 'aquarium', 'stadium_arena', 'golf_course', 'ski_resort', 'marina', 'hiking_trail',
                                 'community_center', 'swimming_pool', 'hardware_store', 'warehouse_club_store', 'department_store', 'shopping_mall',
                                 'post_office', 'fire_station', 'police_station', 'ev_charging_station') THEN true
             ELSE ends_with(taxonomy."primary", '_restaurant') END
) TO 'data/static/landed/overture_places.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Stops, stations, ferry terminals and airports (from OpenStreetMap).
COPY (
  SELECT id, class, names."primary" AS name, source_tags AS tags, ST_X(ST_Centroid(geometry)) AS longitude, ST_Y(ST_Centroid(geometry)) AS latitude
  FROM read_parquet(getvariable('overture') || 'theme=base/type=infrastructure/*.parquet')
  WHERE us_box(bbox) AND class IN ('bus_stop', 'bus_station', 'railway_station', 'railway_halt', 'subway_station', 'ferry_terminal', 'international_airport',
    'regional_airport', 'municipal_airport', 'airport')
) TO 'data/static/landed/overture_transit.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Parks and playgrounds with their outlines (from OpenStreetMap).
COPY (
  SELECT id, class, names."primary" AS name, source_tags AS tags, geometry
  FROM read_parquet(getvariable('overture') || 'theme=base/type=land_use/*.parquet')
  WHERE us_box(bbox) AND class IN ('park', 'state_park', 'national_park', 'nature_reserve', 'dog_park', 'playground')
) TO 'data/static/landed/overture_land.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Highways, other main roads and railways as lines: what one hears from a home, and what one drives to work on.
COPY (
  SELECT id, subtype, class, names."primary" AS name, [{'network': r.network, 'ref': r."ref"} FOR r IN routes IF r."ref" IS NOT NULL] AS routes,
    list_contains(flatten([f."values" FOR f IN coalesce(road_flags, rail_flags)]), 'is_tunnel') AS tunnel, geometry
  FROM read_parquet(getvariable('overture') || 'theme=transportation/type=segment/*.parquet')
  WHERE us_box(bbox) AND CASE subtype WHEN 'road' THEN class IN ('motorway', 'trunk', 'primary') AND subclass IS DISTINCT FROM 'link'
    WHEN 'rail' THEN class = 'standard_gauge' ELSE false END
) TO 'data/static/landed/overture_roads.parquet' (FORMAT parquet, COMPRESSION zstd);

-- The sea, the bigger lakes and beaches.
COPY (
  SELECT id, class, names."primary" AS name, geometry FROM read_parquet(getvariable('overture') || 'theme=base/type=water/*.parquet')
  WHERE us_box(bbox) AND CASE WHEN subtype = 'ocean' THEN true
                              WHEN subtype IN ('lake', 'reservoir') THEN class IN ('lake', 'reservoir') AND names."primary" IS NOT NULL
                                AND (bbox.xmax - bbox.xmin) * (bbox.ymax - bbox.ymin) > 0.0001
                              ELSE false END
  UNION ALL
  SELECT id, class, names."primary", geometry FROM read_parquet(getvariable('overture') || 'theme=base/type=land/*.parquet') WHERE us_box(bbox)
    AND class = 'beach'
) TO 'data/static/landed/overture_shore.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Which ZIP code and city 117 million street addresses give, as counts on a grid of about 100 metres: where in a ZIP code
-- people live, and what its post office calls the town.
COPY (
  SELECT left(postcode, 5) AS zip_code, address_levels[1]."value" AS state, upper(coalesce(postal_city, address_levels[2]."value")) AS city,
         round((bbox.xmin + bbox.xmax) / 2, 3) AS longitude, round((bbox.ymin + bbox.ymax) / 2, 3) AS latitude, count(postcode) AS addresses
  FROM read_parquet(getvariable('overture') || 'theme=addresses/type=address/*.parquet')
  WHERE country = 'US' AND regexp_matches(postcode, '^\d{5}')
  GROUP BY ALL
) TO 'data/static/landed/overture_addresses.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Where the country's buildings are, as counts on the same grid: which places near a river or a coast are lived in.
COPY (
  SELECT round((bbox.xmin + bbox.xmax) / 2, 3) AS longitude, round((bbox.ymin + bbox.ymax) / 2, 3) AS latitude, count(bbox.xmin) AS buildings
  FROM read_parquet(getvariable('overture') || 'theme=buildings/type=building/*.parquet') WHERE us_box(bbox) GROUP BY ALL
) TO 'data/static/landed/overture_buildings.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Neighborhoods by the names people use, and every town and hamlet. Overture has an outline for four in ten neighborhoods,
-- for the rest a point (shape is NULL). parts: what a neighborhood lies in, the biggest first, such as ['New York', 'Queens'].
COPY (
  SELECT id, d.subtype, d.class, names."primary" AS name, list_distinct([r."value" FOR r IN names.rules IF r."value" <> names."primary"]) AS also_called,
    region[4:] AS state,
         [h."name" FOR h IN hierarchies[1] IF h.subtype NOT IN ('country', 'region', 'county') AND h.division_id <> id] AS parts, population,
         cartography.prominence AS prominence,
         ST_X(geometry) AS longitude, ST_Y(geometry) AS latitude, shape
  FROM read_parquet(getvariable('overture') || 'theme=divisions/type=division/*.parquet') d
  LEFT JOIN (SELECT division_id AS id, ST_Union_Agg(geometry) AS shape
    FROM read_parquet(getvariable('overture') || 'theme=divisions/type=division_area/*.parquet')
             WHERE country = 'US' AND class = 'land' AND subtype IN ('macrohood', 'neighborhood', 'microhood') GROUP BY division_id) USING (id)
  WHERE country = 'US' AND d.subtype IN ('macrohood', 'neighborhood', 'microhood', 'locality')
) TO 'data/static/landed/overture_divisions.parquet' (FORMAT parquet, COMPRESSION zstd);
