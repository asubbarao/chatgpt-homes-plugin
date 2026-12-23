-- Layer 3, homes: merged when somebody searches, from whatever has landed for that area. Nothing here is stored or
-- rebuilt. Table macros; plain SQL, goes online for nothing. Needs db/addresses.sql, db/2_landed.sql and db/4_map.sql.

CREATE OR REPLACE MACRO miles_between(lat1, lon1, lat2, lon2) AS
  3958.8 * 2 * asin(sqrt(pow(sin(radians(lat2 - lat1) / 2), 2) + cos(radians(lat1)) * cos(radians(lat2)) * pow(sin(radians(lon2 - lon1) / 2), 2)));

-- How an address is written when the Census geocoder is asked about it.
CREATE OR REPLACE MACRO geocode_key(address, city, state, zip_code) AS lower(concat_ws('|', regexp_replace(address, ',.*', ''), city, state, zip_code));

-- The areas of one search, as a list: each is a ZIP code if there is one, else a city. Everything below takes the whole
-- list and answers in one go, so that twelve ZIP codes are one question and not twelve.
CREATE OR REPLACE MACRO area(p_city, p_state, p_zip) AS {'city': p_city::VARCHAR, 'state': p_state::VARCHAR, 'zip_code': p_zip::VARCHAR};
CREATE OR REPLACE MACRO areas_asked(p_areas) AS TABLE
SELECT DISTINCT upper(a.state) AS state, a.zip_code, CASE WHEN a.zip_code IS NULL THEN city_key(a.city) END AS city_key FROM (SELECT unnest(p_areas) AS a);

-- The listings of some areas, the newest reading of each, placed on the map where its site did not say. A page is read
-- again after a day, so a listing older than two is no longer shown.
CREATE OR REPLACE MACRO listings_among(p_areas) AS TABLE
WITH asked AS MATERIALIZED (FROM areas_asked(p_areas))
SELECT l.* EXCLUDE (page, facts, from_nearby) REPLACE (coalesce(l.zip_code, g.zip_code) AS zip_code, coalesce(l.latitude, g.latitude) AS latitude, coalesce(l.longitude, g.longitude) AS longitude,
         -- a $1 house is a site's way of not naming a price, and one for $2,100 is a rental filed as a sale
         CASE WHEN price_usd >= CASE WHEN price_kind = 'list' THEN 5000 ELSE 100 END THEN price_usd END AS price_usd, CASE WHEN price_max_usd >= CASE WHEN price_kind = 'list' THEN 5000 ELSE 100 END THEN price_max_usd END AS price_max_usd),
       CASE WHEN address IS NULL OR coalesce(l.zip_code, g.zip_code) IS NULL THEN split_part(home_id, '#', 1) ELSE concat(street_key(address), '|', coalesce(l.zip_code, g.zip_code)) END AS address_key
FROM listings l LEFT JOIN geocodes g ON l.address IS NOT NULL AND g.asked = geocode_key(l.address, l.city, l.state, l.zip_code)
WHERE l.fetched_at > now() - INTERVAL 2 DAYS
  AND ((l.state, coalesce(l.zip_code, g.zip_code)) IN (SELECT (state, zip_code) FROM asked WHERE zip_code IS NOT NULL)
    OR (l.state, city_key(l.city)) IN (SELECT (state, city_key) FROM asked WHERE zip_code IS NULL))
-- the Census Bureau's point before a home record's, which is sometimes half a mile off
QUALIFY row_number() OVER (PARTITION BY home_id ORDER BY l.fetched_at DESC, g.latitude IS NULL, g.placed_by IS NOT DISTINCT FROM 'records', l.page) = 1;
CREATE OR REPLACE MACRO listings_in(p_city, p_state, p_zip) AS TABLE FROM listings_among([area(p_city, p_state, p_zip)]);

-- What rent is typical in a ZIP code (Census Bureau, all sizes of home together), to see a rent that cannot be for the whole home. A
-- small table made when the database is set up, like zip_middles below: every merge asks it, and the map itself is a large file.
DROP VIEW IF EXISTS typical_rents; DROP VIEW IF EXISTS typical_city_rents;  -- what they were called before, in a database made then
-- fair: what the government takes as a fair rent there for a studio and for one to four bedrooms (HUD), in that order. A rent
-- under half of it for its size is not the rent of a whole home on the open market.
CREATE OR REPLACE TABLE zip_rents AS
SELECT zip_code, living.rent::DOUBLE AS rent, nullif(living.home_value, 0)::DOUBLE AS home_value,
       [market.fair_rent_studio, market.fair_rent_1_bedroom, market.fair_rent_2_bedrooms, market.fair_rent_3_bedrooms, market.fair_rent_4_bedrooms]::DOUBLE[] AS fair
