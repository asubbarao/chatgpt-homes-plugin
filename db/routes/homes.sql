-- Searching over Quack API: what plugin/src/homes.ts asks of the homes. A route's BODY TYPE is what a request must hold, and its
-- SELECT list is what comes back. Needs db/load.sql and db/routes/plugin.sql.
CREATE OR REPLACE GROUP homes WITH (prefix='/homes', auth=plugin, tags='homes');

-- Merging a big city takes seconds and gigabytes, so a merge is kept as a table in a database of its own, in memory, until
-- anything it is made from changes. plugin/src/homes.ts gives the tables their names and says when one goes.
ATTACH IF NOT EXISTS ':memory:' AS merged;
CREATE TABLE IF NOT EXISTS merged.no_squares (square BIGINT, spots STRUCT(ask INTEGER, kind VARCHAR, "name" VARCHAR, lat DOUBLE, lon DOUBLE)[]);
CREATE OR REPLACE MACRO kept_table(name) AS CASE WHEN regexp_full_match(name, 'merged\.((homes|squares)_\d+|no_squares)') THEN name ELSE error('no such table')
  END;

-- What some areas' homes are made from, by ZIP code (merge_stamps): a text for each that changes when its homes would.
CREATE OR REPLACE ROUTE homes_stamps POST '/stamps' GROUP homes BODY TYPE '{"areas":[{"city":"VARCHAR","state":"VARCHAR","zip_code":"VARCHAR"}]}' AS
SELECT part, stamp FROM merge_stamps($body.areas);

-- In steps, each a table that goes at the end: db/3_homes.sql says why. All or none.
-- With `was`, an earlier merge of the same areas, only the ZIP codes in `changed` are merged again and the rest is taken from it.
CREATE OR REPLACE ROUTE homes_merge POST '/merge' GROUP homes
  BODY TYPE '{"table":"VARCHAR","areas":[{"city":"VARCHAR","state":"VARCHAR","zip_code":"VARCHAR"}],"was":"VARCHAR",
    "changed":["VARCHAR"]}' AS
WITH said AS (
  SELECT kept_table($body.table) AS homes, concat(kept_table($body.table), '_listings') AS listings, concat(kept_table($body.table), '_places') AS places,
    concat(kept_table($body.table), '_listed') AS listed, CASE WHEN $body.was IS NOT NULL THEN kept_table($body.was) END AS was,
    CASE WHEN $body.was IS NULL THEN 'NULL::VARCHAR[]' ELSE concat(quoted($body.changed::JSON), '::JSON::VARCHAR[]') END AS changed
)
SELECT answered(quackapi_selfdispatch(concat('BEGIN; CREATE TABLE ', listings, ' AS FROM listings_among(', quoted($body.areas::JSON),
  '::JSON::STRUCT(city VARCHAR, state VARCHAR, zip_code VARCHAR)[]) WHERE in_part(', changed, ', zip_code); CREATE TABLE ', places,
  ' AS FROM same_places(', quoted(listings), '); CREATE TABLE ', listed, ' AS FROM listed_among(', quoted(listings), ', ', quoted(places),
  '); CREATE TABLE ', homes, ' AS FROM homes_named(', quoted(listed), ')',
  CASE WHEN was IS NOT NULL THEN concat(' UNION ALL BY NAME FROM ', was, ' WHERE NOT in_part(', changed, ', zip_code)') END,
  -- review: allow three small tables that are this statement's own, in memory, and are gone before anybody can see them
  '; DROP TABLE ', listings, '; DROP TABLE ', places, '; DROP TABLE ', listed, '; COMMIT; SELECT 1 AS made'))) AS made FROM said;

-- The nearest of each place asked for, by square of the map: made for a first merge, and for a later one the squares it brings are added.
CREATE OR REPLACE ROUTE homes_nearest POST '/nearest' GROUP homes
  BODY TYPE '{"squares":"VARCHAR","table":"VARCHAR","areas":[{"city":"VARCHAR","state":"VARCHAR","zip_code":"VARCHAR"}],"asks":[{"kind":"VARCHAR",
    "detail":"VARCHAR","name":"VARCHAR","min_students":"INTEGER","max_students":"INTEGER"}],"new":"BOOLEAN"}' AS
