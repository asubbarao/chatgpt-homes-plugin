-- What a search can require of a home, and how it is checked. plugin/src/homes.ts turns the person's wishes into a list of criteria;
-- the routes in db/routes/homes.sql ask home_meets for each. Needs db/3_homes.sql.

-- A database file started again has this trigger (below) already, and DuckDB replaces no macro and no table that a trigger uses.
DROP TRIGGER IF EXISTS record_features_land ON records;

-- The features a line of a listing names, by the names the search tool uses for them. Sites use hundreds of phrasings for the
-- same thing. A line can name a feature and not mean the home has it: 'No pets', 'Garage: None', 'Dogs allowed: no', 'Pool table',
-- 'Garage not included', 'Washer/dryer hookups', 'Unfurnished'. The names are the ones listed in plugin/src/homes.ts.
-- A line that refuses animals says not_<name> (home_meets): 'No pets allowed', 'Pets: No', 'Dogs not allowed, cats allowed', 'No dogs or cats'.
-- The refusal has to end its part of the line: 'No pet fee', 'No dogs over 50 lbs' and 'Pets not allowed in pool area' refuse nobody. Who refuses
-- pets refuses dogs and cats; who refuses one of them says nothing of the other. Whole wordings and no pattern: a pattern takes more than it should.
CREATE OR REPLACE MACRO refusals_of(animals) AS flatten([[replace(wording, 'X', animal) FOR wording IN ['no X', 'no X allowed', 'no X permitted',
  'X not allowed', 'X are not allowed', 'X not permitted', 'X are not permitted', 'X allowed: no', 'X: no', 'no X or cats', 'no X or cats allowed',
  'no dogs or X', 'no dogs or X allowed', 'no X or dogs', 'no X or dogs allowed', 'no cats or X', 'no cats or X allowed']] FOR animal IN animals]);
-- does a part of the line end with one of the wordings, as a whole word
CREATE OR REPLACE MACRO refused_in(parts, animals) AS
  len([part FOR part IN parts IF len([wording FOR wording IN refusals_of(animals) IF ends_with(concat(' ', part), concat(' ', wording))]) > 0]) > 0;
CREATE OR REPLACE MACRO pets_refused(line) AS list_transform([[trim(part) FOR part IN string_split(lower(line), ',')]], lambda parts: list_filter([
    CASE WHEN refused_in(parts, ['pet', 'pets']) THEN 'not_pets_allowed' END,
    CASE WHEN refused_in(parts, ['pet', 'pets', 'dog', 'dogs']) THEN 'not_dogs_allowed' END,
    CASE WHEN refused_in(parts, ['pet', 'pets', 'cat', 'cats']) THEN 'not_cats_allowed' END], lambda name: name IS NOT NULL))[1];
