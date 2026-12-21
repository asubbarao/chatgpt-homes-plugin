-- Layer 1, raw, for sources that hand us rows instead of pages. Goes online for nothing itself.
-- Sources that hand us rows instead of pages land here, one row per record, whole: `fact` keeps every
-- field the source gave, whatever its shape. A source adding or dropping a field changes nothing here;
-- the transformation stage (db/sources/, db/6_homes.sql) picks out what it understands.
CREATE TABLE IF NOT EXISTS landed (source VARCHAR NOT NULL, area VARCHAR NOT NULL, fetched_at TIMESTAMPTZ NOT NULL, fact VARIANT);
-- When each source was last asked about each area, and what went wrong if it failed.
CREATE TABLE IF NOT EXISTS area_reads (source VARCHAR, area VARCHAR, read_at TIMESTAMPTZ NOT NULL, error VARCHAR, PRIMARY KEY (source, area));
