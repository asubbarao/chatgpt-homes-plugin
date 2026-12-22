-- Extensions the crawl of the plugin docs calls. The server needs only the few in db/setup.sql. Read this first in every session:
-- macros persist in the database file, loaded extensions do not.
SET allow_extension_repositories = 'allowed';
CREATE EXTENSION REPOSITORY IF NOT EXISTS query_farm WITH PREFIX 'https://duckdb-extensions.query.farm';

INSTALL shellfs FROM query_farm; LOAD shellfs FROM query_farm;  -- read_blob('curl ... |')
INSTALL tera FROM query_farm;    LOAD tera FROM query_farm;     -- tera_render
INSTALL quackapi FROM community; LOAD quackapi;                 -- quackapi_selfdispatch
INSTALL httpfs;                  LOAD httpfs;                   -- https reads for sitemap_urls
INSTALL sitemap FROM community;  LOAD sitemap;                  -- sitemap_urls
INSTALL urlpattern FROM community; LOAD urlpattern;             -- url_parse, url_resolve, urlpattern_test
INSTALL markdown FROM community; LOAD markdown;                 -- duck_blocks_to_md
INSTALL html_query FROM community; LOAD html_query;             -- html_query, html_query_all (CSS selectors)
INSTALL webbed FROM community;   LOAD webbed;                   -- html_extract_links, html_to_duck_blocks, html_escape
-- html_readability's function is named parse_html(html) -> STRUCT(title, content, text).
-- webbed also defines parse_html, so load this one last: it replaces webbed's, and the
-- opposite order fails with a catalog conflict. Nothing here needs webbed's version.
INSTALL html_readability FROM community; LOAD html_readability; -- parse_html
