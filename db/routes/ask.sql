-- The one route that runs SQL somebody else wrote: a question ChatGPT puts to the map itself. It is served only by the map's
-- own process (db/serve_map.sql), which holds no homes, can open no file but the map's.

-- Why a text may not be run, or no reason. DuckDB's own parser reads it: it must be one SELECT. A SELECT can still call a
-- function that acts (quackapi_selfdispatch runs any SQL, quackapi_stop ends the server), or hide one in a text that query()
-- or json_execute_serialized_sql() runs, so those are refused by name wherever they stand in the parsed question.
CREATE OR REPLACE MACRO question_problem(p_sql) AS (
  SELECT CASE
    WHEN starts_with(q->>'error_message', 'Only SELECT') THEN 'Only a SELECT is allowed here.'
    WHEN q->>'error_message' IS NOT NULL THEN concat('That is not SQL DuckDB can read: ', q->>'error_message')
    WHEN json_array_length(q->'statements') <> 1 THEN 'Ask one SELECT at a time.'
    WHEN len(list_filter(q->>'$..function_name', lambda f: regexp_full_match(lower(f), 'quack.*|query|query_table|json_execute.*'))) > 0
      THEN 'That function is not available here.'
  END FROM (SELECT json_serialize_sql(p_sql::VARCHAR)::JSON AS q));

-- Wrapped, so that the limit is ours whatever the question says; the line break keeps the bracket out of a comment it may end
-- in. How long it may take and how large its answer may be are the server's own limits: 504 and 507 in status.
CREATE OR REPLACE ROUTE map_ask POST '/ask' GROUP map PARAM sql VARCHAR MIN_LENGTH 1 MAX_LENGTH 4000 PARAM most INTEGER DEFAULT 200 GE 1 LE 200 AS
WITH asked AS MATERIALIZED (SELECT question_problem($sql::VARCHAR) AS problem),
ran AS MATERIALIZED (
  SELECT problem, CASE WHEN problem IS NULL
    THEN quackapi_selfdispatch(concat('SELECT * FROM (', regexp_replace(trim($sql::VARCHAR), ';\s*$', ''), chr(10), ') LIMIT ', $most::INTEGER + 1)) END AS r
    FROM asked
)
SELECT problem, r.status AS status, r.body AS body, r.error AS error, list_transform(r.columns, lambda c: {'name': c.name, 'type': c.type::VARCHAR}) AS columns
  FROM ran;
