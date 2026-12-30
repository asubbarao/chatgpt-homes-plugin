-- What every route file needs: who may ask, and how a route runs a statement that is not one SELECT. Needs quackapi loaded.
CREATE OR REPLACE AUTH plugin AS API_KEY;

-- A route's own SQL is one statement. CREATE TABLE, COPY and several steps in one transaction are put together as a text and run by
-- quackapi_selfdispatch; whatever comes from outside goes into that text through quoted().
CREATE OR REPLACE MACRO quoted(value) AS concat('''', replace(value::VARCHAR, '''', ''''''), '''');
-- What the text's last statement answered, as JSON rows. If any of it failed, the route fails with what DuckDB said. The receipt goes
-- through a list because a macro puts its argument in wherever it is named: named twice, the text would run twice.
CREATE OR REPLACE MACRO answered(receipt) AS list_transform([receipt], lambda r: CASE WHEN r.status = 200 THEN r.body
  ELSE error(coalesce(r.body->>'$.detail[0].msg', r.error, r.body)) END)[1];
-- The homes of a search that ChatGPT's own SQL may ask are a file: the homes' process writes it, the process of db/serve_sql.sql reads it, and
-- neither can reach into the other. A name is 32 random digits.
CREATE OR REPLACE MACRO saved_file(name) AS CASE WHEN len(name) = 32 AND translate(name, '0123456789abcdef', '') = ''
  THEN concat('data/asked/', name, '.parquet')
  ELSE error('no such homes') END;
