-- Fetching a page. Needs db/setup.sql.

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
FROM typed;

-- curl saves a sitemap file as it came, packed or not, and says how the site answered. Only p_url is the site's text on the command
-- line, in quotes; p_file is made by db/routes/sitemap.sql from letters and digits. Read by db/sitemap.sql's macros afterwards.
CREATE OR REPLACE MACRO sitemap_saved(p_url, p_file) AS TABLE
SELECT (meta->>'$.transfer.response_code')::INTEGER AS status, meta->>'$.headers.retry-after[0]' AS retry_after
FROM (SELECT decode(content)::JSON AS meta FROM read_blob(tera_render('{{ words | join(sep=" ") }} |', json_object('words', [
  'curl -sS -L --max-time 60 --max-redirs 8 --max-filesize 67108864 --proto =http,https --proto-redir =http,https --create-dirs -o', p_file,
  $w$--write-out '{"transfer":%{json},"headers":%{header_json}}'$w$, concat('''', replace(p_url, '''', '''\'''''), '''')]), autoescape := false)));
