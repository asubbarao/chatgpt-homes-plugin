-- Carries on with whatever a stopped server left unfinished. Run once at start, after db/load.sql, by db/serve_homes.sql, which
-- sets the variable `closed`: the sources that refuse this host (HOMES_CLOSED_SOURCES=apartmentlist,...).
DELETE FROM geocodes WHERE looked_up_at IS NULL;  -- addresses a stopped server was asking about: nobody is now
-- Points taken before a match on another street was refused, and before a record's point only stood in for the Census Bureau's: looked up again.
DELETE FROM geocodes WHERE looked_up_at < TIMESTAMPTZ '2026-12-22 22:40:00+00';

-- A closed source is asked for nothing from here, and every answer says it is missing. One taken off the list since is open again.
UPDATE fetch_sources SET closed_until = NULL, closed_because = NULL WHERE closed_because = 'not read from this host';
UPDATE fetch_sources SET closed_until = now() + INTERVAL 10 YEARS, closed_because = 'not read from this host'
  WHERE list_contains(getvariable('closed'), source);
-- A file of home records is held in memory while it is read, so a small machine reads fewer at once (HOMES_RECORDS_AT_ONCE).
-- Unset, the variable is NULL, and least passes over it.
UPDATE fetch_sources SET at_once = least(at_once, getvariable('records_at_once')) WHERE source = 'realestatedataset';
-- The tasks follow the list: what waits for a site closed just now ends, as db/0_control.sql ends it for the others, and what
-- failed for a site that is open again may be asked for at once.
UPDATE fetch_tasks t SET state = 'failed', finished_at = now(), landed = nextval('landings'), error = s.closed_because, due_again = s.closed_until
FROM fetch_sources s WHERE s.source = t.source AND t.state = 'due' AND s.closed_until > now();
UPDATE fetch_tasks t SET due_again = now() FROM fetch_sources s
WHERE s.source = t.source AND t.state = 'failed' AND t.error = 'not read from this host' AND s.closed_until IS NULL;
