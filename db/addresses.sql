-- One spelling per street, building and city, so that the same home from two sources meets. Needs nothing.

-- '15101 Royal Creek Drive' and '15101 Royal Creek Dr.' are both '15101royalcreekdr'.
CREATE OR REPLACE MACRO street_key(street) AS array_to_string(list_transform(
  string_split(regexp_replace(lower(street), '[^a-z0-9 ]', '', 'g'), ' '),
  lambda word: coalesce(MAP {'street': 'st', 'drive': 'dr', 'road': 'rd', 'avenue': 'ave', 'boulevard': 'blvd', 'lane': 'ln', 'parkway': 'pkwy',
                             'court': 'ct', 'place': 'pl', 'circle': 'cir', 'highway': 'hwy', 'trail': 'trl', 'terrace': 'ter',
                             'square': 'sq', 'plaza': 'plz', 'cove': 'cv', 'crossing': 'xing', 'expressway': 'expy', 'freeway': 'fwy',
                             'north': 'n', 'south': 's', 'east': 'e', 'west': 'w', 'northeast': 'ne', 'northwest': 'nw', 'southeast': 'se', 'southwest': 'sw', 'apt': '', 'unit': '', 'suite': '', 'ste': ''}[word], word)), '');

-- The building an address is in: '304 W 92nd St UNIT 6R' and '304 West 92nd Street' are both '304w92ndst'.
CREATE OR REPLACE MACRO building_key(street) AS street_key(regexp_replace(street, '(?i)(\s*#|,|\s+(apt|unit|suite|ste|lot|spc|trlr)\b).*$', ''));

-- 'St. Louis' and 'Saint Louis' are both 'st louis'.
CREATE OR REPLACE MACRO city_key(name) AS trim(regexp_replace(regexp_replace(lower(name), '[.'']', '', 'g'), '^saint ', 'st '));
