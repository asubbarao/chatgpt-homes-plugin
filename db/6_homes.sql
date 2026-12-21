-- What the plugin searches: every home we know of in the areas asked about, one row each.
-- A listing has its gaps filled from the other sites, the home's public record and the map. A home on
-- record that no site lists is here too, as 'not_listed', with no price.
-- Price is always a listing's own. A size or bath count borrowed from the building is a range.
CREATE OR REPLACE TABLE homes AS
WITH on_record AS (
  FROM records QUALIFY row_number() OVER (PARTITION BY address_key ORDER BY fetched_at DESC, record_id) = 1
), listed AS (
  SELECT l.* REPLACE (
           coalesce(l.latitude, p.latitude) AS latitude, coalesce(l.longitude, p.longitude) AS longitude,
           coalesce(l.building_name, p.building_name) AS building_name, coalesce(l.property_type, p.property_type) AS property_type,
           coalesce(l.photo_url, p.photo_url) AS photo_url, coalesce(l.year_built, p.year_built) AS year_built,
           coalesce(l.bathrooms, p.bathrooms) AS bathrooms, CASE WHEN l.bathrooms IS NULL THEN p.bathrooms_max ELSE l.bathrooms_max END AS bathrooms_max,
           coalesce(l.sqft, p.sqft) AS sqft, CASE WHEN l.sqft IS NULL THEN p.sqft_max ELSE l.sqft_max END AS sqft_max,
           p.features AS features),
         lp.place_id, lp.address_key, s.listed_on, coalesce(n.nearby, []) AS nearby,
         EXISTS (FROM point_areas a WHERE p.longitude BETWEEN a.west AND a.east AND p.latitude BETWEEN a.south AND a.north) AS map_known
  FROM listings l JOIN listing_places lp USING (home_id) JOIN places p USING (place_id) JOIN place_sites s USING (place_id)
  LEFT JOIN place_nearby n USING (place_id)
)
-- A record describes one home, so it fills a one-home listing fully and a whole-building listing only
-- with what is true of the building.
SELECT listed.* EXCLUDE (address_key) REPLACE (
         coalesce(listed.latitude, r.latitude) AS latitude, coalesce(listed.longitude, r.longitude) AS longitude,
         coalesce(listed.property_type, r.property_type) AS property_type, coalesce(listed.year_built, r.year_built) AS year_built,
         coalesce(listed.lot_sqft, r.lot_sqft) AS lot_sqft,
         CASE WHEN listing_level = 'unit' THEN coalesce(listed.bedrooms, r.bedrooms) ELSE listed.bedrooms END AS bedrooms,
         CASE WHEN listing_level = 'unit' THEN coalesce(listed.bathrooms, r.bathrooms) ELSE listed.bathrooms END AS bathrooms,
         CASE WHEN listing_level = 'unit' THEN coalesce(listed.sqft, r.sqft) ELSE listed.sqft END AS sqft,
         list_sort(list_distinct(list_concat(listed.features, coalesce(r.features, [])))) AS features),
       r.last_sold_usd, r.last_sold_date
FROM listed LEFT JOIN on_record r USING (address_key)
UNION ALL BY NAME
SELECT concat('record:', record_id) AS home_id, 'realestatedataset' AS source, fetched_at, 'not_listed' AS status, 'unit' AS listing_level,
       street AS address, unit, city, state, zip_code, latitude, longitude, property_type, bedrooms, bathrooms, sqft, lot_sqft, year_built,
       features, last_sold_usd, last_sold_date, address_key AS place_id, [] AS listed_on, [] AS nearby, false AS map_known
FROM on_record ANTI JOIN listed USING (address_key);
