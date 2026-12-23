-- The pages a site says it has, from its sitemap files. Needs webbed. Goes online for nothing: curl fetches the files (db/web.sql), and
-- these read what it saved, packed (.gz) or not. A sitemap is told apart from an index by its first element, not by its name.

-- The sitemap files that some saved index files name. An index may name an index: ask again with those until none comes back.
CREATE OR REPLACE MACRO nested_sitemaps(p_files) AS TABLE
SELECT DISTINCT trim(loc) AS url FROM read_xml(p_files, record_element := 'sitemap', columns := {'loc': 'VARCHAR'}, maximum_file_size := 200000000) WHERE loc IS NOT NULL;

-- The pages some saved sitemap files name, each once with the latest day the site gives for it. A trailing slash is left out, and nothing else:
-- letters keep their case, because ids in them do.
CREATE OR REPLACE MACRO listed_pages(p_files) AS TABLE
SELECT regexp_replace(trim(loc), '/$', '') AS url, max(try_cast(lastmod AS TIMESTAMPTZ)) AS lastmod
FROM read_xml(p_files, record_element := 'url', columns := {'loc': 'VARCHAR', 'lastmod': 'VARCHAR'}, maximum_file_size := 200000000) WHERE loc IS NOT NULL GROUP BY ALL;

-- The part of a page's address that the sitemap would hold: no question, no fragment, no page number, no trailing slash.
CREATE OR REPLACE MACRO listed_as(page_url) AS regexp_replace(regexp_replace(page_url, '[?#].*$', ''), '(/page-\d+)?/?$', '');

-- The ZIP code an area page is for, or NULL. A site files a ZIP code under one town of its own choosing (11234 is Brooklyn, not New York).
CREATE OR REPLACE MACRO listed_zip(page_url) AS nullif(regexp_extract(page_url, '(?:/zip-codes|/realestate/[a-z]{2}/[^/]+)/(\d{5})$', 1), '');
