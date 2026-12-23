-- Two routes only the speed tests have: which routes there are, and a text run as quackapi_selfdispatch runs it, on a connection of
-- its own that is closed afterwards, so that a transaction left open is undone. perf/scenario.ts asks for plans with it.
CREATE GROUP test WITH (prefix='/test', auth=plugin);
CREATE ROUTE test_routes GET '/routes' GROUP test AS SELECT pattern AS path, handler FROM quackapi_routes() WHERE NOT starts_with(pattern, '/test/') ORDER BY pattern;
CREATE ROUTE test_run POST '/run' GROUP test BODY TYPE '{"sql":"VARCHAR"}' AS SELECT r.status AS status, r.body AS body FROM (SELECT quackapi_selfdispatch($body.sql) AS r);
-- Stands in for quackapi_selfdispatch when a route is only to say what it would run.
CREATE MACRO would_run(text) AS CASE WHEN text IS NOT NULL THEN error(concat('WOULD RUN ', text)) ELSE {'status': 200, 'body': '', 'error': '', 'columns': [{'name': '', 'type': ''}]} END;
