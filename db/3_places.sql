-- Layer 3, merge: listings that are the same place on different sites become one place, which carries the
-- facts of all of them. Rebuilt from listings after every read. Plain SQL, goes online for nothing.

CREATE OR REPLACE MACRO miles_between(lat1, lon1, lat2, lon2) AS
  3958.8 * 2 * asin(sqrt(pow(sin(radians(lat2 - lat1) / 2), 2) + cos(radians(lat1)) * cos(radians(lat2)) * pow(sin(radians(lon2 - lon1) / 2), 2)));

-- '15101 Royal Creek Drive' and '15101 Royal Creek Dr.' are both '15101royalcreekdr'.
CREATE OR REPLACE MACRO street_key(street) AS regexp_replace(list_reduce([
    {'word': 'street', 'short': 'st'}, {'word': 'drive', 'short': 'dr'}, {'word': 'road', 'short': 'rd'}, {'word': 'avenue', 'short': 'ave'},
    {'word': 'boulevard', 'short': 'blvd'}, {'word': 'lane', 'short': 'ln'}, {'word': 'parkway', 'short': 'pkwy'}, {'word': 'court', 'short': 'ct'},
    {'word': 'place', 'short': 'pl'}, {'word': 'circle', 'short': 'cir'}, {'word': 'highway', 'short': 'hwy'}, {'word': 'trail', 'short': 'trl'},
    {'word': 'north', 'short': 'n'}, {'word': 'south', 'short': 's'}, {'word': 'east', 'short': 'e'}, {'word': 'west', 'short': 'w'},
    {'word': 'apt|unit|suite|ste', 'short': ''}],
  lambda done, next: {'word': regexp_replace(done.word, concat('\b(', next.word, ')\b'), next.short, 'g'), 'short': ''},
  {'word': lower(street), 'short': ''}).word, '[^a-z0-9]', '', 'g');

-- Filled by db/4_map.sql for places whose sites give no location. A row with no location is an address nobody could place.
CREATE TABLE IF NOT EXISTS geocodes (address_key VARCHAR PRIMARY KEY, latitude DOUBLE, longitude DOUBLE, looked_up_at TIMESTAMPTZ);

-- A listing its site no longer shows: the same city was read again and this row was not in it.
DELETE FROM listings USING (SELECT source, city, state, status, max(fetched_at) AS newest FROM listings GROUP BY ALL) city
WHERE listings.source = city.source AND listings.city = city.city AND listings.state = city.state AND listings.status = city.status
  AND listings.fetched_at < city.newest - INTERVAL 1 HOUR;

CREATE OR REPLACE TABLE listing_places AS
WITH RECURSIVE keyed AS (
  SELECT home_id, building_name, latitude, longitude, zip_code,
         CASE WHEN address IS NULL OR zip_code IS NULL THEN home_id ELSE concat(street_key(address), '|', zip_code) END AS address_key
  FROM listings
), spots AS (
  SELECT address_key, any_value(zip_code) AS zip_code, avg(latitude) AS latitude, avg(longitude) AS longitude,
         regexp_replace(address_key, '[^0-9]+', ' ', 'g') AS numbers,
         regexp_replace(regexp_replace(lower(any_value(building_name)), '\b(the|apartments?|apartment homes|at)\b', '', 'g'), '[^a-z0-9]', '', 'g') AS name_key
  FROM keyed GROUP BY address_key
), same AS (
  -- Same ZIP code, and either the same building name, or the same numbers in the address at the same spot
  -- with a street spelled nearly the same. Different unit numbers are different homes.
  SELECT a.address_key AS one, b.address_key AS other
  FROM spots a JOIN spots b ON a.zip_code = b.zip_code AND a.address_key <> b.address_key
  WHERE (length(a.name_key) >= 5 AND a.name_key = b.name_key)
     OR (a.numbers = b.numbers AND miles_between(a.latitude, a.longitude, b.latitude, b.longitude) < 0.05
         AND jaro_winkler_similarity(a.address_key, b.address_key) > 0.85)
), reached AS (
  SELECT address_key, address_key AS place_key FROM spots
  UNION
  SELECT same.other, reached.place_key FROM reached JOIN same ON same.one = reached.address_key
), roots AS (SELECT address_key, min(place_key) AS place_id FROM reached GROUP BY address_key)
SELECT home_id, address_key, place_id FROM keyed JOIN roots USING (address_key);

-- One row per place, with the union of what every site says about it.
CREATE OR REPLACE TABLE places AS
SELECT place_id, any_value(city) AS city, any_value(state) AS state,
       coalesce(avg(l.latitude), any_value(g.latitude)) AS latitude, coalesce(avg(l.longitude), any_value(g.longitude)) AS longitude,
       any_value(building_name) AS building_name, any_value(property_type) AS property_type, any_value(photo_url) AS photo_url,
       any_value(year_built) AS year_built, any_value(lot_sqft) AS lot_sqft,
       min(bathrooms) AS bathrooms, max(coalesce(bathrooms_max, bathrooms)) AS bathrooms_max,
       min(sqft) AS sqft, max(coalesce(sqft_max, sqft)) AS sqft_max,
       coalesce(list_sort(list_distinct(flatten(list(features) FILTER (features IS NOT NULL)))), []) AS features
FROM listings l JOIN listing_places USING (home_id) LEFT JOIN geocodes g USING (address_key)
GROUP BY place_id;

CREATE OR REPLACE TABLE place_sites AS
SELECT place_id, list({'source': source, 'url': source_url, 'price_usd': price_usd, 'price_max_usd': price_max_usd, 'as_of': as_of} ORDER BY source) AS listed_on
FROM (SELECT place_id, source, arg_min(source_url, price_usd) AS source_url, min(price_usd) AS price_usd,
             max(coalesce(price_max_usd, price_usd)) AS price_max_usd, strftime(max(fetched_at), '%Y-%m-%d') AS as_of
      FROM listings JOIN listing_places USING (home_id) GROUP BY place_id, source)
GROUP BY place_id;
