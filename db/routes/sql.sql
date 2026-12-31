-- The one route that runs SQL somebody else wrote: a question of ChatGPT's own. It is served only by the process of db/serve_sql.sql, which
-- holds no homes and can open no file but the map's and the homes saved for it. Needs db/routes/plugin.sql and db/static/ask.sql.

-- Every table of the map, its columns, what each means and its unit.
CREATE OR REPLACE ROUTE sql_dictionary GET '/dictionary' REQUIRE plugin AS
SELECT table_name, column_name, meaning, unit FROM dictionary ORDER BY table_name, column_name;

-- Why a text may not be run, or no reason. DuckDB's own parser reads it: it must be one SELECT, and so must each of its WITH steps, as DuckDB
-- lets a step insert, update, delete or copy to a file and still calls the whole a SELECT. A SELECT can still call a
-- function that acts (quackapi_selfdispatch runs any SQL, quackapi_stop ends the server), so those are refused by name wherever they
-- stand in the parsed question. What reads a file or runs a text is a table function, and DuckDB has many, some hidden in another (histogram
-- opens whatever it is given): so only those that make rows out of nothing are let through. A table named as a file is one too,
-- however its name is cut up: "data/asked/*"."parquet" is a schema and a table to the parser. A question gets the tables it is
-- given, and must not find the homes saved for somebody else's.
CREATE OR REPLACE MACRO question_problem(p_sql) AS (
  SELECT CASE
    -- a PIVOT that does not list its values is several statements to the parser
    WHEN starts_with(q->>'error_message', 'Only SELECT') AND contains(lower(p_sql), 'pivot')
      THEN 'Only a SELECT is allowed here, and a PIVOT in it has to list its values: PIVOT ... ON column IN (''a'', ''b'').'
    WHEN starts_with(q->>'error_message', 'Only SELECT') THEN 'Only a SELECT is allowed here.'
    WHEN q->>'error_message' IS NOT NULL THEN concat('That is not SQL DuckDB can read: ', q->>'error_message')
    WHEN json_array_length(q->'statements') <> 1 THEN 'Ask one SELECT at a time.'
    WHEN len(list_filter(q->>'$..query_node.type', lambda t: t NOT IN ('SELECT_NODE', 'SET_OPERATION_NODE', 'RECURSIVE_CTE_NODE', 'CTE_NODE'))) > 0
      THEN 'Only a SELECT is allowed here.'
    WHEN len(list_filter(q->>'$..function_name', lambda f: regexp_full_match(lower(f), 'quack.*|write_log'))) > 0 THEN 'That function is not available here.'
    WHEN len(list_filter(q->>'$..function.function_name', lambda f: lower(f) NOT IN ('range', 'generate_series', 'unnest', 'repeat', 'repeat_row'))) > 0
      THEN 'That function is not available here.'
    WHEN len(list_filter(flatten([q->>'$..table_name', q->>'$..schema_name', q->>'$..catalog_name']),
      lambda t: list_has_any(string_split(t, ''), ['/', '.', '\', '*']))) > 0
      THEN 'Files cannot be read here, only tables.'
  END FROM (SELECT json_serialize_sql(p_sql::VARCHAR)::JSON AS q));

-- `homes` names what a search saved (homes_save, db/routes/saved.sql): the question then has a table of that name.
-- Wrapped, so that the limit is ours whatever the question says; the line break keeps the bracket out of a comment it may end
-- in. How long it may take and how large its answer may be are the server's own limits: 504 and 507 in status.
CREATE OR REPLACE ROUTE sql_ask POST '/sql' REQUIRE plugin PARAM sql VARCHAR MIN_LENGTH 1 MAX_LENGTH 4000 PARAM homes VARCHAR DEFAULT ''
  PARAM most INTEGER DEFAULT 200 GE 1 LE 200 AS
WITH asked AS (SELECT question_problem($sql::VARCHAR) AS problem),
ran AS (
  SELECT problem, CASE WHEN problem IS NULL
    THEN quackapi_selfdispatch(concat(CASE WHEN $homes::VARCHAR <> '' THEN concat('WITH homes AS (FROM read_parquet(', quoted(saved_file($homes::VARCHAR)),
      ')) ') END, 'SELECT * FROM (', regexp_replace(trim($sql::VARCHAR), ';\s*$', ''), chr(10), ') LIMIT ', $most::INTEGER + 1)) END AS r
    FROM asked
)
SELECT problem, r.status AS status, r.body AS body, r.error AS error, list_transform(r.columns, lambda c: {'name': c.name, 'type': c.type::VARCHAR}) AS columns
  FROM ran;