CREATE OR REPLACE MACRO features_named(line) AS CASE WHEN regexp_matches(line,
  '^\s*(no|not)\b|:\s*(no|none|n/?a|false)\b|\bno (pets?|dogs?|cats?|garage|parking|pool|laundry)\b|\bnot (included|allowed|available|permitted)\b|\bpool '
  'table|hook-?ups?\b|\bunfurnished', 'i') THEN pets_refused(line) ELSE list_filter([
  CASE WHEN regexp_matches(line, '(pet|dog|cat)s?[- ]?friendly|(pets?|dogs?|cats?) (allowed|welcome|ok)|(dog|bark|pet) parks?', 'i') THEN 'pets_allowed' END,
  -- a washer in the building is not one in the home
  CASE WHEN regexp_matches(line,
    'in[- ]?unit (laundry|washer)|(washer\s*(and|&|/)\s*dryer|\bw/d|laundry) in[- ]?(unit|home)|washer (and|&) dryer in|in[- ]home washer', 'i')
    AND NOT regexp_matches(line, '(laundry|washer|dryer)[^,;]* in (the )?building', 'i') THEN 'in_unit_laundry' END,
  CASE WHEN regexp_matches(line,
    '(laundry|washer|dryer)[^,;]* (in|on)[- ]?(the )?(building|site|premises)|on[- ]?site laundry|laundry (room|facilit)|shared laundry|coin[- ]?op',
    'i') THEN 'laundry_in_building' END,
  CASE WHEN regexp_matches(line, 'short[- ]term|month[- ]to[- ]month|\b[1-6][- ]month lease|flexible lease', 'i') THEN 'short_lease' END,
  CASE WHEN regexp_matches(line, 'garage', 'i') THEN 'garage' END,
  CASE WHEN regexp_matches(line, 'parking|garage|carport', 'i') THEN 'parking' END,
  CASE WHEN regexp_matches(line, '\bpool\b', 'i') THEN 'pool' END,
  CASE WHEN regexp_matches(line, 'gym|fitness', 'i') THEN 'gym' END,
  CASE WHEN regexp_matches(line, 'air condition|central air|\ba/?c\b', 'i') THEN 'air_conditioning' END,
  CASE WHEN regexp_matches(line, 'dishwasher', 'i') THEN 'dishwasher' END,
  CASE WHEN regexp_matches(line, 'balcon|patio', 'i') THEN 'balcony_or_patio' END,
  CASE WHEN regexp_matches(line, 'hardwood', 'i') THEN 'hardwood_floors' END,
  CASE WHEN regexp_matches(line, 'walk[- ]?in closet', 'i') THEN 'walk_in_closet' END,
  CASE WHEN regexp_matches(line, 'fireplace', 'i') THEN 'fireplace' END,
  CASE WHEN regexp_matches(line, 'elevator', 'i') THEN 'elevator' END,
  CASE WHEN regexp_matches(line, '\bfurnished', 'i') THEN 'furnished' END,
  CASE WHEN regexp_matches(line, '\bev\b|electric (vehicle|car)', 'i') THEN 'ev_charging' END,
  CASE WHEN regexp_matches(line, '\byard|backyard', 'i') THEN 'yard' END,
  CASE WHEN regexp_matches(line, 'basement', 'i') THEN 'basement' END,
  -- as the readers of homes for sale word them (db/sources): 'Price Reduced: from $320,000', 'Condition: New construction', 'Sale: Foreclosure'
  CASE WHEN regexp_matches(line, '^price reduced:', 'i') THEN 'price_reduced' END,
  CASE WHEN regexp_matches(line, 'new construction', 'i') THEN 'new_construction' END,
  CASE WHEN regexp_matches(line, '^(sale|auction): .*(foreclos|short sale)|^auction:', 'i') THEN 'distressed_sale' END,
  CASE WHEN regexp_matches(line, '\bfenc(e|ed|ing)\b', 'i') THEN 'fenced_yard' END,
  -- a line can also say that a home is not so: not_<name> (home_meets)
  CASE line WHEN 'Listed: in the last seven days' THEN 'new_this_week' WHEN 'Listed: over a week ago' THEN 'not_new_this_week'
    WHEN 'In-law suite' THEN 'in_law_suite' WHEN 'Primary bedroom on the main floor' THEN 'primary_on_main_floor' WHEN 'Fixer-upper' THEN 'fixer_upper' END,
  -- "pet friendly" does not say which animal: only a line that names it does
  CASE WHEN regexp_matches(line, 'dogs?[- ]?friendly|dogs? (allowed|welcome|ok)|(dog|bark) parks?|dog (run|wash|spa|fee|rent|deposit)', 'i') THEN 'dogs_allowed'
    END,
  CASE WHEN regexp_matches(line, 'cats?[- ]?friendly|cats? (allowed|welcome|ok)|cat (fee|rent|deposit)', 'i') THEN 'cats_allowed' END,
  CASE WHEN regexp_matches(line, '(water|lake|ocean|beach|river|bay)[- ]?front', 'i') THEN 'waterfront' END], lambda name: name IS NOT NULL) END;

