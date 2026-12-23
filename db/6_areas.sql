-- Where to look, before any home is fetched. A question about places ("near a public high school", "three parks and a
-- grocery close by", "within 10 miles of this spot") is answered here from the static layer alone, and the answer is a
-- short list of ZIP codes. Only those are then asked of the listing sites, and exact distances are measured on the few
-- homes that come back. Goes online for nothing. Needs db/static/read.sql, db/sources/records.sql and db/4_map.sql.

-- p_asks: a list of {kind, detail, name, max_miles, min_count, min_students, max_students}. detail and name are words the place's own
-- must contain ('high', 'charter', 'montessori'), or NULL; the students are a school's own count, so 'a high school of about 1,000'
-- is 800 to 1,200. p_facts: a list of {fact, min, max} about the ZIP code itself (zip_facts names them); a ZIP code where a fact
-- asked for is not known is left out. p_district: words its school district's name must contain. A ZIP code answers an ask when at least min_count such places
-- lie in it,
-- or so near that a home in it can be within max_miles: its homes spread about as far from their middle as a circle of
-- its land does. The closest come first. Scope: around a spot if p_lat is given, else a city, else a state.
CREATE OR REPLACE MACRO zip_facts_of(people, living, crime, risk, climate, getting_around, school_rank) AS MAP {
  'people': people::DOUBLE, 'home_value_usd': living.home_value::DOUBLE, 'rent_usd': living.rent::DOUBLE, 'property_tax_usd': living.property_tax::DOUBLE,
  'commute_minutes': living.commute_minutes::DOUBLE, 'homes_built_year': living.year_built::DOUBLE, 'walkability': getting_around.walkability::DOUBLE,
  'violent_crime_per_1000': crime.violent::DOUBLE, 'property_crime_per_1000': crime.property::DOUBLE, 'share_in_flood_zone': risk.in_flood_zone::DOUBLE,
  'flood_risk': risk.flood::DOUBLE, 'wildfire_risk': risk.wildfire::DOUBLE, 'hurricane_risk': risk.hurricane::DOUBLE, 'tornado_risk': risk.tornado::DOUBLE,
  'earthquake_risk': risk.earthquake::DOUBLE, 'winter_low_f': climate.winter_low::DOUBLE, 'summer_high_f': climate.summer_high::DOUBLE,
  'snow_inches': climate.snow_inches::DOUBLE, 'rain_inches': climate.rain_inches::DOUBLE, 'school_rank': school_rank::DOUBLE};

-- 'Travis County', 'travis' and 'Travis county' are one county.
CREATE OR REPLACE MACRO county_key(name) AS regexp_replace(lower(trim(name)), '\s+(county|parish|borough|census area|municipality)$', '');
CREATE OR REPLACE MACRO areas_for(p_state, p_city, p_lat, p_lon, p_within, p_asks, p_facts, p_district, p_county) AS TABLE
WITH scope AS MATERIALIZED (
  SELECT zip_code, state, post_city, place, county, latitude, longitude, homes, sqrt(coalesce(land_sq_miles, 0) / pi()) AS reach, school_district,
         zip_facts_of(people, living, crime, risk, climate, getting_around, school_rank) AS facts,
         CASE WHEN p_lat IS NOT NULL THEN round(static_miles(p_lat, p_lon, latitude, longitude), 1) END AS miles_from_spot
  FROM static_zips
  -- around a spot: every ZIP code whose homes can lie within the distance, so its middle may be farther off by as much as it reaches
  WHERE CASE WHEN p_lat IS NOT NULL THEN static_miles(p_lat, p_lon, latitude, longitude) <= p_within + sqrt(coalesce(land_sq_miles, 0) / pi())
             WHEN p_city IS NOT NULL THEN zip_code IN (SELECT zip_code FROM zips_of(p_city, p_state))
             ELSE state = upper(p_state) END
    AND homes.total IS DISTINCT FROM 0  -- a campus or an office block: nobody can look for a home there
), holding AS MATERIALIZED (  -- what is asked of the ZIP code itself, before any place is looked at
  FROM scope WHERE coalesce(contains(lower(school_district), lower(p_district)), p_district IS NULL)
    AND coalesce(county_key(county) = county_key(p_county), p_county IS NULL)
    AND len([f FOR f IN p_facts IF NOT (coalesce(facts[f.fact] >= f.min, f.min IS NULL) AND coalesce(facts[f.fact] <= f.max, f.max IS NULL))]) = 0
), asks AS MATERIALIZED (
  SELECT a.kind, ask_words(a.kind, a.detail) AS detail, lower(a.name) AS name, coalesce(a.max_miles, 1) AS max_miles,
    coalesce(a.min_count, 1) AS min_count, a.min_students, a.max_students, n
  FROM (SELECT unnest(p_asks) AS a, generate_subscripts(p_asks, 1) AS n)
), tiles AS MATERIALIZED (  -- by tile, never by state, as the nearest may be across the line
  SELECT zip_code AS near_zip, latitude AS lat, longitude AS lon, reach, tile_x(longitude) + dx AS x, tile_y(latitude) + dy AS y
  FROM holding CROSS JOIN (SELECT unnest(range(-2, 3))::INTEGER AS dx) CROSS JOIN (SELECT unnest(range(-2, 3))::INTEGER AS dy) WHERE len(p_asks) > 0
), points_near AS MATERIALIZED (  -- the scan skips the rest of the country
  SELECT kind, name, detail, latitude, longitude, outline, x, y, students FROM static_points JOIN (SELECT DISTINCT x, y FROM tiles) USING (x, y)
    WHERE kind IN (SELECT kind FROM asks)
), points_inside AS MATERIALIZED (  -- a large ZIP code reaches beyond its tiles
  SELECT kind, name, detail, latitude, longitude, outline, zip_code, students FROM static_points
    JOIN (SELECT DISTINCT near_zip AS zip_code FROM tiles) USING (zip_code) WHERE kind IN (SELECT kind FROM asks)
), hits AS (  -- the places an ask means, in the ZIP code itself or close to it
  SELECT zip_code, a.n, p.name, p.detail, outline, students, p.latitude, p.longitude, static_miles(h.latitude, h.longitude, p.latitude, p.longitude) AS miles
  FROM points_inside p JOIN holding h USING (zip_code) JOIN asks a ON answers_ask(p, a)
  UNION
  SELECT near_zip, a.n, p.name, p.detail, outline, students, latitude, longitude, static_miles(lat, lon, latitude, longitude) AS miles
  -- two tiles hold ten miles
  FROM points_near p JOIN tiles USING (x, y) JOIN asks a ON answers_ask(p, a)
    WHERE static_miles(lat, lon, latitude, longitude) <= least(a.max_miles + reach, 10)
), answered AS (  -- a park is many points, its middle and its edge, and is counted once: the middles, and the parks that only reach in
  SELECT zip_code, n, greatest(1, count(*) FILTER (NOT outline) + len(list_filter(list_distinct(coalesce(list(name) FILTER (outline), [])),
           lambda edge: NOT list_contains(coalesce(list(name) FILTER (NOT outline AND name IS NOT NULL), []), edge))))::INTEGER AS places,
         -- the nearest with a name; of two at one distance, the same one every time
         arg_min({'name': name, 'detail': detail, 'students': students}, {'miles': miles, 'lat': latitude, 'lon': longitude, 'name': name, 'detail': detail})
         FILTER (name IS NOT NULL) AS nearest,
         round(min(miles), 1) AS miles
  FROM hits GROUP BY zip_code, n
), whole AS (
  SELECT zip_code, list({'ask': n, 'places': places, 'nearest': nearest.name, 'detail': nearest.detail, 'students': nearest.students::INTEGER, 'miles': miles}
    ORDER BY n) AS why, avg(miles) AS closeness
  FROM answered w JOIN asks USING (n) WHERE places >= min_count GROUP BY zip_code HAVING count(*) = len(p_asks)
)
SELECT s.zip_code, s.state, coalesce(s.post_city, s.place) AS city, s.county, s.miles_from_spot,
       s.homes.total::INTEGER AS homes, s.homes.for_rent::INTEGER AS for_rent, s.homes.for_sale::INTEGER AS for_sale,
       s.school_district, list_transform(p_facts, lambda f: {'fact': f.fact, 'value': s.facts[f.fact]}) AS facts,
       coalesce(w.why, []) AS why, count(*) OVER ()::INTEGER AS fitting, (SELECT count(*) FROM scope)::INTEGER AS looked_at
FROM holding s LEFT JOIN whole w USING (zip_code)
WHERE CASE WHEN len(p_asks) > 0 THEN w.zip_code IS NOT NULL ELSE true END
ORDER BY w.closeness NULLS LAST, s.miles_from_spot NULLS LAST, s.homes.total DESC NULLS LAST, s.zip_code;

-- The city and state each of some ZIP codes is in, as listing sites name them.
CREATE OR REPLACE MACRO zip_places(p_zips) AS TABLE
SELECT zip_code, coalesce(post_city, place) AS city, state FROM static_zips WHERE list_contains(p_zips, zip_code);
