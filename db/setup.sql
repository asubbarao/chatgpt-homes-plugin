-- Extensions the plugin's SQL calls, and nothing else. Read this first in every session:
-- macros persist in the database file, loaded extensions do not.
SET allow_extension_repositories = 'allowed';
CREATE EXTENSION REPOSITORY IF NOT EXISTS query_farm WITH PREFIX 'https://duckdb-extensions.query.farm';

INSTALL shellfs FROM query_farm; LOAD shellfs FROM query_farm;  -- read_blob('curl ... |')
INSTALL tera FROM query_farm;    LOAD tera FROM query_farm;     -- tera_render
INSTALL httpfs;                  LOAD httpfs;                   -- read_parquet('https://...')
INSTALL inet;                    LOAD inet;                     -- html_unescape
INSTALL webbed FROM community;   LOAD webbed;                   -- html_extract_text, read_xml
INSTALL netquack FROM community; LOAD netquack;                 -- parse_uri
