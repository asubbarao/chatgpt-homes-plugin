-- Crawl the ChatGPT plugin docs. From the project folder:
--   mkdir -p .tmp/crawl && duckdb .tmp/docs.duckdb -c ".read db/crawl/plugin_docs.sql"
-- A page fetched in the last day is not fetched again, so a rerun only picks up what is new.
.bail on
.read db/crawl/setup.sql
.read db/web.sql
.read db/crawl/web.sql

CREATE TABLE IF NOT EXISTS web_pages (
  fetched_at TIMESTAMPTZ, requested_url VARCHAR, url VARCHAR, status INTEGER, content_type VARCHAR,
  headers JSON, transfer JSON, body VARCHAR,
  links STRUCT("text" VARCHAR, href VARCHAR, url VARCHAR, title VARCHAR)[]);
CREATE TABLE IF NOT EXISTS dispatches (dispatched_at TIMESTAMPTZ, url VARCHAR, status INTEGER, error VARCHAR);

-- ---------- seeds ----------
-- file:// makes sitemap_urls read through DuckDB's file system (httpfs). Its own HTTP path fails on
-- any 200 response without a Retry-After header and reports "Max retries exceeded".
CREATE OR REPLACE TABLE seeds AS
SELECT DISTINCT page_key(url) AS url
FROM sitemap_urls('file://https://developers.openai.com/sitemap-0.xml')
WHERE urlpattern_test('https://developers.openai.com/plugins{/*}?', url)
UNION SELECT page_key('https://openai.com/business/plugins/');

-- ---------- links and what is due ----------
CREATE OR REPLACE VIEW fetched_links AS
SELECT page_key(p.url) AS from_url, l."text", l.href, l.url, l.title
FROM (SELECT * FROM web_pages QUALIFY row_number() OVER (PARTITION BY page_key(requested_url) ORDER BY fetched_at DESC) = 1) p
CROSS JOIN UNNEST(p.links) AS t(l);

CREATE OR REPLACE TABLE web_links AS FROM fetched_links;

CREATE OR REPLACE VIEW due AS
SELECT url FROM seeds
UNION
SELECT page_key(url) FROM web_links
WHERE urlpattern_test('https://developers.openai.com/plugins{/*}?', url)
EXCEPT
SELECT unnest([page_key(requested_url), page_key(url)]) FROM web_pages WHERE fetched_at > now() - INTERVAL 1 DAY;

CREATE OR REPLACE VIEW fetch_due AS
SELECT x.url, x.r.status, x.r.error
FROM (SELECT array_agg(struct_pack(url := url, r := dispatch(tera_render(
        'INSERT INTO web_pages BY NAME SELECT now() AS fetched_at, * FROM web_page(''{{ url }}'')',
        json_object('url', replace(url, '''', '''''')), autoescape := false)))) AS receipts FROM due)
CROSS JOIN UNNEST(receipts) AS t(x);

-- ---------- rounds: each fetches what the previous one linked to; an empty round does nothing ----------
INSERT INTO dispatches SELECT now(), * FROM fetch_due; CREATE OR REPLACE TABLE web_links AS FROM fetched_links;
INSERT INTO dispatches SELECT now(), * FROM fetch_due; CREATE OR REPLACE TABLE web_links AS FROM fetched_links;
INSERT INTO dispatches SELECT now(), * FROM fetch_due; CREATE OR REPLACE TABLE web_links AS FROM fetched_links;
INSERT INTO dispatches SELECT now(), * FROM fetch_due; CREATE OR REPLACE TABLE web_links AS FROM fetched_links;

-- ---------- clean docs ----------
-- markdown: the article html_readability finds. It leaves out what the page hides (the other
-- languages of a code sample), and on hub pages, which have no single article, it finds almost
-- nothing: those use <main> instead, and `source` says so.
-- full_markdown: everything in the page's <article> (or <main>), hidden language tabs included.
CREATE OR REPLACE TABLE web_docs AS
WITH latest AS (
  SELECT page_key(url) AS page, plain_pre(html_query(body, 'html')) AS doc
  FROM web_pages WHERE links IS NOT NULL AND status = 200
  QUALIFY row_number() OVER (PARTITION BY page_key(url) ORDER BY fetched_at DESC) = 1
), parsed AS (
  SELECT *, parse_html(doc) AS readable, len(html_query_all(doc, 'article')) = 1 AS one_article,
         html_query(doc, CASE WHEN one_article THEN 'article' ELSE 'main' END) AS full_html,
         CASE WHEN NOT one_article AND length((readable)."text") < 1000 THEN 'html_query main' ELSE 'html_readability' END AS source
  FROM latest
), blocked AS (
  SELECT *, absolute_blocks(html_to_duck_blocks(CASE source WHEN 'html_readability' THEN (readable).content ELSE full_html END), page) AS blocks,
         absolute_blocks(html_to_duck_blocks(full_html), page) AS full_blocks
  FROM parsed
)
SELECT page AS url, trim(coalesce(html_query(doc, 'h1', '@text'), (readable).title)) AS title, source,
       duck_blocks_to_md(blocks)::VARCHAR AS markdown, duck_blocks_to_md(full_blocks)::VARCHAR AS full_markdown, blocks
FROM blocked;

CREATE OR REPLACE TABLE web_blocks AS
SELECT url, unnest(blocks, recursive := true) FROM web_docs;

-- ---------- export ----------
COPY (SELECT * EXCLUDE (links) FROM web_pages ORDER BY requested_url, fetched_at) TO '.tmp/crawl/web_pages.parquet' (COMPRESSION zstd);
COPY (FROM web_links ORDER BY ALL) TO '.tmp/crawl/web_links.parquet' (COMPRESSION zstd);
COPY (FROM web_blocks ORDER BY url, element_order) TO '.tmp/crawl/web_blocks.parquet' (COMPRESSION zstd);
COPY (SELECT * EXCLUDE (blocks) FROM web_docs ORDER BY url) TO '.tmp/crawl/web_docs.parquet' (COMPRESSION zstd);

-- One markdown file per page, each written by its own dispatched COPY.
SELECT count(r) FILTER (WHERE r.status = 200) AS files_written, any_value(r.error) AS first_error
FROM (SELECT dispatch(tera_render(
  $t$COPY (SELECT concat('# ', title, chr(10), chr(10), '<', url, '>', chr(10), chr(10), markdown) FROM web_docs WHERE url = '{{ url }}')
  TO '.tmp/crawl/{{ name }}.md' (FORMAT csv, HEADER false, QUOTE '', ESCAPE '', DELIMITER E'\x01')$t$,
  json_object('url', url, 'name', replace(trim(url_parse(url).pathname, '/'), '/', '-')), autoescape := false)) AS r FROM web_docs);

SELECT (SELECT count(url) FROM due) AS still_due,
       (SELECT count(dispatched_at) FROM dispatches WHERE dispatched_at > now() - INTERVAL 5 MINUTE) AS dispatched_last_5_min,
       (SELECT count(dispatched_at) FROM dispatches WHERE dispatched_at > now() - INTERVAL 5 MINUTE AND error IS NOT NULL) AS failed;
