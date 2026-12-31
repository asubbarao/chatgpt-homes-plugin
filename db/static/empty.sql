-- The map without a row in it: the same files and columns, so that a new image can start both of its databases while it is built (Dockerfile),
-- where the real map is not. Run again when a column of the map changes; plugin/test/static.test.ts says when that is.
--   mkdir -p db/static/empty/ask db/static/empty/us && duckdb -bail -c '.read db/static/empty.sql'
COPY (FROM read_parquet('db/static/data/ask/alike.parquet', hive_partitioning = false) LIMIT 0) TO 'db/static/empty/ask/alike.parquet' (FORMAT parquet);
COPY (FROM read_parquet('db/static/data/ask/areas.parquet', hive_partitioning = false) LIMIT 0) TO 'db/static/empty/ask/areas.parquet' (FORMAT parquet);
COPY (FROM read_parquet('db/static/data/ask/dictionary.parquet', hive_partitioning = false) LIMIT 0) TO 'db/static/empty/ask/dictionary.parquet' (
  FORMAT parquet);
COPY (FROM read_parquet('db/static/data/ask/drive_times.parquet', hive_partitioning = false) LIMIT 0) TO 'db/static/empty/ask/drive_times.parquet' (
  FORMAT parquet);
COPY (FROM read_parquet('db/static/data/ask/nearby.parquet', hive_partitioning = false) LIMIT 0) TO 'db/static/empty/ask/nearby.parquet' (FORMAT parquet);
COPY (FROM read_parquet('db/static/data/ask/neighborhoods.parquet', hive_partitioning = false) LIMIT 0) TO 'db/static/empty/ask/neighborhoods.parquet' (
  FORMAT parquet);
COPY (FROM read_parquet('db/static/data/ask/places.parquet', hive_partitioning = false) LIMIT 0) TO 'db/static/empty/ask/places.parquet' (FORMAT parquet);
COPY (FROM read_parquet('db/static/data/ask/ranges.parquet', hive_partitioning = false) LIMIT 0) TO 'db/static/empty/ask/ranges.parquet' (FORMAT parquet);
COPY (FROM read_parquet('db/static/data/ask/ranks.parquet', hive_partitioning = false) LIMIT 0) TO 'db/static/empty/ask/ranks.parquet' (FORMAT parquet);
COPY (FROM read_parquet('db/static/data/ask/tags.parquet', hive_partitioning = false) LIMIT 0) TO 'db/static/empty/ask/tags.parquet' (FORMAT parquet);
COPY (FROM read_parquet('db/static/data/us/areas.parquet') LIMIT 0) TO 'db/static/empty/us/areas.parquet' (FORMAT parquet);
COPY (FROM read_parquet('db/static/data/us/outlines.parquet') LIMIT 0) TO 'db/static/empty/us/outlines.parquet' (FORMAT parquet);