-- The homes on the market in some areas as a search keeps them: with `has`, the features above. A line many homes share is read once: names is
-- not filtered on, because DuckDB would move that filter, and the reading with it, below the DISTINCT.
CREATE OR REPLACE MACRO homes_named(p_homes) AS TABLE
WITH own_lines AS (SELECT home_id, unnest(features) AS line FROM query_table(p_homes)),
lines AS (SELECT line, features_named(line) AS names FROM (SELECT DISTINCT line FROM own_lines)),
named AS (SELECT home_id, list_distinct(flatten(list(names))) AS has FROM own_lines JOIN lines USING (line) GROUP BY home_id)
SELECT homes.*, coalesce(named.has, []) AS has FROM query_table(p_homes) homes LEFT JOIN named USING (home_id);
-- All the steps of a merge in one statement, for tests and checks: the merge route takes them one by one.
CREATE OR REPLACE MACRO homes_merged(p_areas, p_zips := NULL::VARCHAR[]) AS TABLE
WITH area_listings AS (FROM listings_among(p_areas) WHERE in_part(p_zips, zip_code)), area_places AS (FROM same_places('area_listings')),
area_homes AS (FROM listed_among('area_listings', 'area_places')) FROM homes_named('area_homes');

-- What the home records' lists of features name: 683,380 homes have 64 lists between them, so each is read once, when it lands, and never by a search.
-- A trigger keeps it in step with the records. Two
-- landings at once can both bring a list, so it is read with DISTINCT.
CREATE OR REPLACE TABLE record_features AS SELECT features, list_distinct(flatten([features_named(line) FOR line IN features])) AS has
FROM (SELECT DISTINCT features FROM records);
CREATE OR REPLACE TRIGGER record_features_land AFTER INSERT ON records REFERENCING NEW TABLE AS landed FOR EACH STATEMENT
INSERT INTO record_features SELECT features, list_distinct(flatten([features_named(line) FOR line IN features])) AS has
FROM (SELECT DISTINCT features FROM landed) ANTI JOIN record_features USING (features);

-- The homes on record there that no site lists, as 'not_listed' and with no price: each its own place, read from the records where they lie and
-- never copied. p_table is a merge of the same areas (homes_merged): it says which are listed. No areas, no homes.
-- A ZIP code has up to 45,000 of them. Copied into every merge, as they were, five searches at once filled the memory of the live server.
CREATE OR REPLACE MACRO unlisted_among(p_table, p_areas) AS TABLE
SELECT concat('record:', record_id) AS home_id, 'realestatedataset' AS source, fetched_at, 'not_listed' AS status, 'unit' AS listing_level,
       street AS address, unit, city, state, zip_code, latitude, longitude, property_type, bedrooms, nullif(bathrooms, 0) AS bathrooms, sqft, lot_sqft,
       year_built, features, last_sold_usd, last_sold_date, address_key AS place_id, [] AS listed_on, coalesce(has, []) AS has
FROM records_among(p_areas) LEFT JOIN (SELECT DISTINCT features, has FROM record_features) USING (features)
  ANTI JOIN (SELECT unnest([address_key, record_key, place_id]) AS address_key FROM query_table(p_table)) USING (address_key);
