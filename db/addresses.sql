-- One spelling per street, building and city, so that the same home from two sources meets. Needs nothing.

-- An address as its words, each spelled one way: Drive is dr, North is n, County Road, County Rd and Co Rd are cr, Farm to Market Road is fm,
-- State Highway 95, SH 95, Route 9, US-9 and Vermont Route 100 are hwy and the number, Saint is st, First is 1st, Mount is mt, and Apt, Suite, Lot
-- and # are all 'unit'. '41-08' is '4108' as in Queens, '1 1/2' is '1half', 'Unit 04' is unit 4.
CREATE OR REPLACE MACRO address_words(street) AS list_filter(list_transform(
  string_split(regexp_replace(
  regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(lower(street),
    '#', ' unit ', 'g'), '\b(us|al|ak|az|ar|ca|co|ct|de|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|'
    'tn|tx|ut|vt|va|wa|wv|wi|wy)-(\d+)\b', 'hwy \2', 'g'), '^\s*(\d+)-(\d+)\b', '\1\2'), '^\s*(\d+) 1/2\b', '\1half'), '[^a-z0-9 ]', '', 'g'),
    '\b(county (road|rd)|co rd)\b', 'cr', 'g'), '\bfarm to market( road| rd)?\b', 'fm', 'g'), '\bmartin luther king( jr| junior)?\b', 'mlk', 'g'),
    '\b((us|u s|state|alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|'
    'kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|'
    'new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|'
    'washington|west virginia|wisconsin|wyoming|al|ak|az|ar|ca|co|ct|de|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|'
    'or|pa|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy) )?(route|rte|rt|highway|hwy|sr|sh) (\d+)\b', 'hwy \4', 'g'), '\b0+(\d)', '\1', 'g'), ' '),
  lambda word: coalesce(MAP {'street': 'st', 'drive': 'dr', 'road': 'rd', 'avenue': 'ave', 'boulevard': 'blvd', 'lane': 'ln', 'parkway': 'pkwy', 'pky': 'pkwy',
  'av': 'ave', 'lp': 'loop', 'alley': 'aly',
                             'court': 'ct', 'place': 'pl', 'circle': 'cir', 'highway': 'hwy', 'trail': 'trl', 'terrace': 'ter',
                             'square': 'sq', 'plaza': 'plz', 'cove': 'cv', 'crossing': 'xing', 'expressway': 'expy', 'freeway': 'fwy', 'point': 'pt',
                             'bend': 'bnd',
                             'north': 'n', 'south': 's', 'east': 'e', 'west': 'w', 'northeast': 'ne', 'northwest': 'nw', 'southeast': 'se', 'southwest': 'sw',
                             'apt': 'unit', 'apartment': 'unit', 'suite': 'unit', 'ste': 'unit', 'lot': 'unit', 'spc': 'unit', 'trlr': 'unit',
                             'penthouse': 'ph',
                             'saint': 'st', 'mount': 'mt', 'fort': 'ft',
                             'first': '1st', 'second': '2nd', 'third': '3rd', 'fourth': '4th', 'fifth': '5th', 'sixth': '6th', 'seventh': '7th',
                             'eighth': '8th', 'ninth': '9th', 'tenth': '10th',
                             'eleventh': '11th', 'twelfth': '12th', 'thirteenth': '13th', 'fourteenth': '14th', 'fifteenth': '15th', 'sixteenth': '16th',
                             'seventeenth': '17th',
                             'eighteenth': '18th', 'nineteenth': '19th', 'twentieth': '20th'}[word], word)),
  lambda word: word <> '');