FROM static_zips WHERE living.rent > 0 OR living.home_value > 0 OR market.fair_rent_2_bedrooms > 0;
-- The fair rent for a home of so many bedrooms: five or more count as four.
CREATE OR REPLACE MACRO fair_rent(fair, bedrooms) AS fair[least(greatest(bedrooms, 0), 4)::INTEGER + 1];
-- The same for a city, for a listing whose ZIP code nobody gives. Of two towns with one name in a state, the bigger.
CREATE OR REPLACE TABLE city_rents AS SELECT city_key, state, arg_max(living.rent, people)::DOUBLE AS rent FROM static_us WHERE kind IN ('city', 'town') AND living.rent > 0 GROUP BY city_key, state;

-- The areas' homes on the market, one row per listing. Listings that are the same place on different sites share a
-- place_id and each other's facts; what is still missing comes from the home's public record.
-- Price is always a listing's own. A size or bath count borrowed from the building is a range.
-- p_zips: only these ZIP codes of the areas ('' for homes without one). Nothing below joins homes of two ZIP codes, so the parts
-- put together are the whole; a rule that did would have to end db/routes/homes.sql's merging by ZIP code.
CREATE OR REPLACE MACRO in_part(p_zips, zip_code) AS p_zips IS NULL OR list_contains(p_zips, coalesce(zip_code, ''));
CREATE OR REPLACE MACRO listed_among(p_areas, p_zips := NULL::VARCHAR[]) AS TABLE
WITH RECURSIVE l AS MATERIALIZED (FROM listings_among(p_areas) WHERE in_part(p_zips, zip_code)), spots AS (
  SELECT address_key, min(zip_code) AS zip_code,  -- min, not any_value: the same rows must always give the same places
         avg(latitude) AS latitude, avg(longitude) AS longitude,
         regexp_replace(regexp_replace(lower(min(building_name)), '\b(the|apartments?|apartment homes|at)\b', '', 'g'), '[^a-z0-9]', '', 'g') AS name_key,
         contains(address_key, ' ') AS is_address  -- not a listing known only by its id
  FROM l GROUP BY address_key
), same AS (
  -- Same ZIP code, and one of three things. The same building name: close by when both are on the map (a short name
  -- such as 'Vue' only at the same spot), since two complexes of one name can stand miles apart. Or the same house number, kind of
  -- street and direction at the same spot, with a street name spelled nearly the same and the same unit: a slip of the finger, never Oak Dr and Oak Ct,
  -- N Main and S Main, or apartments 6R and 6S. A direction only one of them gives does not count against them.
  SELECT a.address_key AS one, b.address_key AS other
  FROM spots a JOIN spots b ON a.zip_code = b.zip_code AND a.address_key <> b.address_key
  WHERE (a.name_key = b.name_key AND a.name_key <> '' AND CASE WHEN a.latitude IS NULL OR b.latitude IS NULL THEN length(a.name_key) >= 5
           ELSE miles_between(a.latitude, a.longitude, b.latitude, b.longitude) < CASE WHEN length(a.name_key) >= 5 THEN 0.5 ELSE 0.05 END END)
     OR (a.is_address AND b.is_address AND key_house(a.address_key) = key_house(b.address_key) AND key_unit(a.address_key) = key_unit(b.address_key) AND key_kind(a.address_key) = key_kind(b.address_key)
         AND (key_direction(a.address_key) = key_direction(b.address_key) OR '-' IN (key_direction(a.address_key), key_direction(b.address_key)))
         AND miles_between(a.latitude, a.longitude, b.latitude, b.longitude) < 0.05 AND jaro_winkler_similarity(key_name(a.address_key), key_name(b.address_key)) > 0.85
         AND least(length(key_name(a.address_key)), length(key_name(b.address_key))) >= 6  -- a slip of the pen in a long name; Avenue B is not Avenue C
         AND regexp_replace(key_name(a.address_key), '[^0-9]+', ' ', 'g') = regexp_replace(key_name(b.address_key), '[^0-9]+', ' ', 'g'))  -- 92nd is not 93rd
  UNION ALL
  -- One site writes '4633 Douglas' and another '4633 Douglas Street', wherever they put it on the map: the same home, unless
  -- the ZIP code also has a '4633 Douglas Avenue', when nobody can tell which is meant.
  SELECT unnest([one, other]) AS one, unnest([other, one]) AS other
  FROM (SELECT a.address_key AS one, min(b.address_key) AS other FROM spots a JOIN spots b ON untyped_key(b.address_key) = untyped_key(a.address_key) AND b.address_key <> a.address_key
        WHERE a.is_address AND b.is_address AND key_kind(a.address_key) = '-' AND key_kind(b.address_key) <> '-'
          AND (key_direction(a.address_key) = key_direction(b.address_key) OR '-' IN (key_direction(a.address_key), key_direction(b.address_key)))
        GROUP BY a.address_key HAVING count(*) = 1)
), reached AS (
  SELECT address_key, address_key AS place_key FROM spots
  UNION
  SELECT same.other, reached.place_key FROM reached JOIN same ON same.one = reached.address_key
), roots AS (SELECT address_key, min(place_key) AS place_id FROM reached GROUP BY address_key),
placed AS (SELECT l.*, place_id, concat(building_key(address), '|', zip_code) AS building FROM l JOIN roots USING (address_key)),
-- A rent that cannot be the whole home's. Under half the fair rent of the ZIP code for the listing's size, a building's smallest
-- size: a room, or a home kept for people under an income limit, which is honest and is not what was asked for. And student
-- housing is let by the bedroom, its card giving that rent beside "4 BR" without saying so: three or more bedrooms for under
-- three quarters of what is typical in the ZIP code (two for under half), or less than a smaller home in the same building.
-- The home stays, with its price as the site gives it and this said beside it.
doubts AS (
  SELECT l.home_id, CASE
    -- for sale at under a tenth of what homes there are worth: an auction's opening bid, a share, a lot or a rental filed as a sale
    WHEN l.price_kind = 'list' THEN concat('may not be the asking price: $', l.price_usd, ', where $', t.home_value::INTEGER, ' is typical for a home')
    WHEN l.price_usd < fair_rent(t.fair, l.bedrooms) * 0.5
      THEN concat('may be for a room, or for people under an income limit: $', l.price_usd, ' for ', CASE WHEN l.bedrooms < 1 THEN 'a studio' WHEN l.bedrooms < 2 THEN '1 bedroom' ELSE concat(l.bedrooms::INTEGER, ' bedrooms') END,
                  ', where $', fair_rent(t.fair, l.bedrooms)::INTEGER, ' is a fair rent')
    WHEN l.bedrooms >= 2 AND l.price_usd < coalesce(t.rent, c.rent) * CASE WHEN l.bedrooms >= 3 THEN 0.75 ELSE 0.5 END
      THEN concat('may be the rent for one bedroom: $', l.price_usd, ' for ', l.bedrooms::INTEGER, ' bedrooms, where $', coalesce(t.rent, c.rent)::INTEGER, ' is typical for a home')
    WHEN smaller.price_usd IS NOT NULL
      THEN concat('may be the rent for one bedroom: $', l.price_usd, ' for ', l.bedrooms::INTEGER, ' bedrooms, less than a smaller home in the same building ($', smaller.price_usd, ')') END AS price_note
  FROM l LEFT JOIN zip_rents t USING (zip_code) LEFT JOIN city_rents c ON c.city_key = city_key(l.city) AND c.state = l.state
  LEFT JOIN (SELECT a.home_id, max(b.price_usd) AS price_usd FROM l a JOIN l b ON b.source = a.source AND split_part(b.home_id, '#', 1) = split_part(a.home_id, '#', 1)
               AND contains(a.home_id, '#') AND b.bedrooms < a.bedrooms AND b.price_usd > a.price_usd * 1.1 GROUP BY a.home_id) smaller USING (home_id)
  WHERE CASE l.price_kind WHEN 'rent_monthly' THEN l.price_usd IS NOT NULL WHEN 'list' THEN l.price_usd < t.home_value * 0.1 END
),
-- What a building's homes of each size cost, where its site was asked size by size ('rentable:3#2' is building 3's two-bedrooms): the
-- building's own row then knows that its three-bedrooms are over a budget, whatever its studios cost.
sized AS (SELECT split_part(home_id, '#', 1) AS home_id, list({'bedrooms': bedrooms, 'price_usd': price_usd}) AS unit_prices FROM l WHERE contains(home_id, '#') AND bedrooms IS NOT NULL AND price_usd IS NOT NULL GROUP BY 1),
places AS (  -- the union of what every site says about a place
  SELECT place_id, avg(latitude) AS latitude, avg(longitude) AS longitude,
         min(building_name) AS building_name, min(property_type) AS property_type, first(photo_url ORDER BY home_id) FILTER (photo_url IS NOT NULL) AS photo_url, min(year_built) AS year_built,
         min(bathrooms) AS bathrooms, max(coalesce(bathrooms_max, bathrooms)) AS bathrooms_max, min(sqft) AS sqft, max(coalesce(sqft_max, sqft)) AS sqft_max,
         coalesce(flatten(list(features) FILTER (features IS NOT NULL)), []) AS features
  FROM placed GROUP BY place_id
), sites AS (
  SELECT place_id, list({'source': source, 'url': source_url, 'price_usd': price_usd, 'price_max_usd': price_max_usd, 'as_of': as_of} ORDER BY source) AS listed_on
  FROM (SELECT place_id, source, first(source_url ORDER BY price_usd NULLS LAST, source_url) AS source_url, min(price_usd) AS price_usd,
               max(coalesce(price_max_usd, price_usd)) AS price_max_usd, strftime(max(fetched_at), '%Y-%m-%d') AS as_of
        FROM placed GROUP BY place_id, source)
  GROUP BY place_id
), around_here AS MATERIALIZED (  -- the records of these ZIP codes; asked for by ZIP code, the scan skips the rest of the country
  FROM records WHERE zip_code IN (SELECT DISTINCT zip_code FROM l)
), found AS (  -- a home's own record: the one at its address, or for a listing that leaves out the kind of street, the only one it can mean
  SELECT address_key, address_key AS record_key FROM around_here WHERE address_key IN (SELECT address_key FROM l)
  UNION ALL
  SELECT k.address_key, min(r.address_key) FROM (SELECT DISTINCT address_key FROM l WHERE contains(address_key, ' ') AND key_kind(address_key) = '-') k
  JOIN around_here r ON untyped_key(r.address_key) = untyped_key(k.address_key) AND r.address_key <> k.address_key
    AND (key_direction(r.address_key) = key_direction(k.address_key) OR '-' IN (key_direction(r.address_key), key_direction(k.address_key)))
  GROUP BY k.address_key HAVING count(*) = 1
), record AS (
  SELECT DISTINCT ON (f.address_key) r.* REPLACE (nullif(r.bathrooms, 0) AS bathrooms, f.address_key AS address_key), f.record_key
  FROM found f JOIN around_here r ON r.address_key = f.record_key ORDER BY f.address_key, f.record_key <> f.address_key, r.record_id
), buildings AS (  -- what the records of a building's other homes agree on
  SELECT building, mode(property_type) AS property_type, mode(year_built) AS year_built, avg(latitude) AS latitude, avg(longitude) AS longitude
  FROM around_here WHERE building IN (SELECT building FROM placed) GROUP BY building
)
-- A record describes one home, so it fills a one-home listing fully and a whole-building listing only
-- with what is true of the building. An apartment building often has one record at its street address, with the whole
-- building's size and no bedroom count: size and bathrooms are taken only from a record that counts the same bedrooms.
SELECT l.home_id, l.source, l.source_url, l.fetched_at, l.status, l.listing_level, coalesce(l.building_name, p.building_name) AS building_name,
       l.unit, l.address, l.city, l.state, l.zip_code,
       coalesce(l.latitude, p.latitude, r.latitude, b.latitude) AS latitude, coalesce(l.longitude, p.longitude, r.longitude, b.longitude) AS longitude,
       coalesce(l.property_type, p.property_type, r.property_type, b.property_type) AS property_type,
       CASE WHEN l.listing_level = 'unit' THEN coalesce(l.bedrooms, r.bedrooms) ELSE l.bedrooms END AS bedrooms, l.bedrooms_max,
       coalesce(l.bathrooms, p.bathrooms, CASE WHEN l.listing_level = 'unit' AND r.bedrooms = coalesce(l.bedrooms, r.bedrooms) THEN r.bathrooms END) AS bathrooms, CASE WHEN l.bathrooms IS NULL THEN p.bathrooms_max ELSE l.bathrooms_max END AS bathrooms_max,
       coalesce(l.sqft, p.sqft, CASE WHEN l.listing_level = 'unit' AND r.bedrooms = coalesce(l.bedrooms, r.bedrooms) THEN r.sqft END) AS sqft, CASE WHEN l.sqft IS NULL THEN p.sqft_max ELSE l.sqft_max END AS sqft_max,
       coalesce(l.lot_sqft, r.lot_sqft) AS lot_sqft, coalesce(l.year_built, p.year_built, r.year_built, b.year_built) AS year_built,
       l.price_usd, l.price_max_usd, l.price_kind, l.price_includes_fees, d.price_note, z.unit_prices, coalesce(l.photo_url, p.photo_url) AS photo_url,
       list_sort(list_distinct(list_concat(p.features, coalesce(r.features, [])))) AS features,
       r.last_sold_usd, r.last_sold_date, l.place_id, l.address_key, r.record_key, s.listed_on
