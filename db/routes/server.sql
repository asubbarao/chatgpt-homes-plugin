-- What each Quack API process tells of itself, for plugin/src/quack.ts to log. Needs db/routes/plugin.sql.
CREATE OR REPLACE GROUP server WITH (prefix='/server', auth=plugin);

-- DuckDB's own view of its memory, a row for each thing that has some: a use of it (duckdb_memory), the statement a connection runs or ran last
-- (duckdb_live_query_metrics), and the tables kept in memory with their rows. Asked at each new height of the memory and when a question ran
-- out of it: about 20 ms.
CREATE OR REPLACE ROUTE server_monitor GET '/monitor' GROUP server AS
WITH taken AS (
  SELECT 'use' AS what, tag AS name, memory_usage_bytes AS bytes, temporary_storage_bytes AS on_disk_bytes FROM duckdb_memory()
  UNION ALL BY NAME
  SELECT 'statement' AS what, connection_id::VARCHAR AS name, sum(metric_value::DOUBLE) FILTER (metric_name = 'system.total_memory_allocated') AS bytes,
    sum(metric_value::DOUBLE) FILTER (metric_name = 'system.total_bytes_spilled') AS on_disk_bytes
  FROM duckdb_live_query_metrics() WHERE metric_name IN ('system.total_memory_allocated', 'system.total_bytes_spilled') GROUP BY connection_id
)
SELECT what, name, round(bytes / 1e6)::INTEGER AS mb, round(on_disk_bytes / 1e6)::INTEGER AS on_disk_mb, NULL::INTEGER AS table_rows
FROM taken WHERE bytes + on_disk_bytes >= 5e5
UNION ALL BY NAME
SELECT 'kept table' AS what, table_name AS name, estimated_size::INTEGER AS table_rows FROM duckdb_tables() WHERE database_name = 'merged'
ORDER BY what, mb DESC, name;

-- Read while the process is being set up: the one for ChatGPT's SQL may not look at the extensions' folder later.
CREATE OR REPLACE TABLE quackapi_loaded AS SELECT extension_version FROM duckdb_extensions() WHERE extension_name = 'quackapi';
-- The versions and how it is set, told once at each start, so that a change of a setting can be seen beside what it did.
CREATE OR REPLACE ROUTE server_settings GET '/settings' GROUP server AS
SELECT 'duckdb' AS name, version() AS value
UNION ALL BY NAME
SELECT 'quackapi' AS name, extension_version AS value FROM quackapi_loaded
UNION ALL BY NAME
SELECT name, value FROM duckdb_settings()
WHERE name IN ('threads', 'async_threads', 'memory_limit', 'operator_memory_limit', 'temp_directory', 'max_temp_directory_size', 'preserve_insertion_order',
  'enable_external_file_cache', 'parquet_metadata_cache', 'checkpoint_threshold', 'write_buffer_row_group_count', 'allocator_flush_threshold',
  'allocator_background_threads', 'enabled_log_types')
ORDER BY name;
