-- Layer 1, raw: every page we ever got, exactly as it arrived, one Parquet file each:
--   data/raw/source=rentable/day=2026-12-21/<id>.parquet
-- Nothing here is parsed or changed. Needs db/web.sql; run from the repo folder.

-- A page that asks for proof of a browser instead of giving the listings, whatever status it comes with. That is a refusal:
-- it is never solved, and the site is closed to us as after a 403.
CREATE OR REPLACE MACRO is_challenge(body) AS coalesce(regexp_matches(left(body, 5000),
  '(?i)<title[^>]*>\s*(client challenge|just a moment|attention required|access denied|pardon our interruption|robot or human|verify you are human)'), false);

-- One request, as the row that is saved. The only timeout anywhere is curl's own, in web_fetch.
CREATE OR REPLACE MACRO page_answer(p_url, p_city, p_state, p_kind) AS TABLE
SELECT p_url AS url, p_city AS city, p_state AS state, p_kind AS kind, now() AS fetched_at, status, url AS final_url, content_type,
       headers::VARCHAR AS headers, body FROM web_fetch(p_url);