FROM placed l JOIN places p USING (place_id) JOIN sites s USING (place_id) LEFT JOIN doubts d USING (home_id) LEFT JOIN sized z USING (home_id)
LEFT JOIN record r ON r.address_key = l.address_key LEFT JOIN buildings b ON b.building = l.building
-- For sale with no type, bedrooms, bathrooms or size from anybody, and no home on record there: an empty lot, not a home.
WHERE l.status <> 'for_sale' OR coalesce(l.property_type, p.property_type, r.property_type, b.property_type) IS NOT NULL
   OR coalesce(l.bedrooms, p.bathrooms, p.sqft) IS NOT NULL;

CREATE OR REPLACE MACRO listed_in(p_city, p_state, p_zip) AS TABLE FROM listed_among([area(p_city, p_state, p_zip)]);

-- Every home we know of in the areas. A home on record that no site lists is here too, as 'not_listed', with no price,
-- unless p_listed says that only homes on the market are wanted: then the records are not read for it at all.
CREATE OR REPLACE MACRO homes_among(p_areas, p_listed, p_zips := NULL::VARCHAR[]) AS TABLE
WITH listed AS MATERIALIZED (FROM listed_among(p_areas, p_zips := p_zips)), asked AS MATERIALIZED (FROM areas_asked(p_areas) WHERE NOT p_listed)
SELECT * EXCLUDE (address_key, record_key) FROM listed
UNION ALL BY NAME
SELECT concat('record:', record_id) AS home_id, 'realestatedataset' AS source, fetched_at, 'not_listed' AS status, 'unit' AS listing_level,
       street AS address, unit, city, state, zip_code, latitude, longitude, property_type, bedrooms, nullif(bathrooms, 0) AS bathrooms, sqft, lot_sqft, year_built,
       features, last_sold_usd, last_sold_date, address_key AS place_id, [] AS listed_on
