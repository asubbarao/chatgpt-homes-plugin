-- Fetching over Quack API. The control table (db/0_control.sql) says what is fetched and when; plugin/src/runner.ts calls the routes
-- that write to it one after another, and plugin/src/fetch.ts the ones that go online, all at the same time: each is one request to
-- one site, and only writes that task's own rows. Needs db/load.sql and db/routes/plugin.sql.
CREATE OR REPLACE GROUP fetch WITH (prefix='/fetch', auth=plugin, tags='fetch');

---- the control table

-- Adds what is not there yet. A task that is running, or done and still fresh, is left alone; one for a site that is closed to us has failed already.
CREATE OR REPLACE ROUTE fetch_ask POST '/ask' GROUP fetch
  BODY TYPE '{"tasks":[{"task":"VARCHAR","source":"VARCHAR","area":"VARCHAR","label":"VARCHAR","detail":"JSON","place":"INTEGER"}]}' AS
INSERT INTO fetch_tasks (task, source, area, label, detail, place, state, asked_at, error, due_again)
SELECT t.task, t.source, t.area, t.label, t.detail, t.place, CASE WHEN closed_until > now() THEN 'failed' ELSE 'due' END, now(),
       CASE WHEN closed_until > now() THEN closed_because END, CASE WHEN closed_until > now() THEN closed_until END
FROM (SELECT unnest($body.tasks) AS t) JOIN fetch_sources s ON s.source = t.source
ON CONFLICT (task) DO UPDATE SET state = excluded.state, detail = excluded.detail, place = excluded.place, asked_at = excluded.asked_at, started_at = NULL,
  error = excluded.error, due_again = excluded.due_again
WHERE fetch_tasks.state IN ('done', 'failed') AND fetch_tasks.due_again <= now()
RETURNING task;

-- What may start now. One statement both picks and claims, so nothing is ever started twice.
CREATE OR REPLACE ROUTE fetch_claim POST '/claim' GROUP fetch AS
UPDATE fetch_tasks SET state = 'running', started_at = now() WHERE task IN (FROM tasks_to_start) RETURNING task, source, area, detail;

-- A task ended, well or with an error. waited_ms and duration_ms are for whoever looks after the server.
CREATE OR REPLACE ROUTE fetch_end POST '/end' GROUP fetch BODY TYPE '{"task":"VARCHAR","source":"VARCHAR","error":"VARCHAR"}' AS
UPDATE fetch_tasks SET state = CASE WHEN $body.error IS NULL THEN 'done' ELSE 'failed' END, finished_at = now(), landed = nextval('landings'),
  error = $body.error,
  due_again = now() + (SELECT CASE WHEN $body.error IS NULL THEN fresh_for ELSE retry_after_failure END FROM fetch_sources WHERE source = $body.source)
WHERE task = $body.task
RETURNING task, source, area, label, state, landed, date_diff('millisecond', asked_at, started_at)::INTEGER AS waited_ms,
  date_diff('millisecond', started_at, finished_at)::INTEGER AS duration_ms;
-- The plainest way there is to put a task down as failed, for when the above fails: it may be asked for again at once.
CREATE OR REPLACE ROUTE fetch_give_up POST '/give_up' GROUP fetch BODY TYPE '{"task":"VARCHAR","error":"VARCHAR"}' AS
UPDATE fetch_tasks SET state = 'failed', finished_at = now(), landed = (SELECT coalesce(max(landed), 0) + 1 FROM fetch_tasks), error = $body.error,
  due_again = now()
WHERE task = $body.task RETURNING task, source, area, label, state, landed;

-- A site said no: it is asked for nothing until then, and what was still due for it ends now.
CREATE OR REPLACE ROUTE fetch_close POST '/close' GROUP fetch BODY TYPE '{"source":"VARCHAR","until":"TIMESTAMPTZ","why":"VARCHAR"}' AS
UPDATE fetch_sources SET closed_until = $body.until, closed_because = $body.why WHERE source = $body.source RETURNING source;
CREATE OR REPLACE ROUTE fetch_refuse POST '/refuse' GROUP fetch BODY TYPE '{"source":"VARCHAR","until":"TIMESTAMPTZ","why":"VARCHAR"}' AS
UPDATE fetch_tasks SET state = 'failed', finished_at = now(), landed = nextval('landings'), error = $body.why, due_again = $body.until
WHERE source = $body.source AND state = 'due' RETURNING task, source, area, label, state, landed;

