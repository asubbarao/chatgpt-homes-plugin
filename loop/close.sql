-- Step 4. Writes the round down: every idea with what became of it, every bet that ended, and what has been read. Refuses a choice that
-- leaves an idea unanswered or a bet that is due, opens more than two bets, or bets on something no failing test stands for. The ledger is
-- public: only quotes that were found on a public page are written down.
.read loop/setup.sql
CREATE OR REPLACE TABLE choices AS
FROM read_json('.tmp/loop/chosen.jsonl', format := 'newline_delimited', columns := {id: 'VARCHAR', state: 'VARCHAR', reason: 'VARCHAR', test: 'VARCHAR', due: 'DATE'});
CREATE OR REPLACE TABLE results AS
FROM read_json('.tmp/loop/results.jsonl', format := 'newline_delimited', columns := {id: 'VARCHAR', state: 'VARCHAR', result: 'VARCHAR'});

CREATE OR REPLACE TABLE next_ledger AS
WITH before AS (
    SELECT l.* REPLACE (coalesce(results.state, l.state) AS state, coalesce(results.result, l.result) AS result, l.command::VARCHAR AS command, l.now::DOUBLE AS now,
                        l.target::DOUBLE AS target, l.test::VARCHAR AS test, l.due::DATE AS due)   -- a column that is empty in every row has no type yet
    FROM read_json('loop/ledger.jsonl') AS l LEFT JOIN results USING (id)
), this_round AS (
    SELECT id, current_date AS round, lens, idea, why, public_evidence AS evidence, command, now, target, CASE WHEN len(faults) > 0 THEN 'fell' ELSE c.state END AS state,
           CASE WHEN len(faults) > 0 THEN array_to_string(faults, '; ') ELSE c.reason END AS reason, c.test, c.due, NULL::VARCHAR AS result
    FROM ideas LEFT JOIN choices AS c USING (id)
)
FROM before UNION ALL BY NAME FROM this_round;

CREATE OR REPLACE TABLE faults AS
WITH tests AS (                                -- every test there is, the queue's `open` too
    SELECT content AS line FROM read_lines('plugin/test/*.ts')
), queue AS (
    SELECT content AS line FROM read_lines('plugin/test/findings.test.ts')
), queue_before AS (                            -- as it was when this round began to read
    SELECT line FROM documents CROSS JOIN UNNEST(string_split(text, E'\n')) AS u(line) WHERE place = 'plugin/test/findings.test.ts'
), open_before AS (
    SELECT id, due::DATE AS due, test FROM read_json('loop/ledger.jsonl') WHERE state = 'open'
), new_bets AS (
    SELECT id, test, due, concat('open("', test, '"') AS starts FROM ideas JOIN choices USING (id) WHERE len(faults) = 0 AND state = 'open'
)
SELECT concat(id, ' has no answer: open, kept or turned down, with a reason') AS fault
FROM ideas LEFT JOIN choices USING (id) WHERE len(faults) = 0 AND NOT coalesce(state IN ('open', 'kept', 'turned down') AND trim(reason) <> '', false)
UNION ALL SELECT concat(id, ' is answered more than once') FROM choices GROUP BY id HAVING count(id) > 1
UNION ALL SELECT concat(id, ' has more than one result') FROM results GROUP BY id HAVING count(id) > 1
UNION ALL SELECT concat('no idea of this round is called ', id) FROM choices ANTI JOIN ideas USING (id)
UNION ALL SELECT concat('no open bet is called ', id) FROM results ANTI JOIN open_before USING (id)
UNION ALL SELECT concat(id, ' has a result that does not say won, lost or open, or not why') FROM results WHERE NOT coalesce(state IN ('won', 'lost', 'open') AND trim(result) <> '', false)
UNION ALL SELECT concat(id, ' cannot be won: its test still fails in the queue')
    FROM results JOIN open_before USING (id) WHERE state = 'won' AND EXISTS (FROM tests WHERE starts_with(ltrim(line), concat('open("', test, '"')))
UNION ALL SELECT concat(id, ' cannot be won: no test called so passes, it has to have left the queue as test("', test, '"')
    FROM results JOIN open_before USING (id) WHERE state = 'won' AND NOT EXISTS (FROM tests WHERE starts_with(regexp_replace(ltrim(line), '^test\.skipIf\(!browser_is_here\)\(', 'test('), concat('test("', test, '"')))  -- one that needs a browser says when it is left out
UNION ALL SELECT concat(id, ' is due and has no result') FROM open_before ANTI JOIN results USING (id) WHERE due <= current_date
UNION ALL SELECT 'a round was written down today already: one round a day' FROM read_csv('loop/rounds.csv', header := true) WHERE round::DATE = current_date
UNION ALL SELECT concat(count(id), ' bets are open, and two is the most') FROM next_ledger WHERE state = 'open' HAVING count(id) > 2
UNION ALL SELECT concat(id, ' has to be due within seven days') FROM new_bets WHERE NOT coalesce(due BETWEEN current_date AND current_date + 7, false)
UNION ALL SELECT concat(id, ' needs its own failing test in plugin/test/findings.test.ts, called: ', coalesce(test, 'nothing yet'))
    FROM new_bets WHERE NOT (coalesce(trim(test), '') <> '' AND EXISTS (FROM queue WHERE starts_with(line, starts)))