FROM records WHERE NOT p_listed AND in_part(p_zips, zip_code) AND ((state, zip_code) IN (SELECT (state, zip_code) FROM asked WHERE zip_code IS NOT NULL) OR (state, city_key) IN (SELECT (state, city_key) FROM asked WHERE zip_code IS NULL))
  AND address_key NOT IN (SELECT address_key FROM listed) AND address_key NOT IN (SELECT record_key FROM listed WHERE record_key IS NOT NULL);
CREATE OR REPLACE MACRO homes_in(p_city, p_state, p_zip) AS TABLE FROM homes_among([area(p_city, p_state, p_zip)], false);

-- The same with the nearest place for each of p_asks, within five miles, measured against the static layer. An ask is a kind
-- and, or NULL, words the place's detail and name must contain and a school's fewest and most students, as in db/6_areas.sql; `ask` in the answer is its number.
-- map_known false: the home has no location, so nothing is claimed about what is near it. p_ids: only these homes, or
-- NULL for all. Joined by tile and never by state: the nearest school may be across the state line.
CREATE OR REPLACE MACRO homes_near_among(p_areas, p_asks, p_ids, p_listed) AS TABLE
WITH area AS MATERIALIZED (
  SELECT *, map_square(latitude, longitude) AS square FROM homes_among(p_areas, p_listed) WHERE p_ids IS NULL OR list_contains(p_ids, home_id)
), asks AS MATERIALIZED (SELECT a.kind, lower(a.detail) AS detail, lower(a.name) AS name, a.min_students, a.max_students, ask::INTEGER AS ask FROM (SELECT unnest(p_asks) AS a, generate_subscripts(p_asks, 1) AS ask)
), squares AS (  -- homes within about 100 metres of each other share the search for the nearest place
  SELECT square, avg(latitude) AS lat, avg(longitude) AS lon FROM area
  WHERE len(p_asks) > 0 AND latitude IS NOT NULL GROUP BY square
), nearest AS (
  SELECT square, a.ask, t.kind, arg_min({'name': t.name, 'lat': t.latitude, 'lon': t.longitude}, miles_between(lat, lon, t.latitude, t.longitude)) AS spot, min(miles_between(lat, lon, t.latitude, t.longitude)) AS miles
  FROM (SELECT square, lat, lon, tile_x(lon) + dx AS x, tile_y(lat) + dy AS y FROM squares, around) s JOIN static_points t USING (x, y) JOIN asks a ON a.kind = t.kind
  WHERE (a.detail IS NULL OR contains(lower(t.detail), a.detail)) AND (a.name IS NULL OR contains(lower(t.name), a.name))
    AND (a.min_students IS NULL OR t.students >= a.min_students) AND (a.max_students IS NULL OR t.students BETWEEN 1 AND a.max_students) GROUP BY square, a.ask, t.kind HAVING miles <= 5
), nearby AS (SELECT square, list({'ask': ask, 'kind': kind, 'name': spot.name, 'lat': spot.lat, 'lon': spot.lon} ORDER BY kind, ask) AS spots FROM nearest GROUP BY square)
SELECT area.* EXCLUDE (square),  -- the distance is each home's own, not its square's: "within half a mile" is held to
       coalesce(list_transform(spots, lambda s: {'ask': s.ask, 'kind': s.kind, 'name': s.name, 'miles': round(miles_between(latitude, longitude, s.lat, s.lon), 2)}), []) AS nearby,
       squares.square IS NOT NULL AS map_known
