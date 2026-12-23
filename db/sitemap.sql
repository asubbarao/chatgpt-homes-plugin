-- The pages a site says it has, from its sitemap files. Needs webbed. Goes online for nothing: curl fetches the files (db/web.sql), and
-- these read what it saved, packed (.gz) or not. A sitemap is told apart from an index by its first element, not by its name.

-- The sitemap files that some saved index files name. An index may name an index: ask again with those until none comes back.
CREATE OR REPLACE MACRO nested_sitemaps(p_files) AS TABLE
SELECT DISTINCT trim(loc) AS url FROM read_xml(p_files, record_element := 'sitemap', columns := {'loc': 'VARCHAR'}, maximum_file_size := 200000000)
  WHERE loc IS NOT NULL;

-- The pages some saved sitemap files name, each once with the latest day the site gives for it. A trailing slash is left out, and nothing else:
-- letters keep their case, because ids in them do.
CREATE OR REPLACE MACRO listed_pages(p_files) AS TABLE
SELECT regexp_replace(trim(loc), '/$', '') AS url, max(try_cast(lastmod AS TIMESTAMPTZ)) AS lastmod
FROM read_xml(p_files, record_element := 'url', columns := {'loc': 'VARCHAR', 'lastmod': 'VARCHAR'}, maximum_file_size := 200000000) WHERE loc IS NOT NULL
  GROUP BY ALL;

-- The part of a page's address that the sitemap would hold: no question, no fragment, no page number, no trailing slash.
CREATE OR REPLACE MACRO listed_as(page_url) AS regexp_replace(regexp_replace(page_url, '[?#].*$', ''), '(/page-\d+)?/?$', '');

-- The ZIP code an area page is for, or NULL. A site files a ZIP code under one town of its own choosing (11234 is Brooklyn, not New York).
CREATE OR REPLACE MACRO listed_zip(page_url) AS nullif(regexp_extract(page_url, '(?:/zip-codes|/realestate/[a-z]{2}/[^/]+)/(\d{5})$', 1), '');

---- the town a site files each ZIP code under (site_towns, db/sources/filters.sql)

-- Where each site's pages for ZIP codes are listed: Rentable has one file of nothing else (6,644 pages, 66 KB), Xome an index of 21
-- small files, of which the ones for homes and multi-family homes hold 39,817 of its 41,661 (the rest are land and shops).
CREATE OR REPLACE VIEW town_sitemaps AS
SELECT unnest([{'source': 'rentable', 'url': 'https://www.rentable.co/sitemaps/zip_codes.xml.gz', 'is_index': false},
               {'source': 'xome', 'url': 'https://www.xome.com/sitemap/seo.xml', 'is_index': true}], recursive := true);
-- Of the files a saved index names, the ones to read.
CREATE OR REPLACE MACRO town_files(p_source, p_file) AS TABLE
SELECT url FROM nested_sitemaps(p_file) WHERE CASE p_source WHEN 'xome' THEN regexp_matches(url, '/sitemap-seo-(HomesForSale|MultiFamilyForSale)\d+\.xml\.gz$')
  ELSE true END;
-- The ZIP code pages of a saved sitemap file: town is the part of the address as the site writes it, never decoded or spelled again.
CREATE OR REPLACE MACRO towns_listed(p_source, p_file) AS TABLE
SELECT DISTINCT p_source AS source, listed_zip(listed_as(url)) AS zip_code,
       regexp_extract(url, CASE p_source WHEN 'rentable' THEN '-([a-z]{2})/zip-codes/' ELSE '/realestate/([a-z]{2})/' END, 1) AS state,
       regexp_extract(url, CASE p_source WHEN 'rentable' THEN '^https://[^/]+/([^/]+)-[a-z]{2}/zip-codes/' ELSE '/realestate/[a-z]{2}/([^/]+)/' END, 1) AS town
FROM listed_pages(p_file) WHERE listed_zip(listed_as(url)) IS NOT NULL;
