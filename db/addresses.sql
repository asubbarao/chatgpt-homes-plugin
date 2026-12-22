-- One spelling per street, building and city, so that the same home from two sources meets. Needs nothing.

-- '15101 Royal Creek Drive' and '15101 Royal Creek Dr.' are both '15101royalcreekdr'; '12 County Road 189' and '12 CR 189' are
-- '12cr189', '5 First Street' and '5 1st St' are '51stst', '9 Saint Marks Pl' and '9 St. Marks Place' are '9stmarkspl'.
CREATE OR REPLACE MACRO street_key(street) AS array_to_string(list_transform(
  string_split(regexp_replace(regexp_replace(lower(street), '[^a-z0-9 ]', '', 'g'), '\bcounty (road|rd)\b', 'cr', 'g'), ' '),
  lambda word: coalesce(MAP {'street': 'st', 'drive': 'dr', 'road': 'rd', 'avenue': 'ave', 'boulevard': 'blvd', 'lane': 'ln', 'parkway': 'pkwy',
                             'court': 'ct', 'place': 'pl', 'circle': 'cir', 'highway': 'hwy', 'trail': 'trl', 'terrace': 'ter',
                             'square': 'sq', 'plaza': 'plz', 'cove': 'cv', 'crossing': 'xing', 'expressway': 'expy', 'freeway': 'fwy',
                             'north': 'n', 'south': 's', 'east': 'e', 'west': 'w', 'northeast': 'ne', 'northwest': 'nw', 'southeast': 'se', 'southwest': 'sw', 'apt': '', 'unit': '', 'suite': '', 'ste': '', 'saint': 'st',
                             'first': '1st', 'second': '2nd', 'third': '3rd', 'fourth': '4th', 'fifth': '5th', 'sixth': '6th', 'seventh': '7th', 'eighth': '8th', 'ninth': '9th', 'tenth': '10th'}[word], word)), '');

-- An address key ('4633douglasst|68117') without the kind of street at its end: a site that writes '4633 Douglas' means the same home.
CREATE OR REPLACE MACRO untyped_key(address_key) AS regexp_replace(address_key, '(st|dr|rd|ave|blvd|ln|pkwy|ct|pl|cir|hwy|trl|ter|sq|plz|cv|xing|way)\|', '|');

-- What a listing calls a room in somebody's home, or a share or some weeks of one: neither has the price of a home.
CREATE OR REPLACE MACRO is_room(title) AS coalesce(regexp_matches(title, '(?i)\b(rooms? for rent|roommates? wanted|seeking (a )?roommates?|private (bed)?room (in|for|and|&))( |$)')
  OR regexp_matches(title, '(?i)\bco-?living\b') AND NOT regexp_matches(title, '(?i)\b[2-9] ?(br|bd|bed)'), false);
CREATE OR REPLACE MACRO is_share(words) AS coalesce(regexp_matches(words, '(?i)\b(fractional|time-?shares?|(quarter|\d+th)[ -]share|interval ownership|w(ee)?ks? #?\d+)\b|/w\d+\b'), false);

-- The building an address is in: '304 W 92nd St UNIT 6R' and '304 West 92nd Street' are both '304w92ndst'.
CREATE OR REPLACE MACRO building_key(street) AS street_key(regexp_replace(street, '(?i)(\s*#|,|\s+(apt|unit|suite|ste|lot|spc|trlr)\b).*$', ''));

-- 'St. Louis' and 'Saint Louis' are both 'st louis'; 'New York City' and 'New York (Manhattan)' are 'new york', 'Montclair Twp.' is 'montclair'.
CREATE OR REPLACE MACRO city_key(name) AS regexp_replace(regexp_replace(regexp_replace(trim(regexp_replace(regexp_replace(lower(name), '[.'']', '', 'g'), '\s+', ' ', 'g')),
  '( twp| \(.*\))$', ''), '^saint ', 'st '), '^new york city$', 'new york');

-- The same names as sites write them in an address: 'st-louis' and 'mo'.
CREATE OR REPLACE MACRO city_slug(name) AS trim(regexp_replace(city_key(name), '[^a-z0-9]+', '-', 'g'), '-');
CREATE OR REPLACE MACRO state_slug(name) AS regexp_replace(lower(name), '[^a-z]', '', 'g');