FROM area LEFT JOIN squares USING (square) LEFT JOIN nearby USING (square);
-- The same over homes that were merged before and kept in a table (plugin/src/homes.ts keeps one for each search's areas, so
-- that people looking at the same city do not each merge it again). Keep the two alike.
CREATE OR REPLACE MACRO homes_near_from(p_table, p_asks, p_ids) AS TABLE
WITH area AS MATERIALIZED (
  SELECT *, map_square(latitude, longitude) AS square FROM query_table(p_table) WHERE p_ids IS NULL OR list_contains(p_ids, home_id)
), asks AS MATERIALIZED (SELECT a.kind, lower(a.detail) AS detail, lower(a.name) AS name, a.min_students, a.max_students, ask::INTEGER AS ask FROM (SELECT unnest(p_asks) AS a, generate_subscripts(p_asks, 1) AS ask)
), squares AS (  -- homes within about 100 metres of each other share the search for the nearest place
  SELECT square, avg(latitude) AS lat, avg(longitude) AS lon FROM area
  WHERE len(p_asks) > 0 AND latitude IS NOT NULL GROUP BY square
), nearest AS (
  SELECT square, a.ask, t.kind, arg_min({'name': t.name, 'lat': t.latitude, 'lon': t.longitude}, miles_between(lat, lon, t.latitude, t.longitude)) AS spot, min(miles_between(lat, lon, t.latitude, t.longitude)) AS miles
  FROM (SELECT square, lat, lon, tile_x(lon) + dx AS x, tile_y(lat) + dy AS y FROM squares, around) s JOIN static_points t USING (x, y) JOIN asks a ON a.kind = t.kind
  WHERE (a.detail IS NULL OR contains(lower(t.detail), a.detail)) AND (a.name IS NULL OR contains(lower(t.name), a.name))
    AND (a.min_students IS NULL OR t.students >= a.min_students) AND (a.max_students IS NULL OR t.students BETWEEN 1 AND a.max_students) GROUP BY square, a.ask, t.kind HAVING miles <= 5
), nearby AS (SELECT square, list({'ask': ask, 'kind': kind, 'name': spot.name, 'lat': spot.lat, 'lon': spot.lon} ORDER BY kind, ask) AS spots FROM nearest GROUP BY square)
SELECT area.* EXCLUDE (square),  -- the distance is each home's own, not its square's: "within half a mile" is held to
       coalesce(list_transform(spots, lambda s: {'ask': s.ask, 'kind': s.kind, 'name': s.name, 'miles': round(miles_between(latitude, longitude, s.lat, s.lon), 2)}), []) AS nearby,
       squares.square IS NOT NULL AS map_known
