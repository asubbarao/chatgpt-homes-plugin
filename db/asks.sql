-- Is place p one that ask a means? The one rule for the nearest places (db/3_homes.sql), the search by area
-- (db/6_areas.sql) and the marks on a map (db/routes/map.sql). Words
-- are looked for anywhere in the place's own. A school that reports 0 students has none of its own (a program run inside another
-- school): it is no small school. NULL in an ask asks nothing.
-- a.detail is a list of words, from ask_words: "public elementary school" means the place that says "public, elementary, grades KG-5".
CREATE OR REPLACE MACRO ask_words(kind, words) AS
  [w FOR w IN string_split_regex(lower(words), '[\s,]+') IF w <> '' AND NOT contains(replace(kind, '_', ' '), rtrim(w, 's'))];
CREATE OR REPLACE MACRO answers_ask(p, a) AS p.kind = a.kind
  AND coalesce(len([w FOR w IN a.detail IF NOT contains(lower(coalesce(p.detail, '')), w)]) = 0, a.detail IS NULL)
  AND coalesce(contains(lower(p.name), a.name), a.name IS NULL)
  AND coalesce(p.students >= a.min_students, a.min_students IS NULL) AND coalesce(nullif(p.students, 0) <= a.max_students, a.max_students IS NULL);