UNION ALL SELECT concat(id, ' bets on a test that was there before: ', test) FROM new_bets WHERE EXISTS (FROM queue_before WHERE starts_with(line, starts))
UNION ALL SELECT 'plugin/test/findings.test.ts was not among what was read, so nobody can say which tests are new' WHERE NOT EXISTS (FROM queue_before)
UNION ALL SELECT concat('two bets on one test: ', test) FROM next_ledger WHERE state = 'open' GROUP BY test HAVING count(id) > 1;
SELECT fault FROM faults ORDER BY fault;
SELECT error('The round is not closed: put the above right and run this step again.') FROM faults HAVING count(fault) > 0;

COPY (FROM next_ledger ORDER BY round, id) TO '.tmp/loop/ledger.jsonl' (FORMAT json);
-- One row for each round, also for one without an idea.
COPY (
    FROM read_csv('loop/rounds.csv', header := true, columns := {round: 'DATE', ideas: 'BIGINT', bets: 'BIGINT', won: 'BIGINT', lost: 'BIGINT'})
    UNION ALL BY NAME
    SELECT current_date AS round, ideas, bets, won, lost
    FROM (SELECT count(id) AS ideas FROM ideas) CROSS JOIN (SELECT count(id) FILTER (state = 'open') AS bets FROM choices)
         CROSS JOIN (SELECT count(id) FILTER (state = 'won') AS won, count(id) FILTER (state = 'lost') AS lost FROM results)
    ORDER BY round
) TO '.tmp/loop/rounds.csv' (HEADER true);
-- What could not be read this time, or answered with nothing, keeps what was known of it, so that it is not all new the next time. The notes are
-- private and written afresh for each round: not even their fingerprints are kept.
-- A section that stood on no page is not read: it is new again in the next round.
COPY (
    SELECT DISTINCT source, section FROM sections SEMI JOIN (FROM its_sections WHERE fits) USING (source, section)
    WHERE source NOT IN ('notes', 'papers')
    UNION
    SELECT source, section FROM read_csv('loop/seen.csv', header := true, all_varchar := true) SEMI JOIN sections USING (source, section)
    UNION
    SELECT source, section FROM read_csv('loop/seen.csv', header := true, all_varchar := true) SEMI JOIN (FROM reads WHERE status <> 200) USING (source)
    UNION
    SELECT source, section FROM read_csv('loop/seen.csv', header := true, all_varchar := true) ANTI JOIN sections USING (source)
    ORDER BY source, section
) TO '.tmp/loop/seen.csv' (HEADER true);
COPY (
    WITH ideas_by_lens AS (
        SELECT lens, count(id) AS ideas, count(id) FILTER (state = 'open') AS open, count(id) FILTER (state = 'won') AS won, count(id) FILTER (state = 'lost') AS lost FROM next_ledger GROUP BY lens
    ), lens_rows AS (
        SELECT string_agg(concat('| ', concat_ws(' | ', lens, ideas, open, won, lost), ' |'), E'\n' ORDER BY lens) AS lenses FROM ideas_by_lens
    ), idea_rows AS (
        SELECT string_agg(concat('| ', concat_ws(' | ', round, state, translate(idea, E'|\n', '/ '), translate(coalesce(result, reason, ''), E'|\n', '/ ')), ' |'), E'\n' ORDER BY round DESC, id) AS ideas
        FROM next_ledger WHERE state <> 'fell'
    ), page AS (
        SELECT lenses, ideas, count(id) FILTER (state = 'fell') AS fell FROM next_ledger CROSS JOIN lens_rows CROSS JOIN idea_rows GROUP BY ALL
    )
    SELECT tera_render('tried.tera', p::JSON, autoescape := false, template_path := 'loop/templates/*.tera') FROM page AS p
) TO '.tmp/loop/tried.md' (FORMAT csv, HEADER false, QUOTE '', DELIMITER '\0', ESCAPE '');

-- How long since a bet was found won: the loop is judged by this, and stops itself on it.
WITH rounds AS (
    FROM read_csv('.tmp/loop/rounds.csv', header := true, columns := {round: 'DATE', ideas: 'BIGINT', bets: 'BIGINT', won: 'BIGINT', lost: 'BIGINT'})
), wins AS (
    SELECT max(round) AS last_win FROM rounds WHERE won > 0
)
SELECT count(round) AS rounds, max(last_win) AS last_win, count(round) FILTER (coalesce(round > last_win, true)) AS rounds_without_a_win FROM rounds CROSS JOIN wins;
