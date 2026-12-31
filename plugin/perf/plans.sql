-- What DuckDB's profiler said of every statement behind a request, as numbers a budget can hold. Reads `profiles`: one row per
-- statement, with DuckDB's own JSON. Leaves `measures`: what kind of limit, on what, how much, and where it was seen.
CREATE OR REPLACE TABLE statements AS
SELECT row_number() OVER (ORDER BY step, path, statement) AS statement_id, step, path, plan,
       (plan->'query'->>'total_intermediate_rows')::BIGINT AS rows_moved,
       ((plan->'system'->>'peak_buffer_memory')::DOUBLE - held) / 1e6 AS megabytes
FROM profiles;

-- One row per operator, with the rows it was given (one number per side of a join) and the rows it made.
CREATE OR REPLACE TABLE operators AS
SELECT statement_id, step, statements.path, tree.path AS spot, tree.value->>'type' AS operator, tree.value->'extra_info' AS info,
       (tree.value->>'intermediate_rows')::BIGINT AS made, (tree.value->>'rows_scanned')::BIGINT AS scanned,
       -- a union counts no rows of its own: what it hands on is what its sides made
       list_transform((tree.value->'children')::JSON[], lambda child: CASE WHEN child->>'type' = 'UNION'
         THEN list_sum(list_transform((child->'children')::JSON[], lambda side: (side->>'intermediate_rows')::BIGINT))
         ELSE (child->>'intermediate_rows')::BIGINT END) AS given,
       list_transform((tree.value->'children')::JSON[], lambda child: child->>'type') AS given_by
FROM statements CROSS JOIN LATERAL json_tree(plan) AS tree
WHERE tree.type = 'OBJECT' AND (tree.value->'extra_info') IS NOT NULL;

CREATE OR REPLACE TABLE measures AS
WITH plan_faults AS (
  -- Every row of one side against every row of the other. One row against many is no fault: that is how a setting is handed around.
  SELECT 'compares every pair' AS fault, path, step, concat(given[1], ' x ', given[2], ' rows ', info->>'Conditions') AS seen
  FROM operators WHERE operator IN ('CROSS_PRODUCT', 'NESTED_LOOP_JOIN', 'BLOCKWISE_NL_JOIN', 'PIECEWISE_MERGE_JOIN', 'IE_JOIN', 'POSITIONAL_JOIN')
    AND list_min(given) > 1 AND list_product(given) >= 1e6
  UNION ALL BY NAME
  -- A join that makes many more rows than it was given: the key is too coarse, or a side still holds repeats.
  SELECT 'join explodes' AS fault, path, step, concat(given[1], ' and ', given[2], ' rows become ', made, ' ', info->>'Conditions') AS seen
  FROM operators WHERE len(given) = 2 AND ends_with(operator, 'JOIN') AND made >= 1e5 AND made > 5 * list_max(given)
  UNION ALL BY NAME
  -- Rows read and carried to a join that throws four of five away: that condition belongs in the scan. A filter right above a scan
  -- costs less, so it has to waste half a million rows.
  SELECT 'filters too late' AS fault, path, step, concat(list_max(given), ' rows arrive, ', made, ' stay ', coalesce(info->>'Conditions', info->>'Expression')) AS seen
  FROM operators WHERE list_max(given) >= CASE operator WHEN 'FILTER' THEN 5e5 ELSE 1e5 END AND made < 0.2 * list_max(given)
    AND CASE operator WHEN 'HASH_JOIN' THEN info->>'Join Type' IN ('INNER', 'SEMI', 'RIGHT_SEMI') WHEN 'FILTER' THEN given_by[1] = 'TABLE_SCAN' ELSE false END
  UNION ALL BY NAME
  SELECT 'reads a table again' AS fault, path, step, concat(count(spot), ' times ', max(scanned), ' rows of ', source_table) AS seen
  FROM (SELECT *, coalesce(info->>'Table', info->>'Filename(s)') AS source_table FROM operators WHERE scanned >= 1e5)
  WHERE source_table IS NOT NULL GROUP BY statement_id, path, step, source_table HAVING count(spot) > 1
), faults AS (  -- one fault of a route is met in several steps: the worst step stands for it
  SELECT fault, path, step, count(seen) AS times, string_agg(seen, chr(10) ORDER BY seen) AS seen FROM plan_faults GROUP BY fault, path, step
)
SELECT 'plans' AS budget, concat(path, ': ', fault) AS subject, max(times)::DOUBLE AS amount, arg_max(step, times) AS step, left(arg_max(seen, times), 700) AS seen FROM faults GROUP BY path, fault
UNION ALL BY NAME
SELECT 'rows' AS budget, path AS subject, max(rows_moved)::DOUBLE AS amount, arg_max(step, rows_moved) AS step, NULL AS seen FROM statements GROUP BY path
UNION ALL BY NAME
SELECT 'megabytes' AS budget, path AS subject, max(megabytes) AS amount, arg_max(step, megabytes) AS step, NULL AS seen FROM statements GROUP BY path;
