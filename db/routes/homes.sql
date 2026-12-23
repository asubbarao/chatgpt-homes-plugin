-- Searching over Quack API: what plugin/src/homes.ts asks of the homes. A route's BODY TYPE is what a request must hold, and its
-- SELECT list is what comes back. Needs db/load.sql and db/routes/plugin.sql.
CREATE OR REPLACE GROUP homes WITH (prefix='/homes', auth=plugin, tags='homes');

-- Merging a big city takes seconds and gigabytes, so a merge is kept as a table in a database of its own, in memory, until
-- anything it is made from changes. plugin/src/homes.ts gives the tables their names and says when one goes.
ATTACH IF NOT EXISTS ':memory:' AS merged;
CREATE TABLE IF NOT EXISTS merged.no_squares (square BIGINT, spots STRUCT(ask INTEGER, kind VARCHAR, "name" VARCHAR, lat DOUBLE, lon DOUBLE)[]);
CREATE OR REPLACE MACRO kept_table(name) AS CASE WHEN regexp_full_match(name, 'merged\.((homes|squares)_\d+|no_squares)') THEN name ELSE error('no such table') END;

-- What some areas' homes are made from, by ZIP code (merge_stamps): a text for each that changes when its homes would.
CREATE OR REPLACE ROUTE homes_stamps POST '/stamps' GROUP homes BODY TYPE '{"areas":[{"city":"VARCHAR","state":"VARCHAR","zip_code":"VARCHAR"}]}' AS
SELECT part, stamp FROM merge_stamps($body.areas);

-- With `was`, an earlier merge of the same areas, only the ZIP codes in `changed` are merged again and the rest is taken from it.
CREATE OR REPLACE ROUTE homes_merge POST '/merge' GROUP homes BODY TYPE '{"table":"VARCHAR","areas":[{"city":"VARCHAR","state":"VARCHAR","zip_code":"VARCHAR"}],"listed":"BOOLEAN","was":"VARCHAR","changed":["VARCHAR"]}' AS
SELECT answered(quackapi_selfdispatch(concat('CREATE TABLE ', kept_table($body.table), ' AS FROM homes_merged(', quoted($body.areas::JSON),
  '::JSON::STRUCT(city VARCHAR, state VARCHAR, zip_code VARCHAR)[], ', $body.listed,
  CASE WHEN $body.was IS NULL THEN ')' ELSE concat(', p_zips := ', quoted($body.changed::JSON), '::JSON::VARCHAR[]) UNION ALL BY NAME FROM ', kept_table($body.was),
    ' WHERE NOT in_part(', quoted($body.changed::JSON), '::JSON::VARCHAR[], zip_code)') END))) AS made;

-- The nearest of each place asked for, by square of the map: made for a first merge, and for a later one the squares it brings are added.
CREATE OR REPLACE ROUTE homes_nearest POST '/nearest' GROUP homes BODY TYPE '{"squares":"VARCHAR","table":"VARCHAR","asks":[{"kind":"VARCHAR","detail":"VARCHAR","name":"VARCHAR","min_students":"INTEGER","max_students":"INTEGER"}],"new":"BOOLEAN"}' AS
SELECT answered(quackapi_selfdispatch(concat(CASE WHEN $body.new THEN 'CREATE TABLE ' ELSE 'INSERT INTO ' END, kept_table($body.squares), CASE WHEN $body.new THEN ' AS ' ELSE ' ' END,
  'FROM squares_nearest(', quoted(kept_table($body.table)), ', ', quoted($body.asks::JSON),
  '::JSON::STRUCT(kind VARCHAR, detail VARCHAR, name VARCHAR, min_students INTEGER, max_students INTEGER)[], ', quoted(CASE WHEN $body.new THEN 'merged.no_squares' ELSE $body.squares END), ')'))) AS made;

CREATE OR REPLACE ROUTE homes_drop POST '/drop' GROUP homes BODY TYPE '{"table":"VARCHAR"}' AS
SELECT answered(quackapi_selfdispatch(concat('DROP TABLE IF EXISTS ', kept_table($body.table)))) AS dropped;

