-- Load the first page of one city by hand. From the repo folder, with the plugin server stopped:
--   duckdb homes.duckdb -cmd "SET VARIABLE city='Austin'; SET VARIABLE state='TX'; SET VARIABLE kind='rent'" -c ".read db/load_city.sql"
.bail on
.read db/load.sql
CREATE OR REPLACE TEMP TABLE receipts AS SELECT url, save_page(source, url, city, state, kind) AS receipt FROM due_pages WHERE page = 1;
CREATE OR REPLACE TEMP TABLE refreshed AS SELECT source, refresh_source(source).error AS error FROM (SELECT DISTINCT source FROM city_pages);
SELECT c.source, c.url, t.receipt.error AS save_error, r.error AS refresh_error,
       (SELECT arg_max(p.status, p.fetched_at) FROM raw_pages p WHERE p.url = c.url) AS last_status,
       (SELECT count(*) FROM homes h WHERE h.source = c.source AND h.city ILIKE c.city AND h.state = c.state) AS homes_in_city
FROM city_pages c LEFT JOIN receipts t USING (url) LEFT JOIN refreshed r USING (source) WHERE c.page = 1 ORDER BY 1;