-- Every home of a search: those of a merge and the ones on record in p_areas that no site lists.
CREATE OR REPLACE MACRO homes_of(p_table, p_areas) AS TABLE FROM query_table(p_table) UNION ALL BY NAME FROM unlisted_among(p_table, p_areas);
-- The nearest place for each of p_asks around the homes of a table, within five miles, measured against the static layer. An ask is
-- a kind and, or NULL, words the place's detail and name must contain and a school's fewest and most students, as in db/6_areas.sql;
-- `ask` in the answer is its number. One row for each square of about 100 metres that p_done does not hold yet: the squares are worked
-- out once and kept, and a landing only adds those it brings. p_homes: a table, or a step of the statement that asks.
CREATE OR REPLACE MACRO squares_nearest(p_homes, p_asks, p_done) AS TABLE
WITH asks AS (SELECT a.kind, ask_words(a.kind, a.detail) AS detail, lower(a.name) AS name, a.min_students, a.max_students, ask::INTEGER AS ask
  FROM unnest(p_asks) WITH ORDINALITY AS asked(a, ask)
), squares AS (
  SELECT square, lat, lon, tile_x(lon) AS x, tile_y(lat) AS y, floor(lon / 0.0125)::INTEGER AS cell_x, floor(lat / 0.0125)::INTEGER AS cell_y
  FROM (SELECT map_square(latitude, longitude) AS square, avg(latitude) AS lat, avg(longitude) AS lon FROM query_table(p_homes)
        WHERE latitude IS NOT NULL GROUP BY 1) ANTI JOIN query_table(p_done) USING (square)
-- squares within a mile or two of each other look at the same places. By tile and never by state: the nearest school may be across the state line
), cells AS (
  SELECT x, y, cell_x, cell_y, avg(lat) AS cell_lat, avg(lon) AS cell_lon FROM squares GROUP BY ALL
), spread AS (  -- how far a cell's squares lie from its middle
  SELECT x, y, cell_x, cell_y, cell_lat, cell_lon, max(miles_between(cell_lat, cell_lon, lat, lon)) AS spread
  FROM squares JOIN cells USING (x, y, cell_x, cell_y) GROUP BY ALL
), tiles AS (
  SELECT state, x, y FROM tile_states SEMI JOIN (SELECT cells.x + dx AS x, cells.y + dy AS y FROM cells CROSS JOIN around) USING (x, y)
-- by tile first and alone: the scan then skips the rest of the country, which it does not when the asks are joined in the same step
), points AS (
  SELECT kind, name, detail, students, latitude, longitude, x, y FROM static_points JOIN tiles USING (state, x, y)
  -- the kinds as values, so that the scan itself skips the others. As a join, whether it did hung on how many homes DuckDB guessed: for one home it
  -- guessed none, and read four times the places (1.7 million rows moved in place of 0.4)
  WHERE list_contains(list_transform(p_asks, lambda asked: asked.kind), kind)
), places AS (  -- the places that answer an ask
  SELECT a.ask, t.kind, t.name, t.latitude, t.longitude, t.x, t.y FROM points t JOIN asks a ON answers_ask(t, a)
), seen AS (  -- within five miles of one of its squares, at best
  FROM (SELECT c.x, c.y, cell_x, cell_y, spread, p.* EXCLUDE (x, y), miles_between(cell_lat, cell_lon, latitude, longitude) AS miles
    FROM (SELECT spread.*, x + dx AS near_x, y + dy AS near_y FROM spread CROSS JOIN around) c JOIN places p ON p.x = near_x AND p.y = near_y)
  WHERE miles <= 5.001 + spread
), reach AS (  -- a place farther from a cell's middle than the nearest one by twice the spread is nearest to none of its squares
  SELECT x, y, cell_x, cell_y, ask, min(miles) + 2 * max(spread) + 0.001 AS reach FROM seen GROUP BY x, y, cell_x, cell_y, ask
), worth_measuring AS (SELECT seen.* EXCLUDE (miles, spread) FROM seen JOIN reach USING (x, y, cell_x, cell_y, ask) WHERE miles <= reach
), nearest AS (  -- of two at one distance, the same one every time
  SELECT square, ask, kind,
    arg_min({'name': name, 'lat': latitude, 'lon': longitude}, {'miles': miles, 'lat': latitude, 'lon': longitude, 'name': name}) AS spot
  FROM (SELECT square, p.*, miles_between(lat, lon, latitude, longitude) AS miles FROM squares JOIN worth_measuring p USING (x, y, cell_x, cell_y))
    WHERE miles <= 5 GROUP BY square, ask, kind
), nearby AS (SELECT square, list({'ask': ask, 'kind': kind, 'name': spot.name, 'lat': spot.lat, 'lon': spot.lon} ORDER BY kind, ask) AS spots FROM nearest
  GROUP BY square)
SELECT square, coalesce(spots, []) AS spots FROM squares LEFT JOIN nearby USING (square);
-- The same around the homes of a merge and those on record in p_areas that no site lists.
CREATE OR REPLACE MACRO squares_nearest_all(p_table, p_areas, p_asks, p_done) AS TABLE
WITH every AS (SELECT latitude, longitude FROM homes_of(p_table, p_areas)) FROM squares_nearest('every', p_asks, p_done);
-- Homes with the nearest places of their squares. The distance is each home's own, not its square's: "within half a mile" is held to.
-- map_known false: the home has no location, so nothing is claimed about what is near it.
CREATE OR REPLACE MACRO miles_to_spots(spots, lat, lon) AS
  coalesce([{'ask': s.ask, 'kind': s.kind, 'name': s.name, 'miles': round(miles_between(lat, lon, s.lat, s.lon), 2)} FOR s IN spots], []);
