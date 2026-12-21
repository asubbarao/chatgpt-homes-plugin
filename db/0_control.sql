-- The control table: every piece of fetching is one small row here, and nothing is fetched any other way.
-- A search adds rows only for what it needs (plugin/src/loader.ts); workers take them a few at a time.
-- So no run is ever large, a restart carries on where it stopped, and this table says what was
-- fetched, when, how long it took and what failed. Goes online for nothing itself.

-- How hard each source may be asked, how long its answer stays fresh, and how soon a failure may be tried again.
CREATE TABLE IF NOT EXISTS fetch_sources (source VARCHAR PRIMARY KEY, at_once INTEGER NOT NULL, pause_ms INTEGER NOT NULL,
  fresh_for INTERVAL NOT NULL, retry_after_failure INTERVAL NOT NULL);
INSERT OR REPLACE INTO fetch_sources VALUES
  ('zumper', 1, 2000, INTERVAL 24 HOURS, INTERVAL 24 HOURS), -- a listing site: one request at a time, and a refusal is not argued with today
  ('apartmentlist', 1, 2000, INTERVAL 24 HOURS, INTERVAL 24 HOURS),
  ('realestatedataset', 8, 0, INTERVAL 7 DAYS, INTERVAL 10 MINUTES), -- small files, published to be downloaded
  ('map', 2, 0, INTERVAL 7 DAYS, INTERVAL 10 MINUTES); -- Overture places and the Census address lookup

CREATE TABLE IF NOT EXISTS fetch_tasks (
  task VARCHAR PRIMARY KEY,   -- what is fetched, spelled one way: 'page|<url>', 'records|zip=78704', 'records|city=austin|TX', 'map|austin|TX'
  source VARCHAR NOT NULL,    -- a row of fetch_sources
  label VARCHAR NOT NULL,     -- what a person is told is still loading
  detail JSON NOT NULL,       -- what the worker needs: url, city, state, kind, zip_code
  priority INTEGER NOT NULL,  -- 1: a search is waiting for it; 2: more of the same, for while the person reads
  state VARCHAR NOT NULL CHECK (state IN ('due', 'running', 'done', 'failed')),
  asked_at TIMESTAMPTZ NOT NULL, started_at TIMESTAMPTZ, finished_at TIMESTAMPTZ, seconds DOUBLE,
  due_again TIMESTAMPTZ,      -- before this, asking for the task again fetches nothing
  error VARCHAR);

-- A task that was running when the server stopped was never finished.
UPDATE fetch_tasks SET state = 'due', started_at = NULL WHERE state = 'running';

-- The next tasks a source may start now: most urgent first, never more at once than the source allows.
CREATE OR REPLACE VIEW tasks_to_start AS
SELECT t.task, t.source, t.detail, s.pause_ms
FROM fetch_tasks t JOIN fetch_sources s USING (source)
WHERE t.state = 'due'
QUALIFY row_number() OVER (PARTITION BY t.source ORDER BY t.priority, t.asked_at, t.task)
        <= s.at_once - (SELECT count(*) FROM fetch_tasks r WHERE r.source = t.source AND r.state = 'running');