SELECT answered(quackapi_selfdispatch(concat(CASE WHEN $body.new THEN 'CREATE TABLE ' ELSE 'INSERT INTO ' END, kept_table($body.squares), CASE WHEN $body.new
  THEN ' AS ' ELSE ' ' END,
  CASE WHEN $body.areas IS NULL THEN concat('FROM squares_nearest(', quoted(kept_table($body.table)))
    ELSE concat('FROM squares_nearest_all(', quoted(kept_table($body.table)), ', ', quoted($body.areas::JSON),
      '::JSON::STRUCT(city VARCHAR, state VARCHAR, zip_code VARCHAR)[]') END, ', ', quoted($body.asks::JSON),
  '::JSON::STRUCT(kind VARCHAR, detail VARCHAR, name VARCHAR, min_students INTEGER, max_students INTEGER)[], ',
  quoted(CASE WHEN $body.new THEN 'merged.no_squares' ELSE $body.squares END), ')'))) AS made;

CREATE OR REPLACE ROUTE homes_drop POST '/drop' GROUP homes BODY TYPE '{"table":"VARCHAR"}' AS
SELECT answered(quackapi_selfdispatch(concat('DROP TABLE IF EXISTS ', kept_table($body.table)))) AS dropped;

-- Does a merge hold every one of these listed homes? And if none does, which areas are they in?
CREATE OR REPLACE ROUTE homes_holding POST '/holding' GROUP homes BODY TYPE '{"table":"VARCHAR","ids":["VARCHAR"]}' AS
SELECT count(home_id) = len($body.ids) AS every FROM query_table($body.table) WHERE list_contains($body.ids, home_id);
CREATE OR REPLACE ROUTE homes_areas_of POST '/areas_of' GROUP homes BODY TYPE '{"ids":["VARCHAR"]}' AS FROM areas_of($body.ids);

-- Every listed home of a merge against what was asked, best first: the best most of them, and any already on screen. checks says of
-- each criterion whether the home meets it (true, false, or null for not known). One statement, so the counts and the homes agree.
CREATE OR REPLACE ROUTE homes_rank POST '/rank' GROUP homes
  BODY TYPE '{"table":"VARCHAR","squares":"VARCHAR","status":"VARCHAR","near":{"latitude":"DOUBLE","longitude":"DOUBLE"},"criteria":[{"what":"VARCHAR",
    "must_have":"BOOLEAN","least":"DOUBLE","most":"DOUBLE","low":"DOUBLE","high":"DOUBLE","words":["VARCHAR"],"text":"VARCHAR","ask":"INTEGER",
    "latitude":"DOUBLE","longitude":"DOUBLE"}],
    "most":"INTEGER","shown":["VARCHAR"],"sort":"VARCHAR"}' AS