-- Does a merge hold every one of these homes? And if none does, which areas are they in?
CREATE OR REPLACE ROUTE homes_holding POST '/holding' GROUP homes BODY TYPE '{"table":"VARCHAR","ids":["VARCHAR"]}' AS
SELECT count(*) = len($body.ids) AS every FROM query_table($body.table) WHERE list_contains($body.ids, home_id);
CREATE OR REPLACE ROUTE homes_areas_of POST '/areas_of' GROUP homes BODY TYPE '{"ids":["VARCHAR"]}' AS FROM areas_of($body.ids);

-- Every home of a merge against what was asked, best first: the best most of them, and any already on screen. checks says of
-- each criterion whether the home meets it (true, false, or null for not known). One statement, so the counts and the homes agree.
CREATE OR REPLACE ROUTE homes_rank POST '/rank' GROUP homes
  BODY TYPE '{"table":"VARCHAR","squares":"VARCHAR","status":"VARCHAR","near":{"latitude":"DOUBLE","longitude":"DOUBLE"},"criteria":[{"what":"VARCHAR","must_have":"BOOLEAN","least":"DOUBLE","most":"DOUBLE","low":"DOUBLE","high":"DOUBLE","words":["VARCHAR"],"text":"VARCHAR","ask":"INTEGER"}],"most":"INTEGER","shown":["VARCHAR"],"sort":"VARCHAR"}' AS
WITH asked AS MATERIALIZED (FROM criteria_read($body.criteria)),
homes AS (
  SELECT h.*, miles_between(latitude, longitude, $body.near.latitude, $body.near.longitude) AS miles, CASE WHEN (SELECT names_street FROM asked) THEN street_key(address) END AS own_street,
         r.fair, CASE h.price_kind WHEN 'rent_monthly' THEN fair_rent(r.fair, h.bedrooms) WHEN 'list' THEN r.home_value END AS typical
  FROM homes_with_nearest($body.table, $body.squares) h LEFT JOIN zip_rents r USING (zip_code) WHERE coalesce(status = $body.status, true)
), checked AS (SELECT h.*, list_transform(criteria, lambda c: home_meets(h, c)) AS checks, musts FROM homes h, asked),
judged AS MATERIALIZED (
  SELECT * EXCLUDE (miles, own_street, musts), round(miles, 2) AS miles_away, strftime(fetched_at, '%Y-%m-%d') AS as_of,
         list_filter(musts, lambda n: checks[n] IS NOT DISTINCT FROM false) AS fails, len(list_filter(musts, lambda n: checks[n] IS NULL)) AS unknown
  FROM checked
), candidates AS MATERIALIZED (
  -- On the market first, a price that may not be the home's after the ones that are, then fewest unknowns, most wishes met, nearest.
  -- Then, unless the person asked for the cheapest or the newest built: the homes most is known about (an exact size and price, a
  -- photo, a spot on the map), and of those the ones priced nearest to what is typical there for the size, in steps of a tenth, so
  -- that neither the dearest nor a rent too low to be true leads. Then cheapest, and among homes without a price the closest to
  -- the places asked for.
  SELECT *, len(fails) = 0 AS fits, row_number() OVER (ORDER BY len(fails) > 0, status = 'not_listed', price_note IS NOT NULL, unknown, len(list_filter(checks, lambda c: c)) DESC,
    miles_away NULLS LAST,
    CASE coalesce($body.sort, 'best') WHEN 'newest_built' THEN -year_built WHEN 'best' THEN -(coalesce(coalesce(bedrooms_max, bedrooms) = bedrooms, false)::INTEGER + coalesce(coalesce(price_max_usd, price_usd) = price_usd, false)::INTEGER
      + (photo_url IS NOT NULL)::INTEGER + (latitude IS NOT NULL)::INTEGER) END NULLS LAST,
    CASE coalesce($body.sort, 'best') WHEN 'best' THEN round(abs(ln(price_usd / typical)), 1) END NULLS LAST,
    price_usd NULLS LAST, list_sum(list_transform(nearby, lambda n: n.miles)) NULLS LAST, home_id) AS turn FROM judged
), best AS (  -- a place shows its best home
  SELECT * FROM (FROM candidates WHERE fits QUALIFY row_number() OVER (PARTITION BY place_id ORDER BY turn) = 1) ORDER BY turn LIMIT $body.most
), showing AS (  -- a home on screen stays, unless a better listing of the same place has taken its row
  FROM best UNION ALL FROM candidates WHERE list_contains($body.shown, home_id) AND place_id NOT IN (SELECT place_id FROM best)
), matching AS (SELECT place_id, bool_or(unknown = 0) AS known FROM candidates WHERE fits GROUP BY ALL),
near_misses AS (  -- the places that fail one requirement only: what giving it up would add
  SELECT fails[1] AS n, count(DISTINCT place_id) AS places FROM candidates WHERE len(fails) = 1 AND place_id NOT IN (SELECT place_id FROM matching) GROUP BY ALL
)
SELECT (SELECT count(DISTINCT place_id) FROM candidates)::INTEGER AS homes_in_area, (SELECT count(*) FROM matching)::INTEGER AS total_matches,
       (SELECT count(*) FROM matching WHERE known)::INTEGER AS known_matches,  -- the others may fit: their listings leave out something that was required
       (SELECT coalesce(list({'criterion': n, 'homes': places::INTEGER} ORDER BY places DESC, n), []) FROM near_misses) AS one_away,
       (SELECT coalesce(list(s ORDER BY turn), []) FROM (SELECT * EXCLUDE (unit_prices, has, fails, unknown, fits, fair, typical) FROM showing) s) AS found,
       (SELECT coalesce(list({'was': c.home_id, 'now': b.home_id}), []) FROM candidates c JOIN best b USING (place_id) WHERE c.home_id <> b.home_id AND list_contains($body.shown, c.home_id)) AS replaced;

