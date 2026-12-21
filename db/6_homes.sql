-- What the plugin searches: every listing, with its gaps filled from the other sites and from the map.
-- Price and bedrooms are always the listing's own. A size or bath count borrowed from the building is a range.
CREATE OR REPLACE TABLE homes AS
SELECT l.* REPLACE (
         coalesce(l.latitude, p.latitude) AS latitude, coalesce(l.longitude, p.longitude) AS longitude,
         coalesce(l.building_name, p.building_name) AS building_name, coalesce(l.property_type, p.property_type) AS property_type,
         coalesce(l.photo_url, p.photo_url) AS photo_url, coalesce(l.year_built, p.year_built) AS year_built,
         coalesce(l.bathrooms, p.bathrooms) AS bathrooms, CASE WHEN l.bathrooms IS NULL THEN p.bathrooms_max ELSE l.bathrooms_max END AS bathrooms_max,
         coalesce(l.sqft, p.sqft) AS sqft, CASE WHEN l.sqft IS NULL THEN p.sqft_max ELSE l.sqft_max END AS sqft_max,
         p.features AS features),
       lp.place_id, s.listed_on, coalesce(n.nearby, []) AS nearby,
       EXISTS (FROM point_areas a WHERE p.longitude BETWEEN a.west AND a.east AND p.latitude BETWEEN a.south AND a.north) AS map_known
FROM listings l JOIN listing_places lp USING (home_id) JOIN places p USING (place_id) JOIN place_sites s USING (place_id)
LEFT JOIN place_nearby n USING (place_id);