WITH criteria AS (FROM criteria_read($body.criteria)),
streets AS (  -- the address as a key, if a street was asked for
  SELECT address, street_key(address) AS own_street
    FROM (SELECT DISTINCT address FROM query_table($body.table) WHERE (SELECT bool_or(c.what = 'street') FROM criteria))
), homes AS (  -- what a home is judged and ordered by; the rest of it is read only if it is shown
  SELECT home_id, place_id, status, listing_level, price_kind, price_usd, price_max_usd, price_note, unit_prices, bedrooms, bedrooms_max, bathrooms,
    bathrooms_max, sqft, sqft_max, year_built, lot_sqft, property_type, has, sale, zip_code, latitude, longitude,
         miles_between(latitude, longitude, $body.near.latitude, $body.near.longitude) AS miles, own_street, nearby, map_known, r.fair,
         CASE price_kind WHEN 'rent_monthly' THEN fair_rent(r.fair, bedrooms) WHEN 'list' THEN r.home_value END AS typical,
         coalesce(coalesce(bedrooms_max, bedrooms) = bedrooms, false)::INTEGER + coalesce(coalesce(price_max_usd, price_usd) = price_usd, false)::INTEGER
         + (photo_url IS NOT NULL)::INTEGER + (latitude IS NOT NULL)::INTEGER AS known_of_it
  FROM homes_with_nearest($body.table, $body.squares) LEFT JOIN streets USING (address)
    LEFT JOIN (FROM zip_rents SEMI JOIN query_table($body.table) USING (zip_code)) r USING (zip_code)  -- these few first: else the homes are what is hashed
    WHERE coalesce(status = $body.status, true)
), judged AS (  -- each home against each criterion, once: the counts below and the checks of the homes shown both read it
  SELECT home_id, n, must_have, home_meets(h, c) AS met FROM (SELECT home_id, homes AS h FROM homes) CROSS JOIN criteria
), verdicts AS (
  SELECT home_id, count(home_id) FILTER (met) AS met, count(home_id) FILTER (must_have AND NOT met) AS failed,
    min(n) FILTER (must_have AND NOT met) AS first_failed,
    count(home_id) FILTER (must_have AND met IS NULL) AS unknown
  FROM judged GROUP BY home_id
), ranked AS (
  -- A price that may not be the home's after the ones that are, then fewest unknowns, most wishes met, nearest.
  -- Then, unless the person asked for the cheapest, the newest built or the highest yield: the homes most is known about (an exact
  -- size and price, a photo, a spot on the map), and of those the ones priced nearest to what is typical there for the size, in
  -- steps of a tenth, so that neither the dearest nor a rent too low to be true leads. Then cheapest, and among homes without a
  -- price the closest to the places asked for. level: the homes that are as good as each other by all that comes before the price.
  -- Only what the order needs goes through the two sorts, each as one plain value: a home's lists and structs stay behind.
  SELECT home_id, place_id, zip_code, coalesce(failed, 0) AS failures, first_failed, coalesce(unknown, 0) AS unknowns, price_usd,
         failures > 0 AS fails, price_note IS NOT NULL AS noted, coalesce(met, 0) AS wishes_met, round(miles, 2) AS near,
         CASE coalesce($body.sort, 'best') WHEN 'best' THEN -known_of_it END AS less_known,
         CASE coalesce($body.sort, 'best') WHEN 'newest_built' THEN -year_built
           WHEN 'highest_yield' THEN -as_rental(status, price_kind, price_usd, price_note, bedrooms, property_type, fair).yield_percent END AS asked_order,
         CASE coalesce($body.sort, 'best') WHEN 'best' THEN round(abs(ln(price_usd / typical)), 1) END AS from_typical,
         list_sum([place.miles FOR place IN nearby]) AS miles_to_places
  FROM homes LEFT JOIN verdicts USING (home_id)
), spread AS (  -- a home's turn among the homes of its ZIP code that are as good as it
  SELECT *, row_number() OVER (PARTITION BY fails, noted, unknowns, wishes_met, near, less_known, zip_code
           ORDER BY asked_order NULLS LAST, from_typical NULLS LAST, price_usd NULLS LAST, miles_to_places NULLS LAST, home_id) AS in_zip
  FROM ranked
), candidates AS (
  -- In the best order, homes as good as each other take turns by ZIP code: the best of each first, then the second best of each.
  -- "Nearest to typical there" alone gave a city's twelve best from one ZIP code, within $5,000 of each other (Raleigh, 2026-12-23).
  SELECT home_id, place_id, failures, first_failed, unknowns,
         row_number() OVER (ORDER BY fails, noted, unknowns, wishes_met DESC, near NULLS LAST, less_known NULLS LAST,
           CASE coalesce($body.sort, 'best') WHEN 'best' THEN in_zip END, asked_order NULLS LAST, from_typical NULLS LAST, price_usd NULLS LAST,
           miles_to_places NULLS LAST, home_id) AS turn
  FROM spread
), matching AS (  -- the places that fit, each with its best home; known: one of its homes certainly does
  SELECT place_id, arg_min(home_id, turn) AS home_id, min(turn) AS turn, bool_or(unknowns = 0) AS known FROM candidates WHERE failures = 0 GROUP BY place_id
), best AS (FROM matching ORDER BY turn LIMIT $body.most
), showing AS (  -- a home on screen stays, unless a better listing of the same place has taken its row
  SELECT home_id, turn FROM best UNION ALL SELECT home_id, turn FROM candidates ANTI JOIN best USING (place_id) WHERE list_contains($body.shown, home_id)
), checked AS (
  SELECT home_id, list(met ORDER BY n) AS checks FROM judged SEMI JOIN showing USING (home_id) GROUP BY home_id
), found AS (
  SELECT h.* EXCLUDE (address_key, record_key, unit_prices, has) REPLACE (once_each(features) AS features),
    monthly_costs(h.status, h.price_kind, h.price_usd, h.price_note, r.owning) AS monthly_costs,
         as_rental(h.status, h.price_kind, h.price_usd, h.price_note, h.bedrooms, h.property_type, r.fair) AS as_rental,
         round(miles_between(h.latitude, h.longitude, $body.near.latitude, $body.near.longitude), 2) AS miles_away,
         strftime(fetched_at, '%Y-%m-%d') AS as_of, coalesce(checks, []) AS checks, turn
  FROM homes_with_nearest($body.table, $body.squares) h JOIN showing USING (home_id) LEFT JOIN checked USING (home_id)
    LEFT JOIN zip_rents r ON r.zip_code = h.zip_code
), near_misses AS (  -- the places that fail one requirement only: what giving it up would add
  SELECT first_failed AS n, count(DISTINCT place_id) AS places FROM candidates ANTI JOIN matching USING (place_id) WHERE failures = 1 GROUP BY n
)
SELECT (SELECT count(DISTINCT place_id) FROM candidates)::INTEGER AS homes_in_area, (SELECT count(place_id) FROM matching)::INTEGER AS total_matches,
       -- the others may fit: their listings leave out something that was required
       (SELECT count(place_id) FROM matching WHERE known)::INTEGER AS known_matches,
       (SELECT coalesce(list({'criterion': n, 'homes': places::INTEGER} ORDER BY places DESC, n), []) FROM near_misses) AS one_away,
       (SELECT coalesce(list(f ORDER BY turn), []) FROM found f) AS found,
       (SELECT coalesce(list({'was': c.home_id, 'now': b.home_id} ORDER BY c.turn), []) FROM candidates c JOIN best b USING (place_id)
       WHERE c.home_id <> b.home_id AND list_contains($body.shown, c.home_id)) AS replaced;