FROM area LEFT JOIN squares USING (square) LEFT JOIN nearby USING (square);
-- The same in two steps, for a list that is made again at every landing: the nearest places of each square of the map are
-- worked out once and kept (p_done holds the squares already known), and each new merge only adds the squares it brings.
CREATE OR REPLACE MACRO squares_nearest(p_table, p_asks, p_done) AS TABLE
WITH asks AS MATERIALIZED (SELECT a.kind, lower(a.detail) AS detail, lower(a.name) AS name, a.min_students, a.max_students, ask::INTEGER AS ask FROM (SELECT unnest(p_asks) AS a, generate_subscripts(p_asks, 1) AS ask)
), squares AS MATERIALIZED (
  SELECT map_square(latitude, longitude) AS square, avg(latitude) AS lat, avg(longitude) AS lon FROM query_table(p_table)
  WHERE latitude IS NOT NULL GROUP BY 1 HAVING square NOT IN (SELECT square FROM query_table(p_done))
), nearest AS (
  SELECT square, a.ask, t.kind, arg_min({'name': t.name, 'lat': t.latitude, 'lon': t.longitude}, miles_between(lat, lon, t.latitude, t.longitude)) AS spot, min(miles_between(lat, lon, t.latitude, t.longitude)) AS miles
  FROM (SELECT square, lat, lon, tile_x(lon) + dx AS x, tile_y(lat) + dy AS y FROM squares, around) s JOIN static_points t USING (x, y) JOIN asks a ON a.kind = t.kind
  WHERE (a.detail IS NULL OR contains(lower(t.detail), a.detail)) AND (a.name IS NULL OR contains(lower(t.name), a.name))
    AND (a.min_students IS NULL OR t.students >= a.min_students) AND (a.max_students IS NULL OR t.students BETWEEN 1 AND a.max_students) GROUP BY square, a.ask, t.kind HAVING miles <= 5
), nearby AS (SELECT square, list({'ask': ask, 'kind': kind, 'name': spot.name, 'lat': spot.lat, 'lon': spot.lon} ORDER BY kind, ask) AS spots FROM nearest GROUP BY square)
SELECT square, coalesce(spots, []) AS spots FROM squares LEFT JOIN nearby USING (square);
CREATE OR REPLACE MACRO homes_with_nearest(p_table, p_squares) AS TABLE
SELECT area.*, coalesce(list_transform(s.spots, lambda s: {'ask': s.ask, 'kind': s.kind, 'name': s.name, 'miles': round(miles_between(latitude, longitude, s.lat, s.lon), 2)}), []) AS nearby,
       s.square IS NOT NULL AS map_known
