-- The control table: every piece of fetching is one small row here, and nothing is fetched any other way.
-- plugin/src/plan.ts says which rows a question needs, plugin/src/runner.ts runs them, all at the same time.
-- Goes online for nothing itself.

-- at_once: the most requests open to one source at the same moment, so that a burst cannot open hundreds. Not a queue:
-- everything starts at once up to that number. The Census Bureau's is low so that requests are full: each takes every address still without
-- a place, so what lands while two are under way goes together in the next, and a task that finds nothing left ends at once. pages: the most pages of one reading. A question's own filters are what keeps
-- a reading short (db/sources/filters.sql); this is only a safety bound, and the answer says so when it is reached.
CREATE TABLE IF NOT EXISTS fetch_sources (source VARCHAR PRIMARY KEY, at_once INTEGER NOT NULL, pages INTEGER,
  fresh_for INTERVAL NOT NULL, retry_after_failure INTERVAL NOT NULL,
  closed_until TIMESTAMPTZ, closed_because VARCHAR);  -- the source refused us: it is asked for nothing until then
CREATE OR REPLACE VIEW source_list AS
SELECT unnest([
  {'source': 'apartmentlist', 'at_once': 8, 'pages': 40, 'fresh_for': INTERVAL 1 DAY, 'retry_after_failure': INTERVAL 10 MINUTES},
  {'source': 'rentable', 'at_once': 8, 'pages': 40, 'fresh_for': INTERVAL 1 DAY, 'retry_after_failure': INTERVAL 10 MINUTES},
  {'source': 'xome', 'at_once': 4, 'pages': 40, 'fresh_for': INTERVAL 1 DAY, 'retry_after_failure': INTERVAL 10 MINUTES}, -- did not answer 6 of 20 pages with 8 open
  {'source': 'coldwellbanker', 'at_once': 4, 'pages': 40, 'fresh_for': INTERVAL 1 DAY, 'retry_after_failure': INTERVAL 10 MINUTES}, -- answered 502 to some pages with 7 or 8 open, to none with 6 or fewer
  {'source': 'fsbo', 'at_once': 8, 'pages': 1, 'fresh_for': INTERVAL 1 DAY, 'retry_after_failure': INTERVAL 10 MINUTES},
  {'source': 'realestatedataset', 'at_once': 32, 'pages': NULL, 'fresh_for': INTERVAL 30 DAYS, 'retry_after_failure': INTERVAL 10 MINUTES}, -- one file per ZIP code, published to be downloaded
  {'source': 'census', 'at_once': 2, 'pages': NULL, 'fresh_for': INTERVAL 30 DAYS, 'retry_after_failure': INTERVAL 10 MINUTES}], recursive := true);
INSERT INTO fetch_sources BY NAME FROM source_list
ON CONFLICT (source) DO UPDATE SET at_once = excluded.at_once, pages = excluded.pages, fresh_for = excluded.fresh_for, retry_after_failure = excluded.retry_after_failure;

CREATE SEQUENCE IF NOT EXISTS landings;
CREATE TABLE IF NOT EXISTS fetch_tasks (
  task VARCHAR PRIMARY KEY,   -- what is fetched, spelled one way: 'page|<url>', 'zip|78704', 'locate|<checksum>'
  source VARCHAR NOT NULL,    -- a row of fetch_sources
  area VARCHAR,               -- the reading it belongs to, as db/sources/pages.sql names it; NULL for what any search may share
  label VARCHAR NOT NULL,     -- what a person is told is still loading
  detail JSON NOT NULL,       -- what the worker needs
  place INTEGER NOT NULL,     -- its turn within the search that asked, so that two searches share a ceiling evenly
  state VARCHAR NOT NULL CHECK (state IN ('due', 'running', 'done', 'failed')),
  asked_at TIMESTAMPTZ NOT NULL, started_at TIMESTAMPTZ, finished_at TIMESTAMPTZ,
  landed BIGINT,              -- counts up with every task that ends: "what is new since 41"
  due_again TIMESTAMPTZ,      -- before this, asking for the task again fetches nothing
  error VARCHAR);

-- A source taken off the list is forgotten, with whatever was still to be asked of it: a database made before then may have both.
DELETE FROM fetch_tasks WHERE source NOT IN (SELECT source FROM source_list);
DELETE FROM fetch_sources WHERE source NOT IN (SELECT source FROM source_list);
DELETE FROM fetch_tasks WHERE len(string_split(area, '|')) = 3;  -- from before a reading had a name of its own: read again when next asked for

-- A task that was running when the server stopped was never finished. If its source has refused us since, it is not asked again
-- until the source opens: it fails now, with the reason.
UPDATE fetch_tasks SET state = 'due', started_at = NULL WHERE state = 'running';
UPDATE fetch_tasks t SET state = 'failed', finished_at = now(), landed = nextval('landings'), error = s.closed_because, due_again = s.closed_until
FROM fetch_sources s WHERE s.source = t.source AND t.state = 'due' AND s.closed_until > now();

-- Everything that is due, up to each source's ceiling.
CREATE OR REPLACE VIEW tasks_to_start AS
SELECT t.task FROM fetch_tasks t JOIN fetch_sources s USING (source)
LEFT JOIN (SELECT source, count(*) AS n FROM fetch_tasks WHERE state = 'running' GROUP BY source) r USING (source)
WHERE t.state = 'due' AND NOT coalesce(s.closed_until > now(), false)  -- a source that refused us is asked for nothing
QUALIFY row_number() OVER (PARTITION BY t.source ORDER BY t.place, t.asked_at, t.task) <= s.at_once - coalesce(r.n, 0);