-- The same of the homes on record in some areas that no site lists. They come after every listed home that fits (plugin/src/homes.ts puts the two
-- together), have no price, and are each a place of their own, so nothing has to be compared to count them: they are judged and counted as they are
-- read, and of a ZIP code only the best most and those on screen are kept. A statement of its own: planning it takes longer than running
-- it on a small place, and a search of what sites list does without.
CREATE OR REPLACE ROUTE homes_rank_unlisted POST '/rank_unlisted' GROUP homes
  BODY TYPE '{"table":"VARCHAR","areas":[{"city":"VARCHAR","state":"VARCHAR","zip_code":"VARCHAR"}],"squares":"VARCHAR",
    "near":{"latitude":"DOUBLE","longitude":"DOUBLE"},"criteria":[{"what":"VARCHAR",
    "must_have":"BOOLEAN","least":"DOUBLE","most":"DOUBLE","low":"DOUBLE","high":"DOUBLE","words":["VARCHAR"],"text":"VARCHAR","ask":"INTEGER",
    "latitude":"DOUBLE","longitude":"DOUBLE"}],
    "most":"INTEGER","shown":["VARCHAR"],"sort":"VARCHAR"}' AS
WITH criteria AS (FROM criteria_read($body.criteria)),
verdicts AS (  -- with what orders them, as in homes_rank: of two homes without a price only this much can differ
  SELECT home_id, zip_code, round(miles, 2) AS near, CASE coalesce($body.sort, 'best') WHEN 'best' THEN -known_of_it END AS less_known,
    CASE $body.sort WHEN 'newest_built' THEN -year_built END AS asked_order, list_sum([place.miles FOR place IN nearby]) AS miles_to_places,
    count(n) FILTER (must_have AND NOT met) AS failures, min(n) FILTER (must_have AND NOT met) AS first_failed,
    count(n) FILTER (must_have AND met IS NULL) AS unknowns, -count(n) FILTER (met) AS wishes_unmet
  FROM (SELECT h.home_id, h.zip_code, h.miles, h.known_of_it, h.year_built, h.nearby, asked.n, asked.must_have, home_meets(h, asked.c) AS met
    FROM unlisted_judged($body.table, $body.areas, $body.squares, $body.near.latitude, $body.near.longitude) h
      -- a row that asks nothing, so that a search without a wish has its homes too
      CROSS JOIN (FROM criteria UNION ALL BY NAME SELECT 0 AS n, false AS must_have) asked)
  GROUP BY ALL
), turns AS (
  SELECT zip_code, failures, first_failed, unknowns, home_id, list_contains($body.shown, home_id) AS on_screen, {'fails': failures > 0, 'unknowns': unknowns,
    'wishes_unmet': wishes_unmet, 'near': near, 'less_known': less_known, 'asked_order': asked_order, 'miles_to_places': miles_to_places, 'home_id': home_id}
    AS turn FROM verdicts
), tally AS (
  SELECT zip_code, count(home_id) AS homes, count(home_id) FILTER (failures = 0) AS fit, count(home_id) FILTER (failures = 0 AND unknowns = 0) AS known,
    min(turn, $body.most) FILTER (failures = 0) AS best, list(turn) FILTER (on_screen) AS on_screen,
    histogram(first_failed) FILTER (failures = 1) AS one_away
  FROM turns GROUP BY zip_code
), few AS (  -- homes as good as each other take turns by ZIP code, as in homes_rank
  SELECT DISTINCT zip_code, turn.* FROM (SELECT zip_code, unnest(list_concat(coalesce(best, []), coalesce(on_screen, []))) AS turn FROM tally)
), spread AS (
  SELECT *, row_number() OVER (PARTITION BY fails, unknowns, wishes_unmet, near, less_known, zip_code
    ORDER BY asked_order NULLS LAST, miles_to_places NULLS LAST, home_id) AS in_zip FROM few
), ordered AS (
  SELECT home_id, fails, row_number() OVER (ORDER BY fails, unknowns, wishes_unmet, near NULLS LAST, less_known NULLS LAST,
    CASE coalesce($body.sort, 'best') WHEN 'best' THEN in_zip END, asked_order NULLS LAST, miles_to_places NULLS LAST, home_id) AS turn FROM spread
), showing AS (  -- as one list to look each home up in: joined to these few, DuckDB held every home with all it has instead (30 MB)
  SELECT list(home_id ORDER BY turn) AS ids FROM ordered WHERE CASE WHEN list_contains($body.shown, home_id) THEN true ELSE NOT fails AND turn <= $body.most END
), shown_homes AS (
  SELECT h.*, list_position(ids, home_id) AS turn
  FROM unlisted_judged($body.table, $body.areas, $body.squares, $body.near.latitude, $body.near.longitude) h CROSS JOIN showing
    WHERE list_contains(ids, home_id)
), checked AS (
  SELECT home_id, list(met ORDER BY n) AS checks FROM (SELECT h.home_id, n, home_meets(h, c) AS met FROM shown_homes h CROSS JOIN criteria) GROUP BY home_id
), found AS (
  SELECT h.* EXCLUDE (unit_prices, has, miles, own_street, known_of_it, fair) REPLACE (once_each(features) AS features), NULL AS monthly_costs,
    NULL AS as_rental, round(miles, 2) AS miles_away, strftime(fetched_at, '%Y-%m-%d') AS as_of, coalesce(checks, []) AS checks
  FROM shown_homes h LEFT JOIN checked USING (home_id)
), near_misses AS (
  SELECT fails.key AS n, sum(fails.value) AS places FROM (SELECT unnest(map_entries(one_away)) AS fails FROM tally) GROUP BY n
)
SELECT coalesce(sum(homes), 0)::INTEGER AS homes_in_area, coalesce(sum(fit), 0)::INTEGER AS total_matches, coalesce(sum(known), 0)::INTEGER AS known_matches,
  (SELECT coalesce(list({'criterion': n, 'homes': places::INTEGER} ORDER BY places DESC, n), []) FROM near_misses) AS one_away,
  (SELECT coalesce(list(f ORDER BY turn), []) FROM found f) AS found, [] AS replaced
