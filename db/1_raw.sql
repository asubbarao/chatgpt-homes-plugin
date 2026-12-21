-- Layer 1, raw: every response we ever got, exactly as it arrived, in Parquet files split by site and day:
--   data/raw/source=zumper/day=2026-12-21/page_<id>.parquet
-- Nothing here is parsed or changed. Only save_page goes online. Needs db/web.sql; run from the repo folder.

-- An empty marker file, so the view below works before the first page is saved.
COPY (SELECT 'none' AS source, DATE '1970-01-01' AS day, NULL::VARCHAR AS url, NULL::VARCHAR AS city, NULL::VARCHAR AS state,
             NULL::VARCHAR AS kind, NULL::TIMESTAMPTZ AS fetched_at, NULL::INTEGER AS status, NULL::VARCHAR AS final_url,
             NULL::VARCHAR AS content_type, NULL::VARCHAR AS headers, NULL::VARCHAR AS body)
TO 'data/raw' (FORMAT parquet, PARTITION_BY (source, day), OVERWRITE_OR_IGNORE);

CREATE OR REPLACE VIEW raw_pages AS
FROM read_parquet('data/raw/*/*/*.parquet', hive_partitioning = true, hive_types = {'source': VARCHAR, 'day': DATE}, union_by_name = true)
WHERE source <> 'none';

-- What the site files in db/sources/ parse: the newest good copy of each page from today or yesterday.
-- To try a changed site file on older pages, widen the day filter; no request is made either way.
CREATE OR REPLACE VIEW recent_pages AS
FROM raw_pages WHERE day >= current_date - 2 AND status = 200
QUALIFY row_number() OVER (PARTITION BY url ORDER BY fetched_at DESC) = 1;

CREATE OR REPLACE MACRO sql_text(s) AS coalesce(concat('''', replace(s, '''', ''''''), ''''), 'NULL');

-- Fetch one page and save it. Returns {status, error}: 200 and NULL when the page was saved.
CREATE OR REPLACE MACRO save_page(p_source, p_url, p_city, p_state, p_kind) AS dispatch(concat(
  'COPY (SELECT ', sql_text(p_source), ' AS source, current_date AS day, ', sql_text(p_url), ' AS url, ', sql_text(p_city), ' AS city, ',
  sql_text(p_state), ' AS state, ', sql_text(p_kind), ' AS kind, now() AS fetched_at, status, url AS final_url, content_type, ',
  'headers::VARCHAR AS headers, body FROM web_fetch(', sql_text(p_url), ')) ',
  'TO ''data/raw'' (FORMAT parquet, PARTITION_BY (source, day), APPEND, FILENAME_PATTERN ''page_{uuid}'')'));
