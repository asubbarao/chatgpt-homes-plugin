-- Step 4. Writes the round down: every idea with what became of it, every bet that ended, and what has been read. Refuses a choice that
-- leaves an idea unanswered, opens more than two bets, or bets on something no failing test stands for.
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
    SELECT id, current_date AS round, lens, idea, why, evidence, command, now, target, CASE WHEN len(faults) > 0 THEN 'fell' ELSE c.state END AS state,
           CASE WHEN len(faults) > 0 THEN array_to_string(faults, '; ') ELSE c.reason END AS reason, c.test, c.due, NULL::VARCHAR AS result
    FROM ideas LEFT JOIN choices AS c USING (id)
)
FROM before UNION ALL BY NAME FROM this_round;

CREATE OR REPLACE TABLE faults AS
WITH queue AS (
    SELECT string_agg(content, '' ORDER BY line_number) AS tests FROM read_lines('plugin/test/findings.test.ts')
), open_bets AS (
    SELECT id, test, due FROM next_ledger WHERE state = 'open'
)
SELECT concat(id, ' has no answer: open, kept or turned down, with a reason') AS fault
FROM next_ledger WHERE NOT coalesce(state IN ('open', 'kept', 'turned down', 'fell', 'won', 'lost') AND trim(coalesce(reason, '')) <> '', false)
UNION ALL SELECT concat(id, ' is in the ledger already: one round a day') FROM ideas SEMI JOIN read_json('loop/ledger.jsonl') USING (id)
UNION ALL SELECT concat('no idea of this round is called ', id) FROM choices ANTI JOIN ideas USING (id)
UNION ALL SELECT concat('no bet is called ', id) FROM results ANTI JOIN read_json('loop/ledger.jsonl') USING (id)
UNION ALL SELECT concat(id, ' ended without a result') FROM results WHERE NOT coalesce(state IN ('won', 'lost', 'open') AND trim(result) <> '', false)
UNION ALL SELECT concat(count(id), ' bets are open, and two is the most') FROM open_bets HAVING count(id) > 2
UNION ALL SELECT concat(id, ' has no day it is due') FROM open_bets WHERE due IS NULL
UNION ALL SELECT concat(id, ' needs its failing test in plugin/test/findings.test.ts, called: ', coalesce(test, 'nothing yet'))
    FROM open_bets SEMI JOIN choices USING (id) CROSS JOIN queue WHERE NOT coalesce(trim(test) <> '' AND contains(tests, concat('open("', test, '"')), false);
SELECT fault FROM faults ORDER BY fault;
SELECT error('The round is not closed: put the above right and run this step again.') FROM faults HAVING count(fault) > 0;

COPY (FROM next_ledger ORDER BY round, id) TO '.tmp/loop/ledger.jsonl' (FORMAT json);
-- What could not be read this time keeps what was known of it, so that it is not all new the next time.
COPY (
    SELECT DISTINCT source, section FROM sections
    UNION
    SELECT source, section FROM read_csv('loop/seen.csv', header := true, all_varchar := true) SEMI JOIN (FROM reads WHERE status <> 200) USING (source)
    ORDER BY source, section
) TO '.tmp/loop/seen.csv' (HEADER true);
COPY (
    WITH ideas_by_lens AS (
        SELECT lens, count(id) AS ideas, count(id) FILTER (state = 'open') AS open, count(id) FILTER (state = 'won') AS won, count(id) FILTER (state = 'lost') AS lost FROM next_ledger GROUP BY lens
    ), lens_rows AS (
        SELECT string_agg(concat('| ', concat_ws(' | ', lens, ideas, open, won, lost), ' |'), E'\n' ORDER BY lens) AS lenses FROM ideas_by_lens
    ), idea_rows AS (
        SELECT string_agg(concat('| ', concat_ws(' | ', round, state, replace(idea, '|', '/'), replace(coalesce(result, reason, ''), '|', '/')), ' |'), E'\n' ORDER BY round DESC, id) AS ideas
        FROM next_ledger WHERE state <> 'fell'
    ), page AS (
        SELECT lenses, ideas, count(id) FILTER (state = 'fell') AS fell FROM next_ledger CROSS JOIN lens_rows CROSS JOIN idea_rows GROUP BY ALL
    )
    SELECT tera_render('tried.tera', p::JSON, autoescape := false, template_path := 'loop/templates/*.tera') FROM page AS p
) TO '.tmp/loop/tried.md' (FORMAT csv, HEADER false, QUOTE '', DELIMITER '\0', ESCAPE '');

-- How long since a bet of the loop's own was won: the loop is judged by this, and stops itself on it.
WITH rounds AS (
    SELECT DISTINCT round FROM next_ledger WHERE lens <> 'before'
), wins AS (
    SELECT max(round) AS last_won FROM next_ledger WHERE state = 'won' AND lens <> 'before'
)
SELECT count(round) AS rounds, max(last_won) AS last_win_was_bet_on, count(round) FILTER (coalesce(round > last_won, true)) AS rounds_without_a_win FROM rounds CROSS JOIN wins;
