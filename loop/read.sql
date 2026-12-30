-- Step 1. Every document there is, cut into sections, in one table. Each row of sources.json is a reader and its places; the reader's
-- name is the template that writes its statement. A place that cannot be read is a row in `reads` with its error, and the rest go on.
.read loop/setup.sql
CREATE OR REPLACE TABLE documents (source VARCHAR, place VARCHAR, heading VARCHAR, nth BIGINT, text VARCHAR);

CREATE OR REPLACE TABLE reads AS
WITH asked AS (
    SELECT source, reader, place, reader IN ('markdown', 'pdf', 'lines') AS on_disk
    FROM read_json('loop/sources.json') CROSS JOIN UNNEST(places) AS u(place)
), listings AS (                                -- a pattern becomes the files it stands for
    SELECT source, reader, tera_render('list_files.tera', {place: concat('''', replace(place, '''', ''''''), '''')}::JSON, autoescape := false, template_path := 'loop/templates/*.tera') AS statement
    FROM asked WHERE on_disk
), listed AS (
    SELECT source, reader, statement, array_agg(quackapi_selfdispatch(statement)) AS receipts FROM listings GROUP BY ALL
), to_read AS (
    SELECT DISTINCT source, reader, place
    FROM listed CROSS JOIN UNNEST(receipts) AS r(receipt) CROSS JOIN UNNEST(receipt.rows[1].files::VARCHAR[]) AS f(place)
    UNION ALL
    SELECT source, reader, place FROM asked WHERE NOT on_disk
), statements AS (
    SELECT *, tera_render(concat('read_', reader, '.tera'), {source: concat('''', replace(source, '''', ''''''), ''''), place: concat('''', replace(place, '''', ''''''), ''''), word: concat('''', replace(place, '''', '%27'), '''')}::JSON,
                          autoescape := false, template_path := 'loop/templates/*.tera') AS statement
    FROM to_read
), done AS (
    SELECT source, reader, place, statement, array_agg(quackapi_selfdispatch(statement)) AS receipts FROM statements GROUP BY ALL
)
SELECT source, reader, place, receipt.status, coalesce(receipt.error, CASE WHEN receipt.status <> 200 THEN receipt.body END) AS error, statement
FROM done CROSS JOIN UNNEST(receipts) AS r(receipt);

-- A section is known by what it says, so one that was only moved within its page is not new. `new`: not there in the last round.
CREATE OR REPLACE TABLE sections AS
WITH named AS (
    SELECT *, left(md5(concat_ws('|', place, heading, text)), 12) AS section FROM documents WHERE trim(text) <> ''
), seen AS (
    SELECT DISTINCT section, true AS was_there FROM read_csv('loop/seen.csv', header := true, all_varchar := true)
)
SELECT named.*, was_there IS NULL AS new FROM named LEFT JOIN seen USING (section);

-- What was bet on and is still open: the first thing a round looks at.
COPY (
    WITH open_bets AS (
        SELECT * REPLACE (due::VARCHAR AS due), CASE WHEN due::DATE <= current_date THEN 'due' ELSE 'not due yet' END AS when_due
        FROM read_json('loop/ledger.jsonl') WHERE state = 'open'
    ), written AS (
        SELECT coalesce(string_agg(tera_render('bet.tera', b::JSON, autoescape := false, template_path := 'loop/templates/*.tera'), E'\n' ORDER BY due, id), 'None is open.') AS bets
        FROM open_bets AS b
    )
    SELECT tera_render('look_back.tera', w::JSON, autoescape := false, template_path := 'loop/templates/*.tera') FROM written AS w
) TO '.tmp/loop/look_back.md' (FORMAT csv, HEADER false, QUOTE '', DELIMITER '\0', ESCAPE '');

SELECT source, count(DISTINCT place) AS places, count(section) AS sections, count(section) FILTER (new) AS new, sum(length(text)) AS characters FROM sections GROUP BY source ORDER BY source;
SELECT source, place, status, left(error, 300) AS error FROM reads WHERE status <> 200 ORDER BY source, place;
SELECT count(id) AS open_bets, count(id) FILTER (due::DATE <= current_date) AS due FROM read_json('loop/ledger.jsonl') WHERE state = 'open';
