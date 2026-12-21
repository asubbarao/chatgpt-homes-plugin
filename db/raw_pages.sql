-- Every response we ever got, kept as is. Adapters read this table; only the save_page macro goes online.
-- Needs db/setup.sql and db/web.sql.
CREATE TABLE IF NOT EXISTS raw_pages (
  source VARCHAR, url VARCHAR, city VARCHAR, state VARCHAR,
  kind VARCHAR,              -- 'rent', 'sale' or 'robots'
  fetched_at TIMESTAMPTZ, status INTEGER, final_url VARCHAR, content_type VARCHAR, headers JSON, body VARCHAR);

CREATE OR REPLACE MACRO sql_text(s) AS coalesce(concat('''', replace(s, '''', ''''''), ''''), 'NULL');

-- Fetch one page and save it. Returns {status, error}: 200 and NULL when the row was saved.
CREATE OR REPLACE MACRO save_page(p_source, p_url, p_city, p_state, p_kind) AS dispatch(concat(
  'INSERT INTO raw_pages SELECT ', sql_text(p_source), ', ', sql_text(p_url), ', ', sql_text(p_city), ', ', sql_text(p_state), ', ', sql_text(p_kind),
  ', now(), status, url, content_type, headers, body FROM web_fetch(', sql_text(p_url), ')'));
