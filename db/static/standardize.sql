-- Any US address as people type it, split into standard parts. Only for scripts and sessions that load it: it installs
-- us_address_standardizer from the DuckDB community repository. Run once per database; load the extension in each session.
--   SELECT standard_address('304 West 92nd Street #6R, New York, New York 10025')
--   {house: 304, street: WEST 92 STREET, unit: 6R, city: NEW YORK, state: NEW YORK, zip_code: 10025}
-- Two spellings of one home give the same house, street and unit; join on those and zip_code.
INSTALL us_address_standardizer FROM community; LOAD us_address_standardizer;
CREATE SCHEMA IF NOT EXISTS us_address;
SELECT load_us_address_data('us_address');  -- its word lists; without them it answers NULL and says nothing

CREATE OR REPLACE MACRO standard_address(address) AS (
  SELECT {
    -- house numbers such as Queens' 12-34 and Wisconsin's N6W23001 are pulled apart by one parser and kept by the other
    'house': CASE WHEN regexp_matches(p.num, '[A-Za-z-]') THEN upper(p.num) ELSE coalesce(s.house_num, p.num) END,
    'street': nullif(concat_ws(' ', s.predir, s.qual, s.pretype, s.name, s.suftype, s.sufdir), ''),
    'unit': CASE WHEN regexp_matches(p.num, '^[NSEW]\d+[NSEW]', 'i') THEN NULL ELSE nullif(regexp_replace(s.unit, '^(APARTMENT|UNIT|SUITE|#)\s*', ''), '') END,
    'city': s.city, 'state': s.state, 'zip_code': coalesce(s.postcode, p.zip)}
  FROM (SELECT standardize_address('us_address.us_lex', 'us_address.us_gaz', 'us_address.us_rules', address) AS s, parse_address(address) AS p)
);