FROM query_table(p_table) area LEFT JOIN query_table(p_squares) s ON s.square = map_square(area.latitude, area.longitude);

CREATE OR REPLACE MACRO homes_near(p_city, p_state, p_zip, p_asks, p_ids) AS TABLE FROM homes_near_among([area(p_city, p_state, p_zip)], p_asks, p_ids, false);

-- Where to look for homes named by id: their ZIP code, or their city if the site gives no ZIP code.
CREATE OR REPLACE MACRO areas_of(p_ids) AS TABLE
SELECT DISTINCT city, state, zip_code FROM listings WHERE list_contains(p_ids, home_id)
UNION SELECT DISTINCT city, state, zip_code FROM records WHERE list_contains(p_ids, concat('record:', record_id));

-- Listings the Census Bureau has not been asked about: their site gives no location, and none was looked up or is being
-- looked up (a row in geocodes with no looked_up_at is an address somebody is asking about right now). A home record's
-- point does not count: it shows the home at once, and the Census Bureau is still asked.
CREATE OR REPLACE VIEW lost_addresses AS
SELECT DISTINCT geocode_key(address, city, state, zip_code) AS asked, regexp_replace(address, ',.*', '') AS street, city, state, zip_code
FROM listings WHERE address IS NOT NULL AND city IS NOT NULL AND latitude IS NULL AND fetched_at > now() - INTERVAL 2 DAYS
  -- a quotation mark never reaches the Census Bureau (the take route, db/routes/fetch.sql), so its answer is filed without it
  AND replace(geocode_key(address, city, state, zip_code), '"', '') NOT IN (SELECT replace(asked, '"', '') FROM geocodes WHERE asked IS NOT NULL AND placed_by IS DISTINCT FROM 'records');