CREATE OR REPLACE MACRO homes_with_nearest(p_table, p_squares) AS TABLE
SELECT area.*, miles_to_spots(s.spots, latitude, longitude) AS nearby, s.square IS NOT NULL AS map_known
FROM query_table(p_table) area LEFT JOIN query_table(p_squares) s ON s.square = map_square(area.latitude, area.longitude);

-- The unlisted homes with what they are judged and ordered by: how far each is from a spot, its street (first in its key, which is its
-- place: records come one file a ZIP code, so an address has one),
-- how much of it is known (its size, a spot on the map), and the columns that home_meets asks of a listing.
CREATE OR REPLACE MACRO unlisted_judged(p_table, p_areas, p_squares, p_lat, p_lon) AS TABLE
SELECT h.*, miles_to_spots(s.spots, latitude, longitude) AS nearby, s.square IS NOT NULL AS map_known,
  miles_between(latitude, longitude, p_lat, p_lon) AS miles, CASE WHEN address IS NOT NULL THEN split_part(place_id, '|', 1) END AS own_street,
  (bedrooms IS NOT NULL)::INTEGER + (latitude IS NOT NULL)::INTEGER AS known_of_it,
  NULL::DOUBLE AS bedrooms_max, NULL::DOUBLE AS bathrooms_max, NULL::INTEGER AS sqft_max, NULL::INTEGER AS price_usd, NULL::INTEGER AS price_max_usd,
  NULL::VARCHAR AS price_kind, NULL::VARCHAR AS price_note, NULL::STRUCT(bedrooms DOUBLE, price_usd INTEGER)[] AS unit_prices, NULL::DOUBLE[] AS fair,
  NULL::STRUCT(hoa_usd_month INTEGER, garage_spaces INTEGER, stories INTEGER) AS sale,
  NULL::VARCHAR AS source_url, NULL::VARCHAR AS photo_url, NULL::VARCHAR AS building_name, NULL::BOOLEAN AS price_includes_fees
FROM unlisted_among(p_table, p_areas) h LEFT JOIN query_table(p_squares) s ON s.square = map_square(latitude, longitude);

-- The criteria of a search, a row for each. A street comes as its key (homes_street in db/routes/homes.sql), to compare addresses with: with
-- street_key written out here and for each home, planning a search took 40 ms in place of 24, though hardly one names a street. They are rows so that
-- homes are joined to them: a lambda over a list of them copies a home once for each, which took 14 seconds for a big city.
CREATE OR REPLACE MACRO criteria_read(p_criteria) AS TABLE
SELECT n::INTEGER AS n, c.must_have AS must_have, {'what': c.what, 'least': c.least, 'most': c.most, 'low': c.low, 'high': c.high, 'words': c.words,
  'denied': [concat('not_', word) FOR word IN c.words],
  'ask': c.ask, 'latitude': c.latitude, 'longitude': c.longitude,
  'street': c.text} AS c
FROM unnest(p_criteria) WITH ORDINALITY AS asked(c, n);

-- Does home h meet criterion c? NULL is "not known": a missing fact makes a comparison NULL. Some sites list a whole building as a
-- range. It has a home this large if its largest one is, but if only its cheapest home is in budget we cannot tell whether
-- that is the one they want, so that is "not known" too. h is a row of a merge with `miles` (to the place asked for), `own_street` and, from
-- the map, `nearby` and `map_known`.
CREATE OR REPLACE MACRO at_least(h_level, h_from, h_to, least) AS
  CASE WHEN h_from >= least THEN true WHEN coalesce(h_to, h_from) < least THEN false WHEN h_level = 'building' AND h_from IS NOT NULL THEN true END;
