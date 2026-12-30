-- What each Quack API process tells of itself, for plugin/src/quack.ts to log. Needs db/routes/plugin.sql.

-- DuckDB's own view of itself, in one row: what its memory is used for and how much of that is on disk (duckdb_memory), what each connection's
-- statement has taken (duckdb_live_query_metrics), and the tables kept in memory. Asked at each new height of the memory and when a question
-- ran out of it: about 20 ms.
CREATE OR REPLACE GROUP server WITH (prefix='/server', auth=plugin);
CREATE OR REPLACE ROUTE server_monitor GET '/monitor' GROUP server AS
WITH uses AS (
  SELECT tag, round(memory_usage_bytes / 1e6)::INTEGER AS mb, round(temporary_storage_bytes / 1e6)::INTEGER AS on_disk_mb FROM duckdb_memory()
), statements AS (
  SELECT connection_id::INTEGER AS connection, round(sum(metric_value::DOUBLE) FILTER (metric_name = 'system.total_memory_allocated') / 1e6)::INTEGER AS mb,
    round(sum(metric_value::DOUBLE) FILTER (metric_name = 'system.total_bytes_spilled') / 1e6)::INTEGER AS on_disk_mb
  FROM duckdb_live_query_metrics() WHERE metric_name IN ('system.total_memory_allocated', 'system.total_bytes_spilled') GROUP BY connection_id
), kept AS (
  SELECT count(table_name)::INTEGER AS tables, coalesce(sum(estimated_size), 0)::INTEGER AS table_rows FROM duckdb_tables() WHERE database_name = 'merged'
), used AS (SELECT list({'tag': tag, 'mb': mb, 'on_disk_mb': on_disk_mb} ORDER BY mb DESC, tag) AS used_for FROM uses WHERE mb + on_disk_mb > 0
), taken AS (SELECT list({'connection': connection, 'mb': mb, 'on_disk_mb': on_disk_mb} ORDER BY mb DESC, connection) AS statements
  FROM statements WHERE mb + on_disk_mb > 0)
SELECT used_for, statements, tables, table_rows, connections FROM used CROSS JOIN taken CROSS JOIN kept
  CROSS JOIN (SELECT count::INTEGER AS connections FROM duckdb_connection_count());
-- Read while the process is being set up: the map's may not look at the extensions' folder later.
CREATE OR REPLACE TABLE quackapi_loaded AS SELECT extension_version FROM duckdb_extensions() WHERE extension_name = 'quackapi';
-- How it is set, told once at each start, so that a change of a setting can be seen beside what it did.
CREATE OR REPLACE ROUTE server_settings GET '/settings' GROUP server AS
WITH set_to AS (
  SELECT list(concat(name, ' ', value) ORDER BY name) AS settings FROM duckdb_settings()
  WHERE name IN ('threads', 'async_threads', 'memory_limit', 'operator_memory_limit', 'temp_directory', 'max_temp_directory_size', 'preserve_insertion_order',
    'enable_external_file_cache', 'parquet_metadata_cache', 'checkpoint_threshold', 'write_buffer_row_group_count', 'allocator_flush_threshold',
    'allocator_background_threads', 'enabled_log_types')
)
SELECT version() AS duckdb, extension_version AS quackapi, settings FROM quackapi_loaded CROSS JOIN set_to;
