-- Step 3. Holds every idea against the documents before anybody weighs it: a quote that is not there, a number that was not measured or an
-- idea that was had before falls here, with the reason. What holds goes to whoever chooses, in choose.md.
.read loop/setup.sql
CREATE OR REPLACE TABLE ideas AS
WITH written AS (
    SELECT parse_filename(filename, true) AS lens, i.* EXCLUDE (filename), row_number() OVER (PARTITION BY filename ORDER BY idea) AS number
    FROM read_json('.tmp/loop/ideas/*.jsonl', format := 'newline_delimited', filename := true, columns := {idea: 'VARCHAR', why: 'VARCHAR',
        evidence: 'STRUCT(place VARCHAR, quote VARCHAR)[]', command: 'VARCHAR', now: 'DOUBLE', target: 'DOUBLE', first_step: 'VARCHAR'}) AS i
), named AS (
    SELECT concat(current_date, '-', lens, '-', number) AS id, * EXCLUDE (number) FROM written
), places_read AS (                             -- spacing and the signs of Markdown do not count when a quote is looked for
    SELECT place, string_agg(array_to_string(list_filter(string_split(translate(replace(text, E'\n', ' '), '*`_\', ''), ' '), lambda word: word <> ''), ' '), ' ' ORDER BY nth, section) AS text
    FROM sections GROUP BY place
), quotes AS (
    SELECT id, position, e.place, e.quote, array_to_string(list_filter(string_split(translate(replace(e.quote, E'\n', ' '), '*`_\', ''), ' '), lambda word: word <> ''), ' ') AS bare
    FROM named CROSS JOIN UNNEST(evidence) WITH ORDINALITY AS u(e, position)
), quotes_looked_up AS (
    SELECT id, position, quote, CASE WHEN places_read.text IS NULL THEN 'a place that was not read' ELSE place END AS place,
           coalesce(length(bare) >= 20 AND contains(places_read.text, bare), false) AS found
    FROM quotes LEFT JOIN places_read USING (place)
), evidence_checked AS (                        -- the ledger is public: only a quote that was found on a public page is written into it, whatever a reader called its place
    SELECT id, string_agg(CASE WHEN NOT found THEN concat('quote ', position, ' is not in ', place) END, '; ' ORDER BY position) AS missing,
           array_agg({place: place, quote: CASE WHEN found AND NOT starts_with(place, '.tmp/') THEN quote ELSE '(not written down)' END} ORDER BY position) AS public_evidence
    FROM quotes_looked_up GROUP BY id
), had_before AS (                             -- word for word it falls, unless it was kept for later or fell on its evidence; if it only sounds like one, the chooser is told
    SELECT n.id, string_agg(CASE WHEN lower(trim(n.idea)) = lower(trim(l.idea)) AND l.state NOT IN ('kept', 'fell') THEN concat('had before as ', l.id, ' (', l.state, ')') END, '; ' ORDER BY l.id) AS earlier,
           string_agg(concat(l.id, ' (', l.state, ')'), ', ' ORDER BY l.id) AS sounds_like
    FROM named AS n JOIN read_json('loop/ledger.jsonl') AS l ON jaro_winkler_similarity(lower(n.idea), lower(l.idea)) > 0.93 GROUP BY n.id
)
SELECT named.*, sounds_like, public_evidence, list_filter([
        CASE WHEN coalesce(trim(idea), '') = '' THEN 'it does not say what to change' END,
        CASE WHEN coalesce(trim(why), '') = '' THEN 'it does not say why' END,
        CASE WHEN coalesce(len(evidence), 0) = 0 THEN 'no evidence' END, missing, earlier,
        CASE WHEN coalesce(trim(command), '') = '' THEN 'no command that prints the number' END,
        CASE WHEN now IS NULL THEN 'the number today is missing' END,
        CASE WHEN target IS NULL THEN 'the number aimed at is missing' END,
        CASE WHEN now = target THEN 'the target is reached already' END], lambda fault: fault IS NOT NULL) AS faults
FROM named LEFT JOIN evidence_checked USING (id) LEFT JOIN had_before USING (id);

COPY (
    WITH held AS (
        SELECT string_agg(tera_render('idea.tera', {id: id, idea: idea, why: why, command: command, now: now, target: target, first_step: first_step, sounds_like: coalesce(sounds_like, 'nothing before'),
                quotes: array_to_string(list_transform(evidence, lambda e: concat('  - ', e.place, ': "', e.quote, '"')), E'\n')}::JSON,
                autoescape := false, template_path := 'loop/templates/*.tera'), E'\n' ORDER BY id) AS ideas
        FROM ideas WHERE len(faults) = 0
    ), fell AS (
        SELECT string_agg(concat('- ', id, ': ', coalesce(idea, '(nothing)'), ' Why it fell: ', array_to_string(faults, '; ')), E'\n' ORDER BY id) AS fallen FROM ideas WHERE len(faults) > 0
    ), earlier AS (
        SELECT string_agg(concat('- ', id, ' (', state, '): ', idea, coalesce(' What came of it: ' || coalesce(result, reason), '')), E'\n' ORDER BY id) AS tried, count(id) FILTER (state = 'open') AS open_bets
        FROM read_json('loop/ledger.jsonl')
    ), results AS (                             -- a bet that was found won or lost in this round makes room for another
        SELECT count(DISTINCT id) AS ended
        FROM read_json('.tmp/loop/results.jsonl', format := 'newline_delimited', columns := {id: 'VARCHAR', state: 'VARCHAR', result: 'VARCHAR'}) AS r
        SEMI JOIN (FROM read_json('loop/ledger.jsonl') WHERE state = 'open') USING (id) WHERE r.state IN ('won', 'lost')
    ), page AS (
        SELECT coalesce(ideas, 'None.') AS ideas, coalesce(fallen, 'None.') AS fallen, tried, greatest(2 - open_bets + ended, 0) AS room, (current_date + 7)::VARCHAR AS latest
        FROM held CROSS JOIN fell CROSS JOIN earlier CROSS JOIN results
    )
    SELECT tera_render('choose.tera', p::JSON, autoescape := false, template_path := 'loop/templates/*.tera') FROM page AS p
) TO '.tmp/loop/choose.md' (FORMAT csv, HEADER false, QUOTE '', DELIMITER '\0', ESCAPE '');

SELECT id, len(faults) = 0 AS holds, array_to_string(faults, '; ') AS why_not, left(idea, 100) AS idea FROM ideas ORDER BY id;