-- Some homes by id, with the nearest place of each kind asked for, against the same criteria.
CREATE OR REPLACE ROUTE homes_by_id POST '/by_id' GROUP homes
  BODY TYPE '{"table":"VARCHAR","ids":["VARCHAR"],"asks":[{"kind":"VARCHAR","detail":"VARCHAR","name":"VARCHAR","min_students":"INTEGER","max_students":"INTEGER"}],"near":{"latitude":"DOUBLE","longitude":"DOUBLE"},"criteria":[{"what":"VARCHAR","must_have":"BOOLEAN","least":"DOUBLE","most":"DOUBLE","low":"DOUBLE","high":"DOUBLE","words":["VARCHAR"],"text":"VARCHAR","ask":"INTEGER"}]}' AS
WITH asked AS MATERIALIZED (FROM criteria_read($body.criteria)),
homes AS (
  SELECT h.*, miles_between(latitude, longitude, $body.near.latitude, $body.near.longitude) AS miles, CASE WHEN (SELECT names_street FROM asked) THEN street_key(address) END AS own_street, r.fair
  FROM homes_near_from($body.table, $body.asks, $body.ids) h LEFT JOIN zip_rents r USING (zip_code)
)
SELECT h.* EXCLUDE (miles, own_street, unit_prices, has, fair), round(miles, 2) AS miles_away, strftime(fetched_at, '%Y-%m-%d') AS as_of, list_transform(criteria, lambda c: home_meets(h, c)) AS checks FROM homes h, asked;

-- The ZIP codes where a listing of these areas has landed: the ones whose home records are worth reading.
CREATE OR REPLACE ROUTE homes_landed_zips POST '/landed_zips' GROUP homes BODY TYPE '{"areas":[{"city":"VARCHAR","state":"VARCHAR","zip_code":"VARCHAR"}],"status":"VARCHAR","known":["VARCHAR"]}' AS
SELECT DISTINCT zip_code FROM listings_among($body.areas) WHERE status = $body.status AND regexp_matches(zip_code, '^\d{5}$') AND NOT list_contains($body.known, zip_code);

-- How the process is set: many more threads than there are processors only get in each other's way.
CREATE OR REPLACE ROUTE homes_settings GET '/settings' GROUP homes AS SELECT current_setting('threads')::INTEGER AS threads, current_setting('memory_limit') AS memory;
