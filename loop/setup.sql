-- What every step of the loop reads first: loaded extensions do not stay in the database file.
.bail on
SET allow_extension_repositories = 'allowed';
CREATE EXTENSION REPOSITORY IF NOT EXISTS query_farm WITH PREFIX 'https://duckdb-extensions.query.farm';

INSTALL shellfs FROM query_farm;   LOAD shellfs FROM query_farm;  -- 'curl ... |' and 'gh api ... |' as files
INSTALL tera FROM query_farm;      LOAD tera FROM query_farm;     -- tera_render
INSTALL quackapi FROM community;   LOAD quackapi;                 -- quackapi_selfdispatch
INSTALL read_lines FROM community; LOAD read_lines;               -- read_lines
INSTALL markdown FROM community;   LOAD markdown;                 -- read_markdown_sections, md_extract_sections, duck_blocks_to_md
INSTALL webbed FROM community;     LOAD webbed;                   -- html_to_duck_blocks
INSTALL pdf FROM community;        LOAD pdf;                      -- read_pdf
.mode markdown