-- the other direction: a building has a home this small if its smallest one is
CREATE OR REPLACE MACRO at_most(h_level, h_from, h_to, most) AS
  CASE WHEN coalesce(h_to, h_from) <= most THEN true WHEN h_from > most THEN false WHEN h_level = 'building' AND h_from IS NOT NULL THEN true END;
CREATE OR REPLACE MACRO home_meets(h, c) AS CASE c.what
  -- Over the budget is over it; under it, a rent that may be for one bedroom tells us nothing about the home: not known. And a
  -- building whose homes of the size asked for (low to high bedrooms) are all over it does not fit, whatever its smaller ones cost.
  -- Nor does a rent under half the fair rent for the size asked for say what such a home costs: a building's "from" rent is its smallest home's.
  WHEN 'max_price' THEN CASE WHEN h.price_usd > c.most THEN false WHEN h.price_note IS NOT NULL THEN NULL
    WHEN h.price_kind = 'rent_monthly' AND h.price_usd < fair_rent(h.fair, c.low) * 0.5 THEN NULL WHEN coalesce(h.price_max_usd, h.price_usd) <= c.most
      THEN true
    WHEN len(list_filter(h.unit_prices, lambda u: u.bedrooms BETWEEN c.low AND c.high)) > 0
     AND len(list_filter(h.unit_prices, lambda u: u.bedrooms BETWEEN c.low AND c.high AND u.price_usd <= c.most)) = 0 THEN false END
  WHEN 'min_price' THEN CASE WHEN h.price_usd >= c.least THEN true WHEN coalesce(h.price_max_usd, h.price_usd) < c.least THEN false END
  WHEN 'min_bedrooms' THEN at_least(h.listing_level, h.bedrooms, h.bedrooms_max, c.least)
  WHEN 'max_bedrooms' THEN at_most(h.listing_level, h.bedrooms, h.bedrooms_max, c.most)
  WHEN 'min_bathrooms' THEN at_least(h.listing_level, h.bathrooms, h.bathrooms_max, c.least)
  WHEN 'max_bathrooms' THEN at_most(h.listing_level, h.bathrooms, h.bathrooms_max, c.most)
  WHEN 'min_sqft' THEN at_least(h.listing_level, h.sqft, h.sqft_max, c.least)
  WHEN 'max_sqft' THEN at_most(h.listing_level, h.sqft, h.sqft_max, c.most)
  WHEN 'min_year_built' THEN h.year_built >= c.least
  WHEN 'max_year_built' THEN h.year_built <= c.most
  WHEN 'min_lot_sqft' THEN h.lot_sqft >= c.least
  WHEN 'max_lot_sqft' THEN h.lot_sqft <= c.most
  -- from the home's own page; a page that does not say is not known, never "no fee"
  WHEN 'max_hoa' THEN h.sale.hoa_usd_month <= c.most
  WHEN 'min_garage_spaces' THEN h.sale.garage_spaces >= c.least
  WHEN 'max_stories' THEN h.sale.stories <= c.most
  WHEN 'street' THEN on_street(h.own_street, c.street)
  -- a listing of a whole building, with homes of several sizes, is not a house or a townhouse even when no site names its kind
  WHEN 'property_type' THEN CASE WHEN h.property_type IS NOT NULL THEN list_contains(c.words, h.property_type)
    WHEN h.listing_level = 'building' AND h.bedrooms_max > h.bedrooms AND NOT list_has_any(c.words, ['apartment', 'condo', 'multi-family']) THEN false END
  -- listings name what a home has, not what it lacks, so an unlisted feature is unknown, not missing
  -- (but for one a listing can deny, as new_this_week: missed when every one asked for is denied)
  WHEN 'any_feature' THEN CASE WHEN list_has_any(h.has, c.words) THEN true WHEN list_has_all(h.has, c.denied) THEN false END
  WHEN 'near' THEN h.miles <= c.most
  WHEN 'also_near' THEN miles_between(h.latitude, h.longitude, c.latitude, c.longitude) <= c.most
  WHEN 'nearby' THEN CASE WHEN h.map_known THEN coalesce(list_filter(h.nearby, lambda n: n.ask = c.ask)[1].miles <= c.most, false) END
END;
