-- Fetch and parse macros. Needs db/setup.sql.

-- Run one SQL statement on its own connection and return a receipt; a failure is data, not an abort.
CREATE OR REPLACE MACRO dispatch(stmt) AS
  list_transform([quackapi_selfdispatch(stmt)], lambda r: struct_pack(
    status := r.status,
    error := coalesce(r.error, CASE WHEN r.status IS DISTINCT FROM 200 THEN r.body END)))[1];

-- One spelling per page: no query, fragment or trailing slash.
CREATE OR REPLACE MACRO page_key(u) AS
  concat(url_parse(u).origin, rtrim(url_parse(u).pathname, '/'));

-- One row per call: curl's body, then a marker, then curl's own JSON (status, effective url, headers).
CREATE OR REPLACE MACRO web_fetch(page_url) AS TABLE
WITH fetched AS (
  SELECT content AS wire, encode(E'\n--curl-write-out--\n') AS marker,
         strpos(reverse(wire::VARCHAR), reverse(marker::VARCHAR)) AS tail_length,
         right(wire::VARCHAR, tail_length - 1)::BLOB AS meta_bytes,
         decode(meta_bytes)::JSON AS meta
  FROM read_blob(tera_render('{{ words | join(sep=" ") }} |', json_object('words', [
    'curl -sS -L --compressed --max-time 30 --max-redirs 8 --max-filesize 16777216',
    '--proto =http,https --proto-redir =http,https',
    $w$--write-out '\n--curl-write-out--\n{"transfer":%{json},"headers":%{header_json}}'$w$,
    concat('''', replace(page_url, '''', '''\'''''), '''')]), autoescape := false))
), typed AS (
  SELECT page_url AS requested_url, meta->>'$.transfer.url_effective' AS url,
         (meta->>'$.transfer.response_code')::INTEGER AS status,
         meta->>'$.transfer.content_type' AS content_type,
         meta->'headers' AS headers, meta->'transfer' AS transfer,
         TRY(decode(array_slice(wire, 1, octet_length(wire) - octet_length(meta_bytes) - octet_length(marker)))) AS body
  FROM fetched
)
SELECT *, CASE WHEN contains(lower(content_type), 'html') THEN
         list_transform(html_extract_links(body), lambda l: struct_pack(
           "text" := l."text", href := l.href, url := url_resolve(url, l.href), title := l.title)) END AS links
FROM typed;

-- Replace each <pre> with its plain text. Readability drops whitespace-only elements, which is how
-- syntax highlighters emit the spaces between tokens. `doc` must be html_query output, so that the
-- blocks html_query_all returns are exact substrings of it.
CREATE OR REPLACE MACRO plain_pre(doc) AS
  list_reduce(list_zip(html_query_all(doc, 'pre'), html_query_all(doc, 'pre', '@text')),
    lambda acc, p: struct_pack(html := replace(acc.html, p[1], concat('<pre><code>', html_escape(p[2]), '</code></pre>'))),
    struct_pack(html := doc)).html;

-- Make link and image targets absolute. Readability resolves relative ones against a placeholder,
-- http://example.com/, so that prefix is taken off again before resolving against the real page.
CREATE OR REPLACE MACRO absolute_blocks(blocks, base) AS
  list_transform(blocks, lambda b: struct_update(b, attributes := map_from_entries(list_transform(map_entries(b.attributes),
    lambda e: struct_pack(k := e.key, v := CASE WHEN e.key IN ('href', 'src')
      THEN coalesce(url_resolve(base, regexp_replace(e.value, '^http://example\.com/(#?)', CASE WHEN e.value LIKE 'http://example.com/#%' THEN '#' ELSE '/' END)), e.value)
      ELSE e.value END)))));
