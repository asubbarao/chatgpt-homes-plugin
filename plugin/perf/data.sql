-- Are the homes that the speed tests measure sound, before and after the merge? With dqtest, DuckDB's extension for data tests: each
-- row of dq_tests is a check, dq_run_tests runs them. Needs perf/load.sql.
INSTALL dqtest FROM community; LOAD dqtest;
CALL dq_init();
CREATE TABLE merged_homes AS FROM homes_merged([{'city': 'Austin', 'state': 'TX', 'zip_code': NULL}, {'city': 'Tulsa', 'state': 'OK', 'zip_code': NULL}]::STRUCT(city VARCHAR, state VARCHAR, zip_code VARCHAR)[]);
CREATE TABLE map_zips AS SELECT zip_code FROM static_zips;

INSERT INTO dq_tests (test_name, table_name, column_name, test_type, test_params)
SELECT unnest([
  {'test_name': 'a listing lands once', 'table_name': 'listings', 'column_name': 'home_id', 'test_type': 'unique', 'test_params': NULL},
  {'test_name': 'a home record lands once', 'table_name': 'records', 'column_name': 'record_id', 'test_type': 'unique', 'test_params': NULL},
  {'test_name': 'an address is placed once', 'table_name': 'geocodes', 'column_name': 'asked', 'test_type': 'unique', 'test_params': NULL},
  {'test_name': 'a merged home stands once', 'table_name': 'merged_homes', 'column_name': 'home_id', 'test_type': 'unique', 'test_params': NULL},
  {'test_name': 'a merged home has its place', 'table_name': 'merged_homes', 'column_name': 'place_id', 'test_type': 'not_null', 'test_params': NULL},
  {'test_name': 'a record has its address key', 'table_name': 'records', 'column_name': 'address_key', 'test_type': 'not_null', 'test_params': NULL},
  {'test_name': 'a listing is for rent or for sale', 'table_name': 'listings', 'column_name': 'status', 'test_type': 'accepted_values', 'test_params': '{"values": ["for_rent", "for_sale"]}'},
  {'test_name': 'a price is one', 'table_name': 'listings', 'column_name': 'price_usd', 'test_type': 'range', 'test_params': '{"min": 300, "max": 5000000}'},
  {'test_name': 'a home stands in a ZIP code of the map', 'table_name': 'listings', 'column_name': 'zip_code', 'test_type': 'relationship', 'test_params': '{"to_table": "map_zips", "to_column": "zip_code"}'},
  {'test_name': 'no listing went missing', 'table_name': 'listings', 'column_name': NULL, 'test_type': 'row_count', 'test_params': '{"min": 24000, "max": 24000}'},
  {'test_name': 'no home record went missing', 'table_name': 'records', 'column_name': NULL, 'test_type': 'row_count', 'test_params': '{"min": 319000, "max": 320000}'},
  {'test_name': 'the records are found by ZIP code', 'table_name': 'record_zips', 'column_name': NULL, 'test_type': 'row_count', 'test_params': '{"min": 100, "max": 2000}'},
  {'test_name': 'no merged home went missing', 'table_name': 'merged_homes', 'column_name': NULL, 'test_type': 'row_count', 'test_params': '{"min": 150000, "max": 187000}'}
], recursive := true);
CALL dq_run_tests(table_name := '', tag := '', test_id := '');

-- A check that did not run counts as failed.
CREATE TABLE measures AS
SELECT 'data' AS budget, t.test_name AS subject, CASE WHEN lower(r.status) IN ('pass', 'passed') THEN 0 ELSE greatest(coalesce(r.rows_failed, 1), 1) END::DOUBLE AS amount, NULL AS step,
       concat_ws('; ', r.status, r.error_message, r.failed_sample) AS seen
FROM dq_tests t LEFT JOIN dq_test_results r ON r.test_id = t.test_id;
