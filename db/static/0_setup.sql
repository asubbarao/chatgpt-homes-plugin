-- What the static layer's scripts need. They are run by hand, once per release of the source data, never by the plugin.
INSTALL spatial; LOAD spatial;
INSTALL httpfs;  LOAD httpfs;
CREATE OR REPLACE TEMPORARY SECRET overture (TYPE s3, PROVIDER config, REGION 'us-west-2');  -- open data, no key
SET preserve_insertion_order = false;
SET memory_limit = '3GB';  -- enough for every step; what needs more spills to disk, so an 8 GB computer can build it
-- Two names for one thing, by RapidFuzz: the words of the shorter name are nearly all in the longer, in any order. Only for
-- things of one kind a few steps apart: 'CVS' and 'CVS Pharmacy' are the same there, 'CVS Pharmacy' and 'Walgreens Pharmacy' not.
SET allow_extension_repositories = 'allowed';
CREATE EXTENSION REPOSITORY IF NOT EXISTS query_farm WITH PREFIX 'https://duckdb-extensions.query.farm';
INSTALL rapidfuzz FROM query_farm; LOAD rapidfuzz FROM query_farm;
CREATE OR REPLACE TEMP MACRO same_name(a, b) AS rapidfuzz_token_set_ratio(lower(a), lower(b)) >= 90;