-- The lookups of addresses still in line end when no address is left to look up. A page's homes are here before it asks for theirs.
CREATE OR REPLACE ROUTE fetch_none_lost POST '/none_lost' GROUP fetch AS
UPDATE fetch_tasks SET state = 'done', started_at = now(), finished_at = now(), landed = nextval('landings'), due_again = now()
  + (SELECT fresh_for FROM fetch_sources WHERE source = 'census')
WHERE source = 'census' AND state = 'due' AND NOT EXISTS (FROM lost_addresses) RETURNING task, source, area, label, state, landed;

---- what a question needs, and how far it is

-- The first page of every site for one area. Its filters come and go as JSON text, which is also how a reading is named.
CREATE OR REPLACE ROUTE fetch_first_pages POST '/first_pages' GROUP fetch
  BODY TYPE '{"city":"VARCHAR","state":"VARCHAR","kind":"VARCHAR","filters":"VARCHAR"}' AS
FROM first_pages($body.city, $body.state, $body.kind, filters_from($body.filters::JSON));
CREATE OR REPLACE ROUTE fetch_later_pages POST '/later_pages' GROUP fetch
  BODY TYPE '{"city":"VARCHAR","state":"VARCHAR","kind":"VARCHAR","filters":"VARCHAR","source":"VARCHAR","pages":["INTEGER"]}' AS
SELECT p.* REPLACE (p.filters::JSON::VARCHAR AS filters), page FROM (SELECT unnest($body.pages) AS page)
  CROSS JOIN LATERAL (FROM site_pages($body.city, $body.state, $body.kind, page, filters_from($body.filters::JSON))) p WHERE p.source = $body.source
    ORDER BY page;

-- The pages of some readings that nobody has asked for yet, or that failed or went stale since, up to page `upto` of each list, the most
-- we read of one (fetch_sources.pages) and the last there is. `first` is the task of its first page, which says what its list is of.
CREATE OR REPLACE ROUTE fetch_unread POST '/unread' GROUP fetch BODY TYPE '{"readings":["VARCHAR"],"upto":"INTEGER"}' AS
WITH known AS (
  SELECT area, source, detail, place, state IN ('done', 'failed') AND due_again <= now() AS over FROM fetch_tasks
  WHERE list_contains($body.readings, area) AND starts_with(task, 'page|')
), wanted AS (
  SELECT k.area, k.source, k.detail, unnest(range(2, least(s.pages, f.pages, $body.upto) + 1))::INTEGER AS page
  FROM known k JOIN site_totals s ON s.reading = k.area JOIN fetch_sources f ON f.source = k.source WHERE k.place = 1
)
SELECT w.source, w.detail::VARCHAR AS first, list(w.page ORDER BY w.page) AS pages
FROM wanted w ANTI JOIN (FROM known WHERE NOT over) k ON k.area = w.area AND k.place = w.page GROUP BY w.area, w.source, w.detail ORDER BY w.area;

-- Lookups of where homes are that failed, a first page's too: the first page alone would not bring them back.
CREATE OR REPLACE ROUTE fetch_again POST '/again' GROUP fetch BODY TYPE '{"readings":["VARCHAR"]}' AS
SELECT task, t.source, t.area, label, detail, place FROM fetch_tasks t LEFT JOIN site_totals s ON s.reading = t.area
WHERE list_contains($body.readings, t.area) AND state = 'failed' AND due_again <= now() AND place <= coalesce(s.pages, 1) AND NOT starts_with(task, 'page|');

-- How a question's tasks stand: first_round says that a site's first page is among them.
CREATE OR REPLACE ROUTE fetch_state POST '/state' GROUP fetch BODY TYPE '{"readings":["VARCHAR"],"tasks":["VARCHAR"]}' AS
SELECT label, source, CASE WHEN error = 'not read from this host' THEN 'closed' WHEN state IN ('due', 'running') THEN 'loading' ELSE state END AS state,
  count(task)::INTEGER AS n, max(landed) AS landed, bool_or(area IS NOT NULL AND place <= 1) AS first_round