FROM tally;

-- Some homes with the nearest place of each kind asked for, against the same criteria. p_homes: a step of the statement that asks.
CREATE OR REPLACE MACRO homes_opened(p_homes, p_asks, p_latitude, p_longitude, p_criteria) AS TABLE
WITH homes AS (
  SELECT h.*, miles_to_spots(s.spots, latitude, longitude) AS nearby, s.square IS NOT NULL AS map_known,
         miles_between(latitude, longitude, p_latitude, p_longitude) AS miles, street_key(address) AS own_street, r.fair,
         monthly_costs(h.status, h.price_kind, h.price_usd, h.price_note, r.owning) AS monthly_costs,
         as_rental(h.status, h.price_kind, h.price_usd, h.price_note, h.bedrooms, h.property_type, r.fair) AS as_rental
  FROM query_table(p_homes) h LEFT JOIN zip_rents r USING (zip_code)
  LEFT JOIN (FROM squares_nearest(p_homes, p_asks, 'merged.no_squares') WHERE len(p_asks) > 0) s ON s.square = map_square(h.latitude, h.longitude)
), checked AS (
  SELECT home_id, list(home_meets(h, c) ORDER BY n) AS checks FROM (SELECT home_id, homes AS h FROM homes) CROSS JOIN criteria_read(p_criteria)
    GROUP BY home_id
)
SELECT homes.* EXCLUDE (miles, own_street, unit_prices, has, fair) REPLACE (once_each(features) AS features),
  round(miles, 2) AS miles_away,
  strftime(fetched_at, '%Y-%m-%d') AS as_of,
  coalesce(checks, []) AS checks