-- One spelling of an address, in five parts with a space between: house number, street name, kind of street, direction, unit; '-' for a
-- part it does not have. '15101 Royal Creek Drive' and '15101 Royal Creek Dr.' are both '15101 royalcreek dr - -'; '304 W 92nd St UNIT 6R' and
-- '304 West 92nd Street #6R' are '304 92nd st w 6r'; '12 County Road 189' and '12 CR 189' are '12 189 cr - -'; '1600 5th St NW' and
-- '1600 NW 5th Street' are '1600 5th st nw -'. The parts are kept apart so that '34 3rd St' is not '3 43rd St', and so that two addresses
-- can be asked which part they differ in. A word or number a site wrote twice ('990 990 Washington St', '9th ST St') counts once, and a
-- town after the street ('7 Cedar St Montclair, NJ') is left out.
CREATE OR REPLACE MACRO street_key(street) AS (
  WITH a AS (SELECT address_words(street) AS all_words),
  b AS (SELECT list_filter(all_words, lambda word, i: i = 1 OR word <> all_words[i - 1]) AS words FROM a),
  -- '5th Avenue' has no house number: an ordinal names the street
  c AS (SELECT CASE WHEN regexp_matches(words[1], '^\d') AND NOT regexp_matches(words[1], '^\d+(st|nd|rd|th)$') THEN words[1] ELSE '-' END AS house,
    CASE WHEN regexp_matches(words[1], '^\d') AND NOT regexp_matches(words[1], '^\d+(st|nd|rd|th)$') THEN words[2:] ELSE words END AS after_house FROM b),
  d AS (SELECT house, CASE WHEN list_contains(after_house, 'unit') THEN after_house[:list_position(after_house, 'unit') - 1] ELSE after_house END AS road,
               CASE WHEN list_contains(after_house, 'unit')
                 THEN array_to_string(list_filter(after_house[list_position(after_house, 'unit') + 1:], lambda word: word <> 'unit'), '') END AS marked FROM c),
  -- a numbered road names its kind first ('cr 189'); any other street names it last, and 'St Marks' or 'Avenue B' with nothing after has none
  -- with a direction before it ('N Highway 183') it is numbered all the same
  d2 AS (SELECT house, marked, CASE WHEN len(road) > 2 AND road[1] IN ('n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw') AND road[2] IN ('cr', 'fm', 'hwy')
    AND regexp_matches(road[3], '^\d') THEN road[1] ELSE '' END AS before,
                CASE WHEN len(road) > 2 AND road[1] IN ('n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw') AND road[2] IN ('cr', 'fm', 'hwy')
                  AND regexp_matches(road[3], '^\d') THEN road[2:] ELSE road END AS road FROM d),
  e AS (SELECT *, len(road) > 1 AND road[1] IN ('cr', 'fm', 'hwy') AND regexp_matches(road[2], '^\d') AS numbered,
               len(road) + 1 - nullif(list_position(list_transform(list_reverse(road[2:]), lambda word: word
               IN ('st', 'dr', 'rd', 'ave', 'blvd', 'ln', 'pkwy', 'ct', 'pl', 'cir', 'hwy', 'trl', 'ter',
                 'sq', 'plz', 'cv', 'xing', 'expy', 'fwy', 'way', 'loop', 'pt', 'bnd', 'cr', 'fm', 'aly', 'run', 'pike', 'pass', 'row', 'path')), true),
                 0) AS kind_at FROM d2),
  -- a street with no kind may still end in its direction ('3234 Gladstone S', '19 E 1500 S'); 'Avenue S' is a name
  e2 AS (SELECT *, kind_at IS NULL AND NOT numbered AND len(road) > 1 AND road[-1] IN ('n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw')
    AND road[-2] NOT IN ('ave', 'n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw') AS trails FROM e),
  f AS (SELECT house, marked, before, CASE WHEN numbered THEN [road[2]] WHEN trails THEN road[:-2] WHEN kind_at IS NULL THEN road ELSE road[:kind_at - 1]
    END AS name_words,
               CASE WHEN numbered THEN road[1] WHEN kind_at IS NULL THEN '-' ELSE road[kind_at] END AS kind,
               CASE WHEN numbered THEN road[3:] WHEN trails THEN road[-1:] WHEN kind_at IS NULL THEN [] ELSE road[kind_at + 1:] END AS tail FROM e2),
  g AS (SELECT *, len(name_words) > 1 AND name_words[1] IN ('n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw') AS leads,
    coalesce(tail[1] IN ('n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'), false) AS follows FROM f)
  SELECT CASE WHEN street IS NOT NULL THEN concat_ws(' ', house,
    coalesce(nullif(array_to_string(CASE WHEN leads THEN name_words[2:] ELSE name_words END, ''), ''), '-'), kind,
    coalesce(nullif(concat(CASE WHEN leads THEN name_words[1] ELSE before END, CASE WHEN follows THEN tail[1] ELSE '' END), ''), '-'),
    -- what follows the kind of street is a unit when it has a number, is one letter, or is a word for a part of a house; otherwise it is the town
    -- and it comes before a marked unit ('Bldg 5 Apt 103' is unit 5.103, which is not Bldg 6's 103)
    coalesce(nullif(concat_ws('.', nullif(array_to_string(list_filter(CASE WHEN follows THEN tail[2:] ELSE tail END,
      lambda word: regexp_matches(word, '\d') OR len(word) = 1 OR word IN ('rear', 'front', 'upper', 'lower', 'ph', 'bsmt', 'basement')), ''), ''),
      nullif(marked, '')), ''), '-')) END FROM g);

-- The parts of an address key ('4633 douglas st - -|68117').
CREATE OR REPLACE MACRO key_house(address_key) AS split_part(address_key, ' ', 1);
CREATE OR REPLACE MACRO key_name(address_key) AS split_part(address_key, ' ', 2);
CREATE OR REPLACE MACRO key_kind(address_key) AS split_part(address_key, ' ', 3);
CREATE OR REPLACE MACRO key_direction(address_key) AS split_part(address_key, ' ', 4);
CREATE OR REPLACE MACRO key_unit(address_key) AS split_part(split_part(address_key, ' ', 5), '|', 1);
-- The same key whatever kind of street it names: a site that writes '4633 Douglas' means the home at '4633 Douglas Street'.
CREATE OR REPLACE MACRO untyped_key(address_key) AS concat_ws(' ', key_house(address_key), key_name(address_key), key_unit(address_key),
  split_part(address_key, '|', 2));
-- Is this address on the street somebody named ('Lake Shore Drive', '400 Elm', 'elm st')? Both are keys. The whole name, so that Elm is
-- not Elmwood, and the same house number if one was given, so that 400 Elm is not 1400 Elm.
-- A kind of street or a direction that only one of the two gives does not count against them: a site that writes '4633 Douglas'
-- or '304 92nd St' is on Douglas Street and on West 92nd Street.
CREATE OR REPLACE MACRO on_street(address_key, asked_key) AS key_name(address_key) = key_name(asked_key) AND key_house(asked_key)
  IN ('-', key_house(address_key))
  AND coalesce(nullif(key_kind(asked_key), '-') = nullif(key_kind(address_key), '-'), true)
  AND coalesce(nullif(key_direction(asked_key), '-') = nullif(key_direction(address_key), '-'), true);

-- What a listing calls a room in somebody's home, or a share or some weeks of one: neither has the price of a home.
CREATE OR REPLACE MACRO is_room(title) AS coalesce(regexp_matches(title,
  '(?i)\b(rooms? for rent|roommates? wanted|seeking (an? )?(\w+ )?roommates?|private (bed)?room (in|for|and|&))( |$)')
  OR regexp_matches(title, '(?i)\bco-?living\b') AND NOT regexp_matches(title, '(?i)\b[2-9] ?(br|bd|bed)'), false);
CREATE OR REPLACE MACRO is_share(words) AS coalesce(regexp_matches(words,
  '(?i)\b(fractional|time-?shares?|(quarter|\d+th)[ -]share|interval ownership|w(ee)?ks? #?\d+)\b|/w\d+\b'), false);

-- The building an address is in: '304 W 92nd St UNIT 6R' and '304 West 92nd Street' are both '304 92nd st w -'.
CREATE OR REPLACE MACRO building_key(street) AS regexp_replace(street_key(street), ' [^ ]+$', ' -');

-- 'St. Louis' and 'Saint Louis' are both 'st louis'; 'New York City' and 'New York (Manhattan)' are 'new york', 'Montclair Twp.' is 'montclair',
-- 'Winston-Salem' is 'winston salem', 'Ft. Worth' is 'fort worth', 'Mt Vernon' is 'mount vernon', 'Cañon City' is 'canon city'. db/static/data holds keys made
-- with this: after a change run db/static/4_build.sql again.
CREATE OR REPLACE MACRO city_key(name) AS regexp_replace(
  regexp_replace(regexp_replace(
  regexp_replace(regexp_replace(trim(regexp_replace(regexp_replace(strip_accents(lower(name)), '[.'']', '', 'g'), '[\s-]+', ' ', 'g')),
  '( twp| \(.*\))$', ''), '\bsaint\b', 'st', 'g'), '\bft\b', 'fort', 'g'), '\bmt\b', 'mount', 'g'), '^new york city$', 'new york');

-- The same names as sites write them in an address: 'st-louis' and 'mo'.
CREATE OR REPLACE MACRO city_slug(name) AS trim(regexp_replace(city_key(name), '[^a-z0-9]+', '-', 'g'), '-');
CREATE OR REPLACE MACRO state_slug(name) AS regexp_replace(lower(name), '[^a-z]', '', 'g');
