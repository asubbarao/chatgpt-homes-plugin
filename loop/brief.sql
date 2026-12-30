-- Step 2. One page for each lens: its question, what was tried before and how it ended, what is new since the last round in full, and the
-- names of the rest. A lens is a row of lenses.json; the page is brief.tera.
.read loop/setup.sql
-- Every section a lens reads, and how far down its page it would stand. What is past the budget is only named, and `close` leaves it new.
CREATE OR REPLACE TABLE its_sections AS
WITH lenses AS (
    SELECT lens, budget, reads FROM read_json('loop/lenses.json')
), wanted AS (                                  -- pull requests newest first: their `nth` is below 0
    SELECT lens, budget, rank, s.*, length(text) + length(place) + 40 AS size,
           size <= budget AS could_fit, sum(size) OVER (PARTITION BY lens, source, new, could_fit ORDER BY least(nth, 0), place, nth, section) AS so_far_of_source
    FROM lenses CROSS JOIN UNNEST(reads) WITH ORDINALITY AS u(source, rank) JOIN sections AS s USING (source)
)                                               -- new ones first, and every source fills up evenly, so that one long page cannot push the others out;
SELECT *, could_fit AND sum(size) OVER (PARTITION BY lens, could_fit ORDER BY new DESC, so_far_of_source, rank, section) <= budget AS fits FROM wanted;  -- one too long for any page takes no room

CREATE OR REPLACE TABLE briefs AS
WITH lenses AS (
    SELECT lens, question, reads FROM read_json('loop/lenses.json')
), shown AS (
    SELECT lens, string_agg(tera_render('section.tera', {place: place, heading: heading, text: text, mark: CASE WHEN new THEN ' (new)' ELSE '' END}::JSON,
                                        autoescape := false, template_path := 'loop/templates/*.tera'), E'\n' ORDER BY new DESC, rank, so_far_of_source, section) AS sections
    FROM its_sections WHERE fits GROUP BY lens
), left_out AS (
    SELECT lens, string_agg(concat('- ', place, ': ', sections, ' sections', CASE WHEN new_ones > 0 THEN concat(', ', new_ones, ' of them new') ELSE '' END), E'\n' ORDER BY place) AS places
    FROM (SELECT lens, place, count(section) AS sections, count(section) FILTER (new) AS new_ones FROM its_sections WHERE NOT fits GROUP BY lens, place) GROUP BY lens
), unread AS (
    SELECT lens, string_agg(concat('- ', place, ': ', left(error, 200)), E'\n' ORDER BY place) AS places
    FROM lenses CROSS JOIN UNNEST(reads) AS u(source) JOIN reads USING (source) WHERE status <> 200 GROUP BY lens
), results AS (
    FROM read_json('.tmp/loop/results.jsonl', format := 'newline_delimited', columns := {id: 'VARCHAR', state: 'VARCHAR', result: 'VARCHAR'})
), tried AS (
    SELECT string_agg(concat('- ', id, ' (', coalesce(results.state, l.state), '): ', idea, coalesce(' What came of it: ' || coalesce(results.result, l.result, l.reason), '')), E'\n' ORDER BY id) AS ideas
    FROM read_json('loop/ledger.jsonl') AS l LEFT JOIN results USING (id)
), pages AS (
    SELECT lens, question, ideas AS tried, coalesce(shown.sections, 'Nothing.') AS sections, coalesce(left_out.places, 'Nothing.') AS left_out, coalesce(unread.places, 'Nothing.') AS unread
    FROM lenses CROSS JOIN tried LEFT JOIN shown USING (lens) LEFT JOIN left_out USING (lens) LEFT JOIN unread USING (lens)
)
SELECT lens, tera_render('brief.tera', p::JSON, autoescape := false, template_path := 'loop/templates/*.tera') AS brief FROM pages AS p;

WITH statements AS (
    SELECT lens, length(brief) AS characters, tera_render('write_brief.tera', {lens: lens}::JSON, autoescape := false, template_path := 'loop/templates/*.tera') AS statement FROM briefs
), done AS (
    SELECT lens, characters, array_agg(quackapi_selfdispatch(statement)) AS receipts FROM statements GROUP BY ALL
)
SELECT concat('.tmp/loop/briefs/', lens, '.md') AS brief, characters, receipt.status, receipt.error FROM done CROSS JOIN UNNEST(receipts) AS r(receipt) ORDER BY brief;