FROM fetch_tasks WHERE CASE WHEN list_contains($body.readings, area) THEN true ELSE list_contains($body.tasks, task) END GROUP BY ALL ORDER BY min(place),
  label;
CREATE OR REPLACE ROUTE fetch_coverage POST '/coverage' GROUP fetch BODY TYPE '{"readings":["VARCHAR"]}' AS SELECT * EXCLUDE (source)
  FROM site_coverage($body.readings);
CREATE OR REPLACE ROUTE fetch_records_read POST '/records_read' GROUP fetch BODY TYPE '{"zip_codes":["VARCHAR"]}' AS FROM record_coverage($body.zip_codes);

---- one page of one site

-- Asks for it and saves it as it came: data/raw/source=<site>/day=<day>/<id>0.parquet. Then what kind of answer it is.
-- Kept so that a better reader can be run on it again; ZSTD because it takes a third of what Snappy does, and as long to write and read (docs/caches.md).
CREATE OR REPLACE ROUTE fetch_page POST '/page' GROUP fetch
  BODY TYPE '{"source":"VARCHAR","url":"VARCHAR","city":"VARCHAR","state":"VARCHAR","kind":"VARCHAR"}' AS
WITH named AS (SELECT uuid()::VARCHAR AS id, make_timestamp(epoch_us(now()))::DATE::VARCHAR AS day),
placed AS (SELECT id, day, concat('data/raw/source=', $body.source, '/day=', day, '/', id, '0.parquet') AS file FROM named),
saved AS (
  SELECT answered(quackapi_selfdispatch(concat('COPY (SELECT *, ', quoted($body.source), ' AS source, ', quoted(day), ' AS day FROM page_answer(',
    quoted($body.url), ', ', quoted($body.city), ', ', quoted($body.state), ', ', quoted($body.kind),
    ')) TO ''data/raw'' (FORMAT parquet, COMPRESSION zstd, PARTITION_BY (source, day), OVERWRITE_OR_IGNORE, FILENAME_PATTERN ', quoted(id), ');
    SELECT ', quoted(file), ' AS file, status, headers->>''$.retry-after[0]'' AS retry_after, is_challenge(body) AS challenge FROM read_parquet(', quoted(file),
      ')'))) AS rows FROM placed
)
SELECT unnest(from_json(rows, '[{"file":"VARCHAR","status":"INTEGER","retry_after":"VARCHAR","challenge":"BOOLEAN"}]'), recursive := true) FROM saved;

-- The site's own macro by name, and not page_homes, which has DuckDB prepare the SQL of all five sites to run one. No other name gets in.
CREATE OR REPLACE MACRO own_reader(p_source) AS MAP {'apartmentlist': 'apartmentlist_homes', 'rentable': 'rentable_homes', 'xome': 'xome_homes',
  'coldwellbanker': 'coldwellbanker_homes', 'fsbo': 'fsbo_homes'}[p_source];
-- The listings of a saved page in place of what was read from that address before. Both steps or neither.
CREATE OR REPLACE ROUTE fetch_land POST '/land' GROUP fetch BODY TYPE '{"source":"VARCHAR","url":"VARCHAR","file":"VARCHAR"}' AS
SELECT unnest(from_json(answered(quackapi_selfdispatch(concat('BEGIN; DELETE FROM listings WHERE page = ', quoted($body.url),
  '; INSERT INTO listings BY NAME SELECT *, ', quoted($body.url), ' AS page FROM ', own_reader($body.source), '(', quoted($body.file),
  ') QUALIFY row_number() OVER (PARTITION BY home_id ORDER BY price_usd, source_url) = 1; COMMIT; SELECT count(home_id) AS homes FROM listings WHERE page = ',
  quoted($body.url)))), '[{"homes":"INTEGER"}]'), recursive := true);

-- How many pages the site says there are, and how many homes it says match. No page count means no later pages.
CREATE OR REPLACE ROUTE fetch_page_says POST '/page_says' GROUP fetch BODY TYPE '{"source":"VARCHAR","file":"VARCHAR"}' AS
SELECT greatest(coalesce(pages, 1), 1)::INTEGER AS pages, total::INTEGER AS total FROM page_facts($body.source, $body.file);
-- Kept to compare with what we read (db/5_coverage.sql).
CREATE OR REPLACE ROUTE fetch_site_says POST '/site_says' GROUP fetch
  BODY TYPE '{"reading":"VARCHAR","area":"VARCHAR","source":"VARCHAR","filters":"VARCHAR","reported":"INTEGER","pages":"INTEGER"}' AS
INSERT OR REPLACE INTO site_totals BY NAME SELECT $body.reading AS reading, $body.area AS area, $body.source AS source, $body.filters::JSON AS filters,
  $body.reported AS reported, $body.pages AS pages, now() AS read_at
RETURNING reading;

---- a home's own page, for the few homes a search shows

-- Which of these listings have a page of their own that says more (db/sources/pages.sql). plugin/src/fetch.ts reads each as a task.
CREATE OR REPLACE ROUTE fetch_details_due POST '/details_due' GROUP fetch BODY TYPE '{"urls":["VARCHAR"]}' AS
SELECT DISTINCT source, source_url AS url FROM listings WHERE list_contains($body.urls, source_url) AND has_detail_page(source, source_url) ORDER BY url;
-- By the site's own macro, as own_reader above: page_details has DuckDB prepare all five.
CREATE OR REPLACE MACRO own_details(p_source) AS MAP {'apartmentlist': 'apartmentlist_details', 'rentable': 'rentable_details', 'xome': 'xome_details',
  'coldwellbanker': 'coldwellbanker_details', 'fsbo': 'fsbo_details'}[p_source];
-- What a saved page says, in place of what was read from that address before. Both steps or neither.
CREATE OR REPLACE ROUTE fetch_land_details POST '/land_details' GROUP fetch BODY TYPE '{"source":"VARCHAR","url":"VARCHAR","file":"VARCHAR"}' AS
SELECT unnest(from_json(answered(quackapi_selfdispatch(concat('BEGIN; DELETE FROM details WHERE source_url = ', quoted($body.url),
  '; INSERT INTO details BY NAME SELECT *, ', quoted($body.url), ' AS source_url FROM ', own_details($body.source), '(', quoted($body.file),
  '); COMMIT; SELECT coalesce(sum(len(plans)), 0)::INTEGER AS plans, count(coalesce(latitude::VARCHAR, address))::INTEGER AS placed FROM details',
  ' WHERE source_url = ', quoted($body.url)))), '[{"plans":"INTEGER","placed":"INTEGER"}]'), recursive := true);

---- where homes are, for a site that does not say

-- What the home records already place; then the addresses of one page that the Census Bureau still has to be asked about.
CREATE OR REPLACE ROUTE fetch_place_by_records POST '/place_by_records' GROUP fetch AS INSERT INTO geocodes BY NAME FROM placed_by_records RETURNING asked;
CREATE OR REPLACE ROUTE fetch_lost POST '/lost' GROUP fetch BODY TYPE '{"url":"VARCHAR"}' AS
SELECT DISTINCT geocode_key(address, city, state, zip_code) AS asked FROM listings WHERE page = $body.url AND address IS NOT NULL AND city IS NOT NULL
  AND latitude IS NULL
  AND replace(geocode_key(address, city, state, zip_code), '"', '') NOT IN (SELECT replace(asked, '"', '') FROM geocodes WHERE asked IS NOT NULL
    AND placed_by IS DISTINCT FROM 'records') ORDER BY 1;

-- Takes the addresses nobody has placed or is asking about, at most so many, into a file for the Census Bureau. What is taken stands in
-- geocodes without a time until its answer replaces it. Called one at a time, so that no address is taken twice. What a request that failed
-- was asking about may be taken again after ten minutes, as long as a failed task waits: the tasks already in line would only wait for it too.
CREATE OR REPLACE ROUTE fetch_take POST '/take' GROUP fetch BODY TYPE '{"file":"VARCHAR","most":"INTEGER"}' AS
SELECT unnest(from_json(answered(
  quackapi_selfdispatch(concat(
  'BEGIN; DELETE FROM geocodes WHERE placed_by = ''no answer'' AND looked_up_at <= now() - INTERVAL 10 MINUTES;
  INSERT INTO geocodes BY NAME FROM placed_by_records;
  CREATE TEMP TABLE taken AS FROM lost_addresses ORDER BY asked LIMIT ', $body.most, ';
  COPY (SELECT replace(asked, ''"'', '''') AS asked, replace(coalesce(street, ''''), ''"'', '''') AS street,
      replace(coalesce(city, ''''), ''"'', '''') AS city, state, coalesce(zip_code, '''') AS zip_code FROM taken) TO ', quoted($body.file),
      ' (FORMAT csv, HEADER false, FORCE_QUOTE *);
  INSERT INTO geocodes (asked) SELECT asked FROM taken; COMMIT; SELECT asked FROM taken ORDER BY 1'))), '[{"asked":"VARCHAR"}]'), recursive := true);
-- Two statements, so that nothing is held in memory while the Bureau thinks.
CREATE OR REPLACE ROUTE fetch_locate POST '/locate' GROUP fetch BODY TYPE '{"file":"VARCHAR"}' AS
SELECT answered(quackapi_selfdispatch(concat('FROM census_asked(', quoted($body.file), '); INSERT INTO geocodes BY NAME FROM placed_addresses(',
  quoted(concat($body.file, '.answer')), ') RETURNING asked'))) AS placed;
CREATE OR REPLACE ROUTE fetch_give_back POST '/give_back' GROUP fetch BODY TYPE '{"asked":["VARCHAR"]}' AS DELETE FROM geocodes WHERE looked_up_at IS NULL
  AND list_contains($body.asked, asked) RETURNING asked;
CREATE OR REPLACE ROUTE fetch_no_answer POST '/no_answer' GROUP fetch BODY TYPE '{"asked":["VARCHAR"]}' AS UPDATE geocodes SET looked_up_at = now(),
  placed_by = 'no answer' WHERE looked_up_at IS NULL AND list_contains($body.asked, asked) RETURNING asked;

---- the home records of one ZIP code: one small file, kept as published, then transformed

CREATE OR REPLACE ROUTE fetch_records POST '/records' GROUP fetch BODY TYPE '{"from":"VARCHAR","file":"VARCHAR"}' AS
SELECT answered(quackapi_selfdispatch(concat('COPY (FROM read_parquet(', quoted($body.from), ', hive_partitioning = false)) TO ', quoted($body.file),
  ' (FORMAT parquet, COMPRESSION zstd, USE_TMP_FILE true)'))) AS saved;
CREATE OR REPLACE ROUTE fetch_land_records POST '/land_records' GROUP fetch BODY TYPE '{"zip_code":"VARCHAR","file":"VARCHAR"}' AS
SELECT answered(quackapi_selfdispatch(concat('BEGIN; DELETE FROM records WHERE zip_code = ', quoted($body.zip_code),
  '; INSERT INTO records BY NAME FROM record_rows(', quoted($body.file), '); DELETE FROM record_zips WHERE zip_code = ', quoted($body.zip_code),
  '; INSERT INTO record_zips BY NAME FROM zips_recorded(', quoted($body.zip_code), '); COMMIT; SELECT 1 AS landed'))) AS landed;

---- for whoever looks after it (plugin/test/speed.mts): how long each source took, and what went wrong most

CREATE OR REPLACE ROUTE fetch_times GET '/times' GROUP fetch AS
SELECT source, split_part(task, '|', 1) AS kind, count(task)::INTEGER AS tasks, count(task) FILTER (state = 'failed')::INTEGER AS failed,
  median(date_diff('millisecond', asked_at, started_at))::INTEGER AS wait_ms, median(date_diff('millisecond', started_at, finished_at))::INTEGER AS usual_ms,
  max(date_diff('millisecond', started_at, finished_at))::INTEGER AS longest_ms,
  max(date_diff('millisecond', (SELECT min(asked_at) FROM fetch_tasks), finished_at))::INTEGER AS last_landed_ms FROM fetch_tasks GROUP BY ALL ORDER BY source,
  kind;
CREATE OR REPLACE ROUTE fetch_errors GET '/errors' GROUP fetch AS
SELECT source, left(error, 90) AS error, count(task)::INTEGER AS n FROM fetch_tasks WHERE state = 'failed' GROUP BY ALL ORDER BY n DESC LIMIT 5;