FROM homes LEFT JOIN checked USING (home_id);

-- Listed homes by id, from a merge that has them. The ones no site lists have a route of their own: one statement for both was planned whole for
-- either, and opening a list took half as long again (222 and 353 ms).
CREATE OR REPLACE ROUTE homes_by_id POST '/by_id' GROUP homes
  BODY TYPE '{"table":"VARCHAR","ids":["VARCHAR"],
    "asks":[{"kind":"VARCHAR","detail":"VARCHAR","name":"VARCHAR","min_students":"INTEGER",
    "max_students":"INTEGER"}],"near":{"latitude":"DOUBLE","longitude":"DOUBLE"},"criteria":[{"what":"VARCHAR","must_have":"BOOLEAN","least":"DOUBLE",
    "most":"DOUBLE","low":"DOUBLE","high":"DOUBLE","words":["VARCHAR"],"text":"VARCHAR","ask":"INTEGER",
    "latitude":"DOUBLE","longitude":"DOUBLE"}]}' AS
-- not materialized: held as a step of its own, DuckDB no longer sees how few they are and read three times as many places of the map (1.7 million)
WITH picked AS NOT MATERIALIZED (SELECT * EXCLUDE (address_key, record_key) FROM query_table($body.table) WHERE list_contains($body.ids, home_id))
FROM homes_opened('picked', $body.asks, $body.near.latitude, $body.near.longitude, $body.criteria);

CREATE OR REPLACE ROUTE homes_by_id_unlisted POST '/by_id_unlisted' GROUP homes
  BODY TYPE '{"table":"VARCHAR","areas":[{"city":"VARCHAR","state":"VARCHAR","zip_code":"VARCHAR"}],"ids":["VARCHAR"],
    "asks":[{"kind":"VARCHAR","detail":"VARCHAR","name":"VARCHAR","min_students":"INTEGER",
    "max_students":"INTEGER"}],"near":{"latitude":"DOUBLE","longitude":"DOUBLE"},"criteria":[{"what":"VARCHAR","must_have":"BOOLEAN","least":"DOUBLE",
    "most":"DOUBLE","low":"DOUBLE","high":"DOUBLE","words":["VARCHAR"],"text":"VARCHAR","ask":"INTEGER",
    "latitude":"DOUBLE","longitude":"DOUBLE"}]}' AS
