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