-- Where each ZIP code's middle is and how far it reaches from there, as a circle of its size would. A small table made when
-- the database is set up, since every page that lands asks it and the map itself is a large file.
CREATE OR REPLACE TABLE zip_middles AS SELECT zip_code, any_value(latitude) AS latitude, any_value(longitude) AS longitude, sqrt(coalesce(any_value(land_sq_miles), 0) / pi()) AS reach FROM static_zips GROUP BY zip_code;

-- The ones a home record already places: the record at that address in its ZIP code, or with no ZIP code, in its city when
-- only one ZIP code of the city has such an address. Nobody needs to be asked about these.
-- The keys are worked out before the join: inside its condition, street_key makes DuckDB pair every address with every record.
CREATE OR REPLACE VIEW placed_by_records AS
WITH lost AS MATERIALIZED (SELECT asked, state, city_key(city) AS city_key, zip_code, street_key(street) AS street_key FROM lost_addresses WHERE asked NOT IN (SELECT asked FROM geocodes WHERE placed_by = 'records'))
SELECT p.*, 'records' AS placed_by FROM (SELECT asked, avg(latitude) AS latitude, avg(longitude) AS longitude, min(zip_code) AS zip_code, now() AS looked_up_at FROM (
  SELECT a.asked, r.latitude, r.longitude, r.zip_code FROM (SELECT asked, concat(street_key, '|', zip_code) AS address_key FROM lost) a JOIN records r USING (address_key)
  WHERE r.latitude IS NOT NULL
  UNION ALL
  SELECT a.asked, r.latitude, r.longitude, r.zip_code FROM (FROM lost WHERE zip_code IS NULL) a JOIN (SELECT *, split_part(address_key, '|', 1) AS street_key FROM records WHERE latitude IS NOT NULL) r USING (state, city_key, street_key))
-- A record's point is not always its home's: one for 3211 Tom Green St lay two miles off, on the river. A point that is not
-- about where its ZIP code is places nothing, and the address is asked of the Census Bureau like any other.
GROUP BY asked HAVING count(DISTINCT zip_code) = 1) p LEFT JOIN zip_middles z USING (zip_code)
-- about where its ZIP code is: within one and a half times as far from its middle as a circle of its size reaches, and a
-- quarter mile. A ZIP code the map does not know says nothing against the point.
WHERE z.zip_code IS NULL OR static_miles(p.latitude, p.longitude, z.latitude, z.longitude) <= 1.5 * z.reach + 0.25;

-- For each ZIP code of some areas ('' for homes without one), a text that changes whenever its homes would come out differently: a
-- listing or a record there landed, changed or was placed. plugin/src/homes.ts merges again only the ZIP codes whose text moved.
CREATE OR REPLACE MACRO merge_stamps(p_areas) AS TABLE
WITH l AS MATERIALIZED (SELECT home_id, fetched_at, price_usd, price_max_usd, latitude, zip_code FROM listings_among(p_areas)), asked AS MATERIALIZED (FROM areas_asked(p_areas)),
listed AS (SELECT coalesce(zip_code, '') AS part, concat_ws(' ', count(*), bit_xor(hash(home_id, fetched_at, price_usd, price_max_usd, latitude))) AS stamp FROM l GROUP BY part),
recorded AS (
  SELECT zip_code AS part, concat_ws(' ', count(*), max(fetched_at)) AS stamp FROM records WHERE (state, zip_code) IN (SELECT (state, zip_code) FROM asked WHERE zip_code IS NOT NULL)
     OR (state, city_key) IN (SELECT (state, city_key) FROM asked WHERE zip_code IS NULL) OR zip_code IN (SELECT zip_code FROM l) GROUP BY part)
SELECT part, concat_ws(' / ', coalesce(listed.stamp, '-'), coalesce(recorded.stamp, '-')) AS stamp FROM listed FULL JOIN recorded USING (part);
