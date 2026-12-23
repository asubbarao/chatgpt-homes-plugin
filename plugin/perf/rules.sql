-- The SQL rules of duckstack (skills/self-dispatch/RULES.md and hooks/hook.sql in asubbarao/duckstack), asked of the tree DuckDB
-- makes of every query. Reads `texts` (perf/texts.ts). Leaves `rule_breaks`, and `measures`: how often a file breaks a rule.
CREATE OR REPLACE TABLE queries AS
WITH read_texts AS (
  SELECT file, line, head, list_transform(queries, lambda query: json_serialize_sql(query, skip_null := true, skip_empty := true, skip_default := true)) AS trees, queries
  FROM texts
)
SELECT row_number() OVER (ORDER BY file, line) AS query_id, file, line, head, len(queries) > 0 AS holds_query,
       list_filter(trees, lambda tree: tree->>'error' = 'false')[1]->'statements'->0 AS tree
FROM read_texts;

CREATE OR REPLACE TABLE nodes AS
SELECT query_id, file, line, part.key AS role, part.value AS node, part.value->>'type' AS kind, part.value->>'class' AS class, lower(part.value->>'function_name') AS called,
       part.value->'right'->>'type' AS right_side, part.value->>'ref_type' AS join_kind,
       coalesce(part.value->'condition'->'child'->>'class', part.value->'condition'->>'class') AS join_on
FROM queries CROSS JOIN LATERAL json_tree(tree) AS part
WHERE tree IS NOT NULL AND part.type = 'OBJECT';

CREATE OR REPLACE TABLE rule_breaks AS
SELECT file, line, 'or' AS rule, 'either/or is list_has_any on a list column, or IN on a plain one' AS instead FROM nodes WHERE kind = 'CONJUNCTION_OR'
UNION ALL BY NAME
SELECT file, line, 'like' AS rule, 'match a parsed column, not a pattern' AS instead FROM nodes WHERE called IN ('~~', '!~~', '~~*', '!~~*', 'like_escape', 'ilike_escape', 'glob')
UNION ALL BY NAME
SELECT file, line, 'regex' AS rule, 'read the data with a reader made for it; a regular expression is for what people typed' AS instead FROM nodes
WHERE starts_with(called, 'regexp_')  -- making a key of a value's letters and digits is allowed
  AND NOT coalesce(called = 'regexp_replace' AND trim(node->'arguments'->1->'expression'->'literal'->>'text', '[^]') IN ('0-9', 'a-z', 'A-Z', '0-9a-z', 'a-z0-9', '0-9A-Z', 'A-Z0-9', 'a-zA-Z', 'A-Za-z', '0-9a-zA-Z', 'a-zA-Z0-9', 'A-Za-z0-9', '0-9A-Za-z'), false)
UNION ALL BY NAME
SELECT file, line, 'count(*)' AS rule, 'count the key, so that a join that multiplies rows shows' AS instead FROM nodes WHERE called = 'count_star'
UNION ALL BY NAME
SELECT file, line, 'any_value' AS rule, 'arg_min or first with an ORDER BY: the same rows must give the same answer' AS instead FROM nodes WHERE called IN ('any_value', 'arbitrary')
UNION ALL BY NAME
SELECT file, line, 'join of everything' AS rule, 'join on a key: a comma, CROSS JOIN or ON true pairs every row' AS instead FROM nodes
WHERE kind = 'JOIN' AND class IS NULL AND right_side IS DISTINCT FROM 'TABLE_FUNCTION' AND (join_kind = 'CROSS') IS DISTINCT FROM (join_on = 'CONSTANT') AND coalesce(join_kind = 'CROSS', join_on = 'CONSTANT')
UNION ALL BY NAME
SELECT file, line, 'subquery in SELECT' AS rule, 'join it, or aggregate with FILTER' AS instead FROM nodes CROSS JOIN LATERAL unnest((node->'select_list')::JSON[]) AS chosen(item)
WHERE kind = 'SELECT_NODE' AND item->>'class' = 'SUBQUERY' AND item->>'subquery_type' = 'SCALAR'
UNION ALL BY NAME
SELECT file, line, 'recursive' AS rule, 'a list, a range or a fixed number of joins' AS instead FROM nodes WHERE kind = 'RECURSIVE_CTE_NODE'
UNION ALL BY NAME
SELECT file, line, 'LIMIT 1 unordered' AS rule, 'say which row: ORDER BY, or arg_min' AS instead FROM nodes
WHERE list_contains([step->>'type' = 'LIMIT_MODIFIER' AND step->'limit'->'literal'->>'text' = '1' FOR step IN (node->'modifiers')::JSON[]], true)
  AND NOT list_contains([step->>'type' FOR step IN (node->'modifiers')::JSON[]], 'ORDER_MODIFIER')
UNION ALL BY NAME
SELECT file, line, 'materialized' AS rule, 'at most two CTEs of a query are MATERIALIZED' AS instead FROM nodes
WHERE role = 'cte_map' AND len([entry FOR entry IN (node->'map')::JSON[] IF entry->'value'->>'materialized' = 'CTE_MATERIALIZE_ALWAYS']) > 2
UNION ALL BY NAME
SELECT file, line, 'read_text' AS rule, 'read_json or read_csv: they stream, a whole file as one text does not' AS instead FROM nodes WHERE called IN ('read_text', 'read_blob')
UNION ALL BY NAME
SELECT file, line, 'format' AS rule, 'concat, or a template' AS instead FROM nodes WHERE called IN ('printf', 'format')
UNION ALL BY NAME
SELECT file, line, 'temporary table' AS rule, 'CREATE OR REPLACE TABLE, or a CTE' AS instead FROM queries
WHERE list_has_any(string_split(head, ' ')[1:5], ['TEMP', 'TEMPORARY'])
UNION ALL BY NAME
SELECT file, line, 'unread' AS rule, 'DuckDB could not read this as a query, so no rule was asked of it: split it, or mend it' AS instead FROM queries
WHERE holds_query AND tree IS NULL;

CREATE OR REPLACE TABLE measures AS
SELECT 'sql' AS budget, concat(file, ': ', rule) AS subject, count(line)::DOUBLE AS amount, NULL AS step,
       left(concat(max(instead), '. Lines ', string_agg(DISTINCT line, ', ' ORDER BY line)), 700) AS seen
FROM rule_breaks GROUP BY file, rule;