WITH picked AS (
  SELECT * EXCLUDE (nearby, map_known, miles, own_street, known_of_it, fair)
  FROM unlisted_judged($body.table, $body.areas, 'merged.no_squares', NULL::DOUBLE, NULL::DOUBLE) WHERE list_contains($body.ids, home_id))
FROM homes_opened('picked', $body.asks, $body.near.latitude, $body.near.longitude, $body.criteria);

-- What a listing says that is only shown once its home is opened, by the listing's address: its photos (from its own page where that was read,
-- else Apartment List names them by id, at the same address as the first), how many its own page has, days on the market, and a tour.
CREATE OR REPLACE ROUTE homes_told POST '/told' GROUP homes BODY TYPE '{"urls":["VARCHAR"]}' AS
WITH newest AS (
  SELECT source, source_url, photo_url, facts FROM listings SEMI JOIN (SELECT unnest($body.urls) AS source_url) USING (source_url)
  QUALIFY row_number() OVER (PARTITION BY source_url ORDER BY fetched_at DESC, home_id, page) = 1
), own AS (
  SELECT source_url, from_json(facts::JSON->'$.photos', '["VARCHAR"]')[:24] AS album FROM details
    SEMI JOIN (SELECT unnest($body.urls) AS source_url) USING (source_url)
), said AS (SELECT newest.* EXCLUDE (facts), facts::JSON AS facts, nullif(album, []) AS album FROM newest LEFT JOIN own USING (source_url))
SELECT source_url AS url,
  CASE WHEN album IS NOT NULL THEN list_filter(album, lambda link: starts_with(link, 'https://'))
    WHEN source = 'apartmentlist' AND photo_url IS NOT NULL
    THEN list_transform(list_filter(facts->>'$.listing.all_photos[*].id', lambda id: regexp_full_match(id, '\w+'))[:24],
      lambda id: regexp_replace(photo_url, '[^/]+(\.\w+)$', concat(id, '\1'))) END AS photos,
  CASE WHEN source = 'rentable' AND photo_url IS NOT NULL THEN TRY_CAST(facts->>'$.texts[0]' AS INTEGER) END AS photos_there,
  CASE WHEN source = 'coldwellbanker' THEN TRY_CAST(facts->>'$.daysOnMarket' AS INTEGER) END AS days_listed,
  CASE WHEN source = 'coldwellbanker'
    THEN list_filter([facts->>'$.threeDTour', facts->>'$.virtualTour'], lambda link: starts_with(link, 'https://'))[1] END AS tour
FROM said;

-- The ZIP codes where a listing of these areas has landed: the ones whose home records are worth reading.
CREATE OR REPLACE ROUTE homes_landed_zips POST '/landed_zips' GROUP homes
  BODY TYPE '{"areas":[{"city":"VARCHAR","state":"VARCHAR","zip_code":"VARCHAR"}],"status":"VARCHAR","known":["VARCHAR"]}' AS
SELECT zip_code FROM zips_listed($body.areas, $body.status) WHERE regexp_matches(zip_code, '^\d{5}$') AND NOT list_contains($body.known, zip_code);

-- How the process is set: many more threads than there are processors only get in each other's way.
CREATE OR REPLACE ROUTE homes_settings GET '/settings' GROUP homes AS SELECT current_setting('threads')::INTEGER AS threads,
  current_setting('memory_limit') AS memory;

-- DuckDB keeps what it read in memory until its limit is reached: after nine cities 185 MB of it, on top of 250 MB it does not count, while
-- nobody searched. A lower limit makes it hand that back, and the old one is there again for the next search: after 14 cities the process held
-- 458 MB in place of 574, and no longer grew.
-- plugin/src/quack.ts asks for this when nothing else is under way. Where so much is in use that it cannot, DuckDB refuses and nothing changes.
CREATE OR REPLACE TABLE memory_allowed AS SELECT current_setting('memory_limit') AS most;
CREATE OR REPLACE ROUTE homes_give_back POST '/give_back' GROUP homes AS
SELECT answered(quackapi_selfdispatch(concat('SET memory_limit = ''120MB''; SET memory_limit = ', quoted(most), '; SELECT 1 AS given'))) AS given
FROM memory_allowed;
