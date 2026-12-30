-- Step 4 of the static layer: every landed source becomes one dataset, db/static/data/us. Needs no network.
--
-- Each source is first put into the same few columns (parts 1 to 4). The last statement is the transformation itself: it
-- unions them all, finds the state and ZIP code each thing is in, and writes one table. `kind` says what a row is:
--   something to be near   school, college, grocery, small_grocery, pharmacy, hospital, library, park, nature_reserve,
--                          playground, dog_park, train_station, bus_stop, ferry_terminal, airport
--   an area                country, state, metro, county, school_district, neighborhood, city, town (a township or borough), zip: with how many homes it has
-- (homes), and for a ZIP code what is in it (zip_facts)
--   a name people use      city_name: which ZIP codes 'st louis' means (zip_codes, in the order worth reading them)
--   a line on the map      transit_line
.read db/static/0_setup.sql
.read db/addresses.sql
CREATE OR REPLACE TEMP MACRO tile_x(lon) AS floor(lon / 0.15)::INTEGER;  -- the map tiles of db/4_map.sql
CREATE OR REPLACE TEMP MACRO tile_y(lat) AS floor(lat / 0.075)::INTEGER;
CREATE OR REPLACE TEMP MACRO tidy(name) AS nullif(trim(regexp_replace(regexp_replace(name, '&(amp;)+', '&', 'gi'), '\s+', ' ', 'g')), '');  -- '&amp;amp;' too
-- 'FOOD LION 100' is 'Food Lion': some lists shout, and number the branches of a chain
CREATE OR REPLACE TEMP MACRO calm(name) AS CASE WHEN name = upper(name)
  THEN array_to_string(list_transform(string_split(lower(name), ' '), lambda w: CASE WHEN w IN ('cvs', 'ihop', 'ymca', 'ywca', 'ii', 'iii', 'iga', 'heb')
  THEN upper(w) ELSE upper(w[1]) || w[2:] END), ' ') ELSE name END;
CREATE OR REPLACE TEMP MACRO branch(name) AS coalesce(tidy(regexp_replace(name, '(\s+(#|no\.?|store|t-)?\s*[a-z]{0,2}-?\d+)+$', '', 'i')), tidy(name));
-- 50 states and DC
CREATE OR REPLACE TEMP TABLE states AS SELECT DISTINCT STATEFP AS fips, STUSPS AS state, STATE_NAME AS state_name
  FROM 'data/static/landed/county_shapes.parquet' WHERE STATEFP <= '56';
CREATE OR REPLACE TEMP TABLE found (kind VARCHAR, name VARCHAR, detail VARCHAR, latitude DOUBLE, longitude DOUBLE, outline BOOLEAN, source VARCHAR,
    -- only for schools
    level VARCHAR, low_grade VARCHAR, high_grade VARCHAR, students INTEGER, students_per_teacher DOUBLE, run_by VARCHAR, test_rank UTINYINT,
    reading_percent UTINYINT, math_percent UTINYINT, graduation_percent UTINYINT);

-- 1. PLACES TO BE NEAR. For parks there is more than one row each: a home next to a big park is near it however far its
-- middle is, so rows with outline = true repeat the park about every 300 metres of its edge (a nature reserve every 800).
-- The nearest row of a kind is then the nearest place; to count places, count the rows with outline = false.


-- Schools (National Center for Education Statistics). detail: who runs it, and for public schools the level and grades.
-- students, and students for each teacher, are of the same school year; NULL where the state did not report them.
-- The level by the official word, and for a school of nearly every grade by what it spans, so that asking for 'high' finds it.
CREATE OR REPLACE TEMP MACRO taught(level, low, high) AS CASE WHEN level IN ('Prekindergarten', 'Elementary', 'Middle', 'High', 'Secondary') THEN lower(level)
  WHEN high IN ('11', '12', '13') THEN CASE WHEN low IN ('PK', 'KG', '01', '02', '03', '04', '05') THEN 'elementary to high' ELSE 'middle to high' END END;
-- How its students did in the state's own tests (EDFacts, 2018-19, the last year open to everybody and untouched by the
-- pandemic). Every state has its own test, so a school is only ranked against those of its state and level: 100 is the best.
CREATE OR REPLACE TEMP TABLE results AS
SELECT NCESSCH, LEAID, tested, round(100 * percent_rank() OVER (PARTITION BY LEAID[1:2], level ORDER BY score))::UTINYINT AS test_rank,
  round(read_percent)::UTINYINT AS reading_percent, round(math_percent)::UTINYINT AS math_percent
FROM (SELECT NCESSCH, LEAID, taught(g.LEVEL, GSLO, GSHI) AS level, greatest(read_tested, math_tested) AS tested, CASE WHEN read_percent >= 0 THEN read_percent
  END AS read_percent, CASE WHEN math_percent >= 0 THEN math_percent END AS math_percent,
             coalesce(read_percent + math_percent, 2 * read_percent, 2 * math_percent) AS score
      -- one year for each state; Vermont has only 2020-21
      FROM 'data/static/landed/school_results.parquet' JOIN 'data/static/landed/school_grades.parquet' g USING (NCESSCH)
        WHERE year = CASE WHEN NCESSCH[1:2] = '50' THEN 2020 ELSE 2018 END)
WHERE tested >= 20 AND score IS NOT NULL;
-- A school for children who cannot go to an ordinary one is a kind of its own, special_school, so that "a school nearby"
-- never means a detention centre, a hospital school or a school for dropouts. The Department of Education says which
-- public schools are alternative or for special education; a name says it for the rest.
CREATE OR REPLACE TEMP MACRO set_apart(type, name) AS CASE
  WHEN regexp_matches(name, '\b(juvenile|detention|correctional|youth services|youth center|jail|prison)\b', 'i') THEN 'detention'
  WHEN type = 'Special Education School' THEN 'special education'
  WHEN regexp_matches(name, '\b(school for the (deaf|blind)|(deaf|blind) school)\b', 'i') THEN 'special education'
  WHEN type = 'Alternative School' THEN 'alternative'
  WHEN regexp_matches(name, '\b(residential treatment|hospital|homebound|credit recovery|re-?engagement|dropout)\b', 'i') THEN 'alternative' END;
INSERT INTO found BY NAME
SELECT CASE WHEN set_apart(SCH_TYPE_TEXT, NAME) IS NULL THEN 'school' ELSE 'special_school' END AS kind, calm(tidy(NAME)) AS name,
  concat_ws(', ', set_apart(SCH_TYPE_TEXT, NAME), CASE WHEN CHARTER_TEXT = 'Yes' THEN 'public charter' ELSE 'public' END, taught(g.LEVEL, GSLO, GSHI),
         CASE WHEN regexp_matches(GSLO || GSHI, '^(PK|KG|\d\d){2}$') THEN 'grades ' || ltrim(GSLO, '0') || '-' || ltrim(GSHI, '0') END) AS detail,
           LAT AS latitude, LON AS longitude, false AS outline, 'nces' AS source,
       taught(g.LEVEL, GSLO, GSHI) AS level, CASE WHEN regexp_matches(GSLO, '^(PK|KG|\d\d)$') THEN ltrim(GSLO, '0') END AS low_grade,
       CASE WHEN regexp_matches(GSHI, '^(PK|KG|\d\d)$') THEN ltrim(GSHI, '0') END AS high_grade,
       STUDENT_COUNT AS students, CASE WHEN STUDENT_COUNT > 0 AND TEACHERS >= 1 AND STUDENT_COUNT / TEACHERS < 60 THEN round(STUDENT_COUNT / TEACHERS, 1)
         END AS students_per_teacher, calm(tidy(g.LEA_NAME)) AS run_by, test_rank, reading_percent, math_percent, graduation_percent
FROM 'data/static/landed/public_schools.parquet' JOIN 'data/static/landed/school_grades.parquet' g USING (NCESSCH)
LEFT JOIN (SELECT NCESSCH, STUDENT_COUNT FROM 'data/static/landed/school_students.parquet') USING (NCESSCH)
  LEFT JOIN (SELECT NCESSCH, TEACHERS FROM 'data/static/landed/school_teachers.parquet') USING (NCESSCH)
LEFT JOIN results USING (NCESSCH) LEFT JOIN 'data/static/landed/school_graduation.parquet' USING (NCESSCH)
WHERE SY_STATUS_TEXT NOT IN ('Closed', 'Inactive', 'Future') AND g.LEVEL NOT IN ('Adult Education', 'Not applicable');
INSERT INTO found (kind, name, detail, latitude, longitude, outline, source) SELECT CASE WHEN set_apart(NULL, NAME) IS NULL THEN 'school' ELSE 'special_school'
  END, calm(tidy(NAME)), concat_ws(', ', set_apart(NULL, NAME), 'private'), LAT, LON, false, 'nces' FROM 'data/static/landed/private_schools.parquet';
INSERT INTO found (kind, name, detail, latitude, longitude, outline, source) SELECT 'college', calm(tidy(NAME)), NULL, LAT, LON, false, 'nces'
  FROM 'data/static/landed/colleges.parquet';

-- Food stores (USDA, the stores that take SNAP, which nearly every supermarket does). Corner shops are their own kind.
INSERT INTO found (kind, name, detail, latitude, longitude, outline, source)
SELECT CASE WHEN Store_Type = 'Grocery Store' THEN 'small_grocery' ELSE 'grocery' END, calm(branch(Store_Name)), CASE Store_Type
  WHEN 'Supermarket' THEN 'supermarket' WHEN 'Super Store' THEN 'superstore' END, Latitude, Longitude, false, 'usda'
-- a web shop is nowhere
FROM 'data/static/landed/food_stores.parquet' WHERE Store_Type IN ('Supermarket', 'Super Store', 'Grocery Store')
  AND NOT regexp_matches(Store_Name, '^www\.|\.(com|net|org)\b', 'i');

-- Transit stops (US DOT National Transit Map: the agencies' own feeds). A station is one row, not one per platform or door.
CREATE OR REPLACE TEMP TABLE stops AS
SELECT feed_id, stop_id, stop_name, stop_lat, stop_lon, ntd_id, stop_type_text AS mode, coalesce(nullif(location_type, 'Null'), '') AS place,
  nullif(nullif(parent_station, ''), 'Null') AS parent
FROM 'data/static/landed/transit_stops.parquet' WHERE stop_lat BETWEEN 18 AND 72;
CREATE OR REPLACE TEMP TABLE boarding AS
SELECT s.* REPLACE (concat_ws(';', nullif(s.mode, ''), p.modes) AS mode) FROM stops s
LEFT JOIN (SELECT feed_id, parent AS stop_id, string_agg(DISTINCT mode, ';') AS modes FROM stops WHERE parent IS NOT NULL GROUP BY ALL) p USING (feed_id,
  stop_id)
WHERE place IN ('', '0', '1')
  AND NOT EXISTS (FROM stops up WHERE up.feed_id = s.feed_id AND up.stop_id = s.parent AND up.place = '1');  -- the platform of a station that has a row itself
DROP TABLE stops;
CREATE OR REPLACE TEMP TABLE agencies AS SELECT NTAD_NTD_ID AS ntd_id, min(coalesce(nullif(Common_Name, ''), Agency_Name)) AS agency
  FROM 'data/static/landed/transit_agencies.parquet' GROUP BY ALL;
INSERT INTO found (kind, name, detail, latitude, longitude, outline, source)
SELECT 'train_station', min(calm(tidy(stop_name))),
       concat_ws(', ', CASE WHEN bool_or(contains(mode, 'Subway')) THEN 'subway' END, CASE WHEN bool_or(contains(mode, 'Tram,')) THEN 'light rail' END,
       CASE WHEN bool_or(contains(mode, '"Rail"')) THEN 'rail' END, CASE WHEN bool_or(regexp_matches(mode, 'Cable tram|Monorail|Funicular'))
       THEN 'cable car or monorail' END),
       avg(stop_lat), avg(stop_lon), false, 'ntm'
FROM boarding WHERE regexp_matches(mode, 'Subway|Tram,|"Rail"|Cable tram|Monorail|Funicular')
GROUP BY lower(regexp_replace(stop_name, '(?i)\W+(north|south|east|west|in|out)bound.*$|\s+station$', '')), round(stop_lat, 2), round(stop_lon, 2);
INSERT INTO found (kind, name, detail, latitude, longitude, outline, source)
SELECT 'ferry_terminal', min(calm(tidy(stop_name))), NULL, avg(stop_lat), avg(stop_lon), false, 'ntm' FROM boarding WHERE contains(mode, 'Ferry')
  GROUP BY round(stop_lat, 3), round(stop_lon, 3);
INSERT INTO found (kind, name, detail, latitude, longitude, outline, source)
SELECT 'bus_stop', calm(tidy(stop_name)), min(agency), min_by(stop_lat, (stop_lat, stop_lon)), min_by(stop_lon, (stop_lat, stop_lon)), false, 'ntm'
  FROM boarding LEFT JOIN agencies USING (ntd_id) WHERE regexp_matches(mode, 'Bus"|Trolleybus')
GROUP BY calm(tidy(stop_name)), round(stop_lat, 4), round(stop_lon, 4);
DROP TABLE boarding; DROP TABLE agencies;

-- Amtrak runs no feed that the National Transit Map holds; its stations come from US DOT directly. Not its bus stops.
INSERT INTO found (kind, name, detail, latitude, longitude, outline, source)
SELECT 'train_station', regexp_replace(tidy(StationName), ', [A-Z]{2}$', ''), 'rail, Amtrak', lat, lon, false, 'amtrak'
  FROM 'data/static/landed/amtrak_stations.parquet' a
WHERE StnType = 'TRAIN' AND NOT starts_with(StaType, 'Curbside Bus')
  AND NOT EXISTS (FROM found f WHERE f.kind = 'train_station' AND f.latitude BETWEEN a.lat - 0.003 AND a.lat + 0.003
    AND f.longitude BETWEEN a.lon - 0.004 AND a.lon + 0.004);

-- Where it shares a station that the feeds do hold, the station says so: the railway station there if there is one, else the nearest stop.
UPDATE found SET detail = concat_ws(', ', detail, 'Amtrak') WHERE rowid IN (
  SELECT arg_min(f.rowid, CASE WHEN regexp_matches(f.detail, '(^|, )rail') THEN 0 ELSE 1 END + abs(f.latitude - a.lat) + abs(f.longitude - a.lon))
  FROM 'data/static/landed/amtrak_stations.parquet' a JOIN found f ON f.kind = 'train_station' AND f.source = 'ntm'
    AND f.latitude BETWEEN a.lat - 0.003 AND a.lat + 0.003 AND f.longitude BETWEEN a.lon - 0.004 AND a.lon + 0.004
  WHERE StnType = 'TRAIN' AND NOT starts_with(StaType, 'Curbside Bus') GROUP BY a.lat, a.lon);

-- What the feeds miss, from OpenStreetMap by way of Overture Maps: only where the feeds have nothing of the kind within
-- about 300 metres for stops and 600 for stations. Stations only of the
-- railways that carry passengers from place to place: most of the others are museum railways.
CREATE OR REPLACE TEMP TABLE mapped AS
SELECT CASE WHEN class = 'bus_stop' THEN 'bus_stop' WHEN class = 'ferry_terminal' THEN 'ferry_terminal' ELSE 'train_station' END AS kind, tidy(name) AS name,
       CASE WHEN class = 'subway_station' THEN 'subway' WHEN tags['station'] = 'light_rail' THEN 'light rail' WHEN class IN ('railway_station', 'railway_halt')
         THEN 'rail' ELSE coalesce(tags['operator'], tags['network']) END AS detail,
       latitude, longitude, CASE WHEN class IN ('bus_stop', 'ferry_terminal') THEN 0.003 ELSE 0.006 END AS cell
FROM 'data/static/landed/overture_transit.parquet'
WHERE CASE WHEN class IN ('bus_stop', 'ferry_terminal') THEN true ELSE (class IN ('railway_station', 'railway_halt', 'subway_station') AND name IS NOT NULL
  AND regexp_matches(concat_ws(';', tags['network'], tags['operator']),
    '\b(ARR|Alaska Railroad|Brightline|CTrail|Shore Line East|Tri-Rail|Metrolink|SMART|VRE|LIRR|MBTA|BART|NJ Transit|SacRT|RTD|Metro Transit|AirTrain|Las '
    'Vegas Monorail)\b')
  AND coalesce(tags['usage'], '') <> 'tourism' AND coalesce(tags['tourism'], '') = '' AND coalesce(tags['historic'], '') = ''
    AND coalesce(tags['station'], '') NOT IN ('miniature', 'funicular')) END;
CREATE OR REPLACE TEMP TABLE covered AS
SELECT DISTINCT kind, floor(latitude / cell)::INTEGER + dy AS y, floor(longitude / cell)::INTEGER + dx AS x
FROM (SELECT *, CASE WHEN kind = 'train_station' THEN 0.006 ELSE 0.003 END AS cell FROM found WHERE source IN ('ntm', 'amtrak'))
  CROSS JOIN range(-1, 2) a(dx) CROSS JOIN range(-1, 2) b(dy);
INSERT INTO found (kind, name, detail, latitude, longitude, outline, source)
SELECT kind, name, p.detail, p.latitude, p.longitude, false, 'overture'
FROM (SELECT kind, name, min({'latitude': latitude, 'longitude': longitude, 'detail': detail}) AS p FROM mapped m
  WHERE NOT EXISTS (FROM covered c WHERE c.kind = m.kind AND c.y = floor(m.latitude / m.cell)::INTEGER AND c.x = floor(m.longitude / m.cell)::INTEGER)
  GROUP BY kind, name, round(latitude, 2), round(longitude, 2));
DROP TABLE mapped; DROP TABLE covered;
-- Airports with airline flights (FAA). detail: the code, and for the big ones how big.
INSERT INTO found (kind, name, detail, latitude, longitude, outline, source)
SELECT 'airport', calm(tidy(ARPT_NAME)), concat_ws(', ', ARPT_ID, CASE hub WHEN 'L' THEN 'large hub' WHEN 'M' THEN 'medium hub' WHEN 'S' THEN 'small hub' END),
  LAT_DECIMAL, LONG_DECIMAL, false, 'faa'
FROM 'data/static/landed/airports.parquet' JOIN 'data/static/landed/airport_passengers.parquet' USING (ARPT_ID) WHERE SITE_TYPE_CODE = 'A';

-- Shops, food and services (Overture Maps). Which categories make which kind; names are asked for where a category also
-- collects other things (a doctor filed as an emergency department, a trade supplier as a swimming pool).
CREATE OR REPLACE TEMP TABLE listed AS
SELECT CASE WHEN category IN ('pharmacy', 'library', 'veterinarian', 'farmers_market', 'movie_theater', 'golf_course', 'ski_resort', 'marina', 'hiking_trail',
  'swimming_pool', 'hardware_store', 'post_office', 'fire_station', 'police_station', 'community_center') THEN category
            WHEN ends_with(category, 'restaurant') THEN 'restaurant'
            WHEN category IN ('coffee_shop', 'cafe') THEN 'coffee_shop'
            WHEN category IN ('bar', 'pub', 'gastropub', 'brewery', 'cocktail_bar') THEN 'bar'
            WHEN category IN ('gym', 'yoga_studio', 'rock_climbing_gym') THEN 'gym'
            WHEN category IN ('preschool', 'day_care_preschool', 'child_care_and_day_care') THEN 'daycare'
            WHEN category IN ('urgent_care_clinic', 'emergency_or_urgent_care_facility') THEN 'urgent_care'
            WHEN category = 'emergency_department' THEN 'emergency_room'
            WHEN category IN ('theatre_venue', 'music_venue') THEN 'live_venue'
            WHEN category IN ('museum', 'history_museum', 'art_museum', 'science_museum', 'childrens_museum', 'zoo', 'aquarium') THEN 'museum' END AS kind,
       calm(branch(name)) AS name, CASE WHEN ends_with(category, '_restaurant') THEN replace(replace(category, '_restaurant', ''), '_', ' ')
       WHEN category IN ('zoo', 'aquarium') THEN category END AS detail, confidence, latitude, longitude
FROM 'data/static/landed/overture_places.parquet';
INSERT INTO found (kind, name, detail, latitude, longitude, outline, source)
-- one row of each: the surest, the same one in every build; what it serves from the surest row that says
SELECT kind, p.name, detail, p.latitude, p.longitude, false, 'overture'
FROM (SELECT kind, max({'confidence': confidence, 'name': name, 'latitude': latitude, 'longitude': longitude}) AS p,
  arg_max(detail, (confidence, detail)) AS detail
  FROM listed
WHERE kind IS NOT NULL AND CASE WHEN confidence >= 0.9 THEN true ELSE kind IN ('pharmacy', 'library') END AND CASE kind
    WHEN 'library' THEN regexp_matches(name, 'librar|biblio|athen', 'i') AND NOT regexp_matches(name, 'little free|friends of|law library', 'i')
    WHEN 'emergency_room' THEN regexp_matches(name, '(?i:emergency)|\bER\b')
      AND NOT regexp_matches(name, '\b(M\.?D|D\.?O|PA|NP|vet|animal|pet)\b|veterinar|urgent|plumb|management', 'i')
    WHEN 'urgent_care' THEN regexp_matches(name, 'urgent|walk-?in|express|immediate|instacare|convenient|quick|now', 'i')
      AND NOT regexp_matches(name, '\b(M\.?D|D\.?O|PA|NP|vet|animal|pet)\b', 'i')
    WHEN 'swimming_pool' THEN regexp_matches(name, 'pool|swim|aquatic|natator', 'i')
    WHEN 'hiking_trail' THEN regexp_matches(name, 'trail|path|loop|falls|canyon|greenway', 'i')
    WHEN 'golf_course' THEN regexp_matches(name, 'golf|country club|links', 'i')
    WHEN 'ski_resort' THEN regexp_matches(name, '\b(ski|snow|resort|mountain|mt|basin|valley|peak|snowbowl)\b', 'i')
      AND NOT regexp_matches(name, 'club|rental|shop|school|ticket|lodge|locker|gondola|lift|condo|patrol|rink|cross.country|nordic', 'i')
    WHEN 'post_office' THEN regexp_matches(name, 'post(al)? |usps|post office', 'i') ELSE true END
GROUP BY kind, lower(split_part(name, ' ', 1)), round(latitude, 3), round(longitude, 3));
DROP TABLE listed;

-- One ski resort is listed up to eight times, and with it its hotels, car parks and peaks. What is left of a name without the
-- words every resort has, 'deervalley', says which rows are one: within about 10 miles (70 where all of it is the same) the row with the shortest name stays.
CREATE OR REPLACE TEMP TABLE slopes AS
WITH ski AS (SELECT rowid AS r, name, latitude, longitude FROM found WHERE kind = 'ski_resort'),
eateries AS (SELECT r, count(t.kind) AS eateries FROM ski JOIN found t ON t.kind = 'restaurant' AND abs(t.latitude - ski.latitude) < 0.05
  AND abs(t.longitude - ski.longitude) < 0.06 GROUP BY r)
SELECT r, latitude, longitude, length(name) AS long, regexp_matches(name, '\bski\b|resort', 'i') AS sure,
       regexp_replace(regexp_replace(regexp_replace(lower(name), '(,|-| at | / | \().*$', ''),
       '\b(the|ski|snow park|resorts?|resrt|area|mountain|mount|mt\.?|hill|and|of|in|utah|colorado|vermont|new|hampshire|co|a|sun|sports|main|base)\b', '',
       'g'), '[^a-z0-9]', '', 'g') AS key,
       regexp_matches(name, 'parking|summit|\bat\b|\binc$|phone|\bweek\b|jupiter '
       'peak|seasons|cabin|tubing|hotel|inn\b|hyatt|sheraton|marriott|westgate|montage|chateau|villa|retreat|spa\b|touring|heli|jump|course|corporation|'
       'conference|complex|vacation|house|\btop\b|\d|square|grand colorado|run resort|gold point|kindred|peak$|^paradise|time ?share|condominium|outfitter|'
       'apartment|realty|properties|instruct|academy', 'i') AS other,
       -- an office in town has more restaurants around than the mountain
       floor(ln(1 + coalesce(eateries, 0))) AS town
FROM ski LEFT JOIN eateries USING (r);
DELETE FROM found WHERE kind = 'ski_resort' AND rowid IN (
  SELECT a.r FROM slopes a WHERE CASE WHEN other THEN true WHEN length(key) < 3 THEN true ELSE EXISTS (FROM slopes b WHERE b.r <> a.r AND NOT b.other
    AND length(b.key) >= 3 
    AND CASE WHEN a.key = b.key THEN abs(a.latitude - b.latitude) < 1 AND abs(a.longitude - b.longitude) < 1.3 ELSE starts_with(a.key, b.key)
      AND abs(a.latitude - b.latitude) < 0.15 AND abs(a.longitude - b.longitude) < 0.2 END
    AND (length(b.key), b.town, NOT b.sure, b.long, b.latitude, b.longitude, b.r) < (length(a.key), a.town, NOT a.sure, a.long, a.latitude, a.longitude, a.r))
    END);
DROP TABLE slopes;

-- Hospitals (HIFLD, US Department of Homeland Security): where one goes when ill or hurt, so not psychiatric, rehabilitation
-- or long-term care. Kansas files its general hospitals as long-term care, so one with an emergency room counts whatever it is
-- filed as. The Department of Veterans Affairs' are filed as military. detail says 'emergency room' where the trauma list
-- or Overture Maps knows of one, and for critical access hospitals, which must have one; without the word it is unknown.
INSERT INTO found (kind, name, detail, latitude, longitude, outline, source)
SELECT 'hospital', calm(tidy(NAME)),
       concat_ws(', ', CASE TYPE WHEN 'MILITARY' THEN 'military or veterans' WHEN 'CRITICAL ACCESS' THEN 'critical access' WHEN 'CHILDREN' THEN 'children'
       WHEN 'WOMEN' THEN 'women' ELSE 'general' END,
         CASE WHEN contains(TRAUMA, 'LEVEL') THEN lower(regexp_extract(TRAUMA, 'LEVEL (IV|V|I+)')) || ' trauma center' END, CASE WHEN emergency
           OR contains(TRAUMA, 'LEVEL') OR TYPE = 'CRITICAL ACCESS' THEN 'emergency room' END, 'rated ' || stars || ' of 5'), LATITUDE, LONGITUDE, false,
           'hifld'
FROM (SELECT *, EXISTS (FROM 'data/static/landed/overture_places.parquet' e WHERE e.category = 'emergency_department'
  AND e.latitude BETWEEN h.LATITUDE - 0.004 AND h.LATITUDE + 0.004 AND e.longitude BETWEEN h.LONGITUDE - 0.005 AND h.LONGITUDE + 0.005) AS emergency
      FROM 'data/static/landed/hospitals.parquet' h) h
-- the stars Medicare gives it, by its name in its ZIP code, or its address there
LEFT JOIN (SELECT hospital_id, min(stars) AS stars FROM (
    SELECT h.ID AS hospital_id, r.stars FROM 'data/static/landed/hospitals.parquet' h JOIN 'data/static/landed/hospital_ratings.parquet' r ON r.zip_code = h.ZIP
    WHERE r.stars IS NOT NULL AND list_has_any([street_key(r.address), lower(r.name)], [street_key(h.ADDRESS), lower(h.NAME)]) IS TRUE) GROUP BY hospital_id
      HAVING count(DISTINCT stars) = 1) ON hospital_id = h.ID
WHERE STATUS = 'OPEN' AND CASE WHEN TYPE IN ('GENERAL ACUTE CARE', 'CRITICAL ACCESS', 'CHILDREN', 'WOMEN', 'MILITARY') THEN true
  ELSE (TYPE IN ('LONG TERM CARE', 'SPECIAL', 'NOT AVAILABLE') AND CASE WHEN emergency THEN true ELSE contains(TRAUMA, 'LEVEL') END
    AND NOT regexp_matches(NAME, 'SELECT SPECIALTY|KINDRED|HOSPICE|SURG|ORTHOP|SPINE|HEART|REHAB|LONG TERM|TRANSPLANT|BARIATRIC|RECOVERY|NURSING|BEHAVIORAL'))
    END;

-- The worst polluted ground in the country (EPA, the National Priorities List): sites on it now, not those cleaned up and taken off.
INSERT INTO found (kind, name, detail, latitude, longitude, outline, source) SELECT 'superfund_site', calm(tidy(Site_Name)), NULL, Latitude, Longitude, false,
  'epa' FROM 'data/static/landed/superfund.parquet' WHERE Status = 'NPL Site';

-- Chargers for electric cars that anybody may use (Department of Energy): one row for each spot, with its plugs.
INSERT INTO found (kind, name, detail, latitude, longitude, outline, source)
SELECT 'ev_charger', min(calm(tidy(name))), concat_ws(', ', CASE WHEN sum(fast_plugs) > 0 THEN sum(fast_plugs) || ' fast' END, CASE WHEN sum(plugs) > 0
  THEN sum(plugs) || ' slow' END, min(network) FILTER (network <> 'Non-Networked')), avg(latitude), avg(longitude), false, 'doe'
FROM 'data/static/landed/ev_chargers.parquet' GROUP BY round(latitude, 3), round(longitude, 3);

-- Where a public road or path crosses a railway on the level: a train has to blow its horn there, but not in a quiet zone (around Chicago the older bans count
-- as one).
INSERT INTO found (kind, name, detail, latitude, longitude, outline, source)
SELECT 'railway_crossing', NULL, concat_ws(', ', trains || CASE WHEN trains = 1 THEN ' train a day' ELSE ' trains a day' END,
  CASE WHEN list_contains(['24 hr', 'Chicago Excused'], whistleban) THEN 'quiet zone' END), latitude, longitude, false, 'fra'
FROM 'data/static/landed/railway_crossings.parquet' WHERE crossingtype = 'Public' AND trains > 0;

-- The National Register of Historic Places (National Park Service): single buildings and sites, and whole districts by their middle.
INSERT INTO found (kind, name, detail, latitude, longitude, outline, source)
SELECT 'historic_place', min(calm(tidy(name))), min(lower(category)), avg(latitude), avg(longitude), false, 'nps'
  FROM 'data/static/landed/historic_places.parquet' WHERE lower(category) <> 'district' GROUP BY reference_number
UNION ALL SELECT 'historic_district', min(calm(tidy(name))), NULL, avg(latitude), avg(longitude), false, 'nps'
  FROM 'data/static/landed/historic_districts.parquet' GROUP BY reference_number;

-- Where somebody died on the road in 2022, 2023 or 2024 (NHTSA).
INSERT INTO found (kind, name, detail, latitude, longitude, outline, source)
SELECT 'fatal_crash', NULL, concat_ws(', ', year, CASE WHEN on_foot > 0 THEN 'on foot' END), latitude, longitude, false, 'nhtsa'
  FROM 'data/static/landed/fatal_crashes.parquet';

-- Parks, dog parks and playgrounds, by their grounds. Not what is private.
CREATE OR REPLACE TEMP TABLE grounds AS
SELECT id, CASE WHEN class IN ('state_park', 'national_park') THEN 'park' ELSE class END AS kind, class, tidy(name) AS name, geometry AS shape
FROM 'data/static/landed/overture_land.parquet'
WHERE coalesce(tags['access'], '') NOT IN ('private', 'no', 'customers', 'restricted') AND ST_GeometryType(geometry) IN ('POLYGON', 'MULTIPOLYGON', 'POINT')
  AND CASE WHEN name IS NOT NULL THEN true ELSE class <> 'nature_reserve' END;
INSERT INTO found (kind, name, detail, latitude, longitude, outline, source)
SELECT kind, name, CASE class WHEN 'state_park' THEN 'state park' WHEN 'national_park' THEN 'national park or forest' END, ST_Y(middle), ST_X(middle), false,
  'overture'
FROM (SELECT *, ST_PointOnSurface(shape) AS middle FROM grounds);
INSERT INTO found (kind, name, detail, latitude, longitude, outline, source)
SELECT kind, name, CASE class WHEN 'state_park' THEN 'state park' WHEN 'national_park' THEN 'national park or forest' END, ST_Y(spot), ST_X(spot), true,
  'overture'
FROM (SELECT kind, class, name,
  unnest(ST_Dump(ST_LineInterpolatePoints(edge, least(1, greatest(CASE kind WHEN 'park' THEN 0.003 ELSE 0.008 END, around / 1500) / around),
  true))).geom AS spot
      FROM (SELECT *, ST_Length(edge) AS around FROM (SELECT kind, class, name, ST_ExteriorRing(unnest(ST_Dump(shape)).geom) AS edge FROM grounds
        WHERE kind IN ('park', 'nature_reserve') AND ST_GeometryType(shape) <> 'POINT'))
      WHERE around > CASE kind WHEN 'park' THEN 0.006 ELSE 0.016 END);
DROP TABLE grounds;

-- What runs or lies past a home, as a row about every 200 metres (highways) or 300 to 400 (the rest) of its length: highways,
-- other main roads and railways, not in tunnels; the shore of the sea and of the bigger lakes; and beaches. Like the
-- edges of parks they have outline = true, so the nearest row tells how far it is, and counting rows says nothing.
CREATE OR REPLACE TEMP TABLE lines AS
SELECT CASE WHEN subtype = 'rail' THEN 'railway' WHEN class = 'primary' THEN 'main_road' ELSE 'highway' END AS kind, CASE WHEN class = 'motorway' THEN 'freeway'
  END AS detail,
       CASE WHEN subtype = 'road' AND len(routes) > 0 THEN regexp_replace(regexp_replace(coalesce(routes[1].network, ''), '^US:(I|US|[A-Z]{2}).*$', '\1'),
         '^[A-Z]{2}:.*$', '') || ' ' || routes[1]."ref" ELSE tidy(name) END AS name,
       geometry AS line, 0.0015 AS step, CASE WHEN subtype = 'road' AND class <> 'primary' THEN 0.002 ELSE 0.003 END AS cell
FROM 'data/static/landed/overture_roads.parquet' WHERE tunnel IS NOT TRUE AND ST_GeometryType(geometry) = 'LINESTRING'
UNION ALL
SELECT CASE class WHEN 'reservoir' THEN 'lake' ELSE class END, NULL, tidy(name),
  unnest(ST_Dump(CASE WHEN class = 'ocean' THEN ST_Boundary(geometry) ELSE ST_ExteriorRing(geometry) END)).geom, 0.002, 0.004
FROM (SELECT class, name, unnest(ST_Dump(geometry)).geom AS geometry FROM 'data/static/landed/overture_shore.parquet'
  WHERE ST_GeometryType(geometry) IN ('POLYGON', 'MULTIPOLYGON'));
INSERT INTO found (kind, name, detail, latitude, longitude, outline, source)
-- One point for each cell, and always the same one (the southernmost), so that two builds give the same map.
SELECT kind, trim(p.name), p.detail, round(p.y, 4), round(p.x, 4), true, 'overture'
FROM (SELECT kind, arg_min({'name': name, 'detail': detail, 'y': ST_Y(spot), 'x': ST_X(spot)},
  {'y': ST_Y(spot), 'x': ST_X(spot), 'name': name, 'detail': detail}) AS p
  FROM (SELECT kind, name, detail, cell, unnest(ST_Dump(ST_LineInterpolatePoints(line, step / ST_Length(line), true))).geom AS spot FROM lines
  WHERE ST_Length(line) > step
      UNION ALL SELECT kind, name, detail, cell, ST_LineInterpolatePoint(line, 0.5) FROM lines WHERE ST_Length(line) BETWEEN 0.000001 AND step)
      GROUP BY kind, round(ST_X(spot) / cell), round(ST_Y(spot) / cell));
DROP TABLE lines;
-- A plain beach is one by the sea: the sea's shore within about a mile. One on a lake or a river is a lake_beach.
UPDATE found SET kind = 'lake_beach' WHERE kind = 'beach' AND (floor(latitude / 0.01)::INTEGER, floor(longitude / 0.01)::INTEGER) NOT IN (
  SELECT (floor(latitude / 0.01)::INTEGER + dy, floor(longitude / 0.01)::INTEGER + dx) FROM found CROSS JOIN range(-1, 2) i(dx) CROSS JOIN range(-1, 2) j(dy)
    WHERE kind = 'ocean');

-- What is filed under a kind but is not one: a wrong place does more harm than a missing one.
-- Pharmacies must say so or be a known chain (a lender, a vitamin shop and a wheelchair supplier did not); a library must be
-- one that anybody may walk into, so not a school's, a university's or a charity's.
CREATE OR REPLACE TEMP TABLE campus AS  -- the squares of about 100 metres with a school or college in or beside them
SELECT DISTINCT floor(latitude / 0.0009)::INTEGER + dy AS cy, floor(longitude / 0.0011)::INTEGER + dx AS cx FROM found CROSS JOIN range(-1, 2) i(dx)
  CROSS JOIN range(-1, 2) j(dy)
  WHERE kind IN ('school', 'college');
DELETE FROM found WHERE source = 'overture' AND NOT outline AND CASE WHEN regexp_matches(name, '^www|\.(com|net|org)\b|online', 'i') THEN true ELSE CASE kind
  WHEN 'pharmacy' THEN CASE WHEN NOT regexp_matches(name,
    'pharm|drug|\brx|rx\b|apothec|farmacia|botica|prescription|medicine|chemist|cvs|walgreen|rite.?aid|duane|bartell|kroger|walmart|target|costco|sam''s '
    'club|h-?e-?b\b|safeway|publix|kaiser|albertson|kinney|hy-?vee|meijer|giant|fred meyer|longs|wegmans|winn-?dixie|health mart|city market|shop .?n save',
    'i') THEN true ELSE regexp_matches(name, 'animal|\bpet|\bvet|surgical|cannabis|dispensar|consult|college|school|staffing|benefit|home delivery', 'i') END
  WHEN 'coffee_shop' THEN regexp_matches(name,
    'sausage|herbalife|nutrition|hookah|vending|wholesale|equipment|roasting supply|gaming|internet|mcdonald|burger king', 'i')
  WHEN 'live_venue' THEN regexp_matches(name, '\bshop\b|ensemble|orchestra$|\bband$|\bbooking|entertainment (llc|inc)|\bDJ\b', 'i')
  WHEN 'movie_theater' THEN regexp_matches(name, 'funflicks|rental|outdoor movie|inflatable|production|home theat|party|studios?$|office|imax film', 'i')
  WHEN 'library' THEN NOT regexp_matches(name, 'public|branch|county|city of|town of|township|regional', 'i')
    AND CASE WHEN regexp_matches(name,
    'school|elementary|academy|universit|college|seminary|institute|planning|medical|health|\blaw\b|libraries of|society|digital|tool librar|toy '
    'librar|church|temple|genealog|corporate|\b[A-Z]?HS\b|presidential|archive|research', 'i') THEN true
    ELSE NOT regexp_matches(name, 'memorial|free library|community', 'i') AND (floor(latitude / 0.0009)::INTEGER, floor(longitude / 0.0011)::INTEGER)
      IN (SELECT (cy, cx) FROM campus) END
  ELSE false END END;
DROP TABLE campus;

CREATE OR REPLACE TEMP TABLE us_tiles AS  -- the map tiles with a home or anything else of the US on them
SELECT DISTINCT tile_x(longitude) + dx AS x, tile_y(latitude) + dy AS y
  FROM (SELECT INTPTLONG AS longitude, INTPTLAT AS latitude FROM 'data/static/landed/zcta_points.parquet' UNION ALL SELECT LONGITUDE, LATITUDE
  FROM 'data/static/landed/population_centres.parquet' WHERE STATEFP <= '56' UNION ALL SELECT longitude, latitude FROM found
  WHERE source IN ('nces', 'usda', 'ntm'))
  CROSS JOIN range(-1, 2) i(dx) CROSS JOIN range(-1, 2) j(dy);
-- the sea, and Mexico and Canada
DELETE FROM found WHERE outline AND NOT EXISTS (FROM us_tiles t WHERE t.x = tile_x(found.longitude) AND t.y = tile_y(found.latitude));
-- Flood zones (FEMA, the National Flood Hazard Layer): the ground with a chance of one in a hundred or more to flood in any
-- year, where a mortgage asks for flood insurance. Kept as the squares of about 100 metres that have buildings and touch
-- such ground at their middle: kind flood_zone, the zone in detail (V and VE: waves too).
CREATE OR REPLACE TEMP TABLE building_zones AS
WITH b AS MATERIALIZED (  -- review: allow read twice and numbered by row_number() OVER (): numbered once, or zones land on the wrong squares
  SELECT row_number() OVER () AS b, * FROM 'data/static/landed/overture_buildings.parquet' b
  SEMI JOIN us_tiles t ON t.x = tile_x(b.longitude) AND t.y = tile_y(b.latitude)),
z AS (SELECT b, max(FLD_ZONE) AS zone FROM b JOIN (SELECT FLD_ZONE, geom::GEOMETRY AS shape FROM 'data/static/landed/flood/*.parquet') f
  ON ST_Intersects(f.shape, ST_Point(longitude, latitude)) GROUP BY b)
SELECT latitude, longitude, buildings, zone FROM b LEFT JOIN z USING (b);
DROP TABLE us_tiles;
INSERT INTO found (kind, name, detail, latitude, longitude, outline, source) SELECT 'flood_zone', NULL, zone, latitude, longitude, true, 'fema'
  FROM building_zones WHERE zone IS NOT NULL;

-- One place on two lists, or on one list under two names ('Boston Public Library - Chinatown Branch' and 'Chinatown Branch
-- of the Boston Public Library'), within about 200 metres: keep the first. same_name is fuzzy matching, in 0_setup.sql.
-- The schools with a rank are needed again for the areas; everything else found is only needed for the places.
CREATE OR REPLACE TEMP TABLE tested_schools AS SELECT latitude, longitude, test_rank FROM found WHERE kind = 'school' AND test_rank IS NOT NULL;
CREATE OR REPLACE TEMP TABLE places AS
SELECT row_number() OVER (ORDER BY kind, outline, length(name) DESC, latitude, longitude) AS n, *
  REPLACE (round(latitude, CASE WHEN outline THEN 4 ELSE 5 END) AS latitude, round(longitude, CASE WHEN outline THEN 4 ELSE 5 END) AS longitude)
FROM (SELECT DISTINCT * REPLACE (nullif(detail, '') AS detail) FROM found WHERE latitude IS NOT NULL AND longitude IS NOT NULL);
DROP TABLE found;
CREATE OR REPLACE TEMP TABLE twins AS
WITH named AS (SELECT n, kind, name, latitude, longitude, floor(latitude / 0.002)::INTEGER AS cy, floor(longitude / 0.002)::INTEGER AS cx FROM places
  WHERE kind IN ('library', 'pharmacy') AND name IS NOT NULL)
SELECT DISTINCT b.n FROM (SELECT * REPLACE (cy + dy AS cy, cx + dx AS cx) FROM named CROSS JOIN range(-1, 2) i(dx) CROSS JOIN range(-1, 2) j(dy)) a
JOIN named b USING (kind, cy, cx) WHERE a.n < b.n AND same_name(a.name, b.name);

-- 2. AREAS: ZIP codes, cities, states and the country, with their outlines, true to about 100 metres.
CREATE OR REPLACE TEMP TABLE zip_county AS  -- the county, and so the state, that holds most of a ZIP code area
SELECT GEOID_ZCTA5_20 AS zip_code, NAMELSAD_COUNTY_20 AS county, state, state_name
FROM 'data/static/landed/zcta_county.parquet' JOIN states ON fips = left(GEOID_COUNTY_20, 2) WHERE GEOID_ZCTA5_20 IS NOT NULL
QUALIFY row_number() OVER (PARTITION BY GEOID_ZCTA5_20 ORDER BY AREALAND_PART DESC, AREAWATER_PART DESC, GEOID_COUNTY_20) = 1;
CREATE OR REPLACE TEMP MACRO map_shape(shape) AS ST_ReducePrecision(ST_SimplifyPreserveTopology(shape::GEOMETRY, 0.001), 0.0001);
-- The middle is where the addresses are, not the middle of the land, so that distances are those of a typical home.
-- ZIP codes made since the 2020 census have no outline but do have addresses.
CREATE OR REPLACE TEMP TABLE address_zips AS
SELECT zip_code, arg_max(state, (addresses, state)) AS state, sum(addresses)::INTEGER AS addresses, sum(latitude * addresses) / sum(addresses) AS latitude,
  sum(longitude * addresses) / sum(addresses) AS longitude
FROM (  -- a ZIP code mistyped in a far away county must not move the middle: keep what is within about 30 miles of the median
  SELECT *, median(latitude) OVER z AS mid_lat, median(longitude) OVER z AS mid_lon
    FROM 'data/static/landed/overture_addresses.parquet' WINDOW z AS (PARTITION BY zip_code)
) WHERE abs(latitude - mid_lat) < 0.45 AND abs(longitude - mid_lon) < 0.6 GROUP BY zip_code;
CREATE OR REPLACE TEMP TABLE post_cities AS  -- what the addresses call the city; NULL city: they don't say
SELECT zip_code, city, n FROM (SELECT zip_code, regexp_replace(city, '^(city|town|village) of (the )?', '', 'i') AS city, sum(addresses) AS n
  FROM 'data/static/landed/overture_addresses.parquet'
                            WHERE length(city) > 1 AND NOT regexp_matches(city, '^(un)?incorporated| county$', 'i') GROUP BY ALL)
QUALIFY row_number() OVER (PARTITION BY zip_code ORDER BY n DESC, city) = 1;
CREATE OR REPLACE TEMP TABLE place_cities AS  -- the Census place that holds most of the ZIP code area
SELECT GEOID_ZCTA5_20 AS zip_code, NAME AS city FROM 'data/static/landed/zcta_place.parquet'
  JOIN (SELECT GEOID, NAME FROM 'data/static/landed/place_shapes.parquet') ON GEOID = GEOID_PLACE_20
QUALIFY row_number() OVER (PARTITION BY GEOID_ZCTA5_20 ORDER BY AREALAND_PART DESC, city) = 1;
-- A ZIP code in no such place, and whose addresses don't say: the biggest town or hamlet inside it on OpenStreetMap, else
-- the township that holds most of it, else the nearest town. So every ZIP code has the name of a town to ask for.
CREATE OR REPLACE TEMP TABLE hamlets AS
SELECT name, state, latitude, longitude, {'size': CASE class WHEN 'city' THEN 4 WHEN 'town' THEN 3 WHEN 'village' THEN 2 ELSE 1 END,
  'people': coalesce(population, 0), 'prominence': prominence} AS weight
FROM 'data/static/landed/overture_divisions.parquet' WHERE subtype = 'locality';
CREATE OR REPLACE TEMP TABLE hamlet_cities AS
WITH spots AS (SELECT *, ST_Point(longitude, latitude) AS spot FROM hamlets),
shapes AS (SELECT ZCTA5CE20 AS zip_code, geom::GEOMETRY AS shape FROM 'data/static/landed/zcta_shapes.parquet')
SELECT zip_code, arg_max(name, (weight, name)) AS city FROM spots JOIN shapes ON ST_Intersects(shape, spot) GROUP BY zip_code;
CREATE OR REPLACE TEMP TABLE town_cities AS
SELECT GEOID_ZCTA5_20 AS zip_code, regexp_replace(NAMELSAD_COUSUB_20, ' [a-z]+$', '') AS city FROM 'data/static/landed/zcta_cousub.parquet'
WHERE regexp_matches(NAMELSAD_COUSUB_20, ' (town|township|borough|village|city)$')
QUALIFY row_number() OVER (PARTITION BY GEOID_ZCTA5_20 ORDER BY AREALAND_PART DESC, city) = 1;
-- How many homes there should be: the American Community Survey's count of housing units, and how many of them were empty
-- and waiting for a tenant or a buyer. A search that finds 37 homes in a city of 480,000 has missed nearly everything.
CREATE OR REPLACE TEMP TABLE housing AS
SELECT GEO_ID AS geo_id, B25001_E001 AS homes, B25003_E002 AS owned, B25003_E003 AS rented, B25004_E002 AS for_rent, B25004_E004 AS for_sale
FROM 'data/static/landed/acs_b25001.parquet' JOIN 'data/static/landed/acs_b25003.parquet' USING (GEO_ID)
  JOIN 'data/static/landed/acs_b25004.parquet' USING (GEO_ID)
WHERE regexp_matches(GEO_ID,
  '^(0100000US|0400000US\d\d|0500000US\d{5}|1400000US\d{11}|9[567]00000US\d{7}|1600000US\d{7}|0600000US\d{10}|860Z200US\d{5}|310M700US\d{5})$');
CREATE OR REPLACE TEMP TABLE zips AS
SELECT zip_code, coalesce(c.state, a.state) AS state,
       -- 'Bozeman' on an envelope, 'Four Corners' on the map: people use both
       -- 'Atl' is Atlanta
       array_to_string(list_transform(string_split(lower(CASE WHEN length(o.city) = 3 AND starts_with(lower(p.city), lower(o.city)) THEN p.city ELSE o.city
       END), ' '), lambda w: upper(w[1]) || w[2:]), ' ') AS post_city,
        coalesce(regexp_replace(p.city, '^Urban ', ''), h.city, t.city) AS place, c.county,
       round(coalesce(a.latitude, z.INTPTLAT), 5) AS latitude, round(coalesce(a.longitude, z.INTPTLONG), 5) AS longitude,
       round(z.ALAND_SQMI, 2) AS land_sq_miles, coalesce(a.addresses, 0) AS addresses, z.INTPTLAT IS NOT NULL AS has_shape
FROM (SELECT GEOID AS zip_code, INTPTLAT, INTPTLONG, ALAND_SQMI FROM 'data/static/landed/zcta_points.parquet' SEMI JOIN zip_county ON zip_code = GEOID) z
-- not one stray address in downtown Denver
FULL JOIN address_zips a USING (zip_code) LEFT JOIN zip_county c USING (zip_code) LEFT JOIN place_cities p USING (zip_code)
  LEFT JOIN hamlet_cities h USING (zip_code) LEFT JOIN town_cities t USING (zip_code)
  LEFT JOIN (SELECT zip_code, o.city FROM post_cities o LEFT JOIN housing ON geo_id = '860Z200US' || zip_code
  WHERE n >= 0.05 * coalesce(homes, 0)) o USING (zip_code)
-- fewer, without an outline: typing mistakes
WHERE coalesce(c.state, a.state) IN (SELECT state FROM states) AND CASE WHEN z.INTPTLAT IS NOT NULL THEN true ELSE a.addresses >= 50 END;
DROP TABLE zip_county; DROP TABLE address_zips; DROP TABLE post_cities; DROP TABLE place_cities; DROP TABLE hamlet_cities; DROP TABLE town_cities;
UPDATE zips SET place = near.name FROM (
  SELECT zip_code, arg_min(h.name, ((h.latitude - z.latitude) ** 2 + (0.8 * (h.longitude - z.longitude)) ** 2, h.name)) AS name
  FROM zips z JOIN hamlets h ON h.state = z.state AND abs(h.latitude - z.latitude) < 0.5 AND abs(h.longitude - z.longitude) < 0.7 WHERE post_city IS NULL
    AND place IS NULL GROUP BY zip_code) near
WHERE near.zip_code = zips.zip_code AND post_city IS NULL AND place IS NULL;
DROP TABLE hamlets;

-- 3. NAMES: which ZIP codes a city has, from the Census Bureau's lists of how ZIP code areas and places overlap.
-- rank 1: cities and other places, also by their nicknames; rank 2: towns, townships and New York's boroughs, asked only when
-- no place has the name; rank 3: names that are only on envelopes or in the table above, such as Flushing and Canoga Park.
-- The everyday names of a Census place: 'Boise City city' is 'boise city' and 'boise', 'Nashville-Davidson
-- metropolitan government (balance)' is 'nashville-davidson' and 'nashville'.
CREATE OR REPLACE TEMP MACRO census_names(name) AS list_distinct(list_transform([
    regexp_replace(regexp_replace(name, ' \(balance\)$', ''),
    ' (city and borough|(metropolitan|metro|consolidated|unified) government|urban county|[a-z]+|CDP|County)$', ''),
    regexp_replace(name, ' City city$', ''),
    CASE WHEN regexp_matches(name, ' government| urban county') THEN regexp_extract(name, '^[^-/]+') ELSE name END,
    regexp_replace(name, '^Urban (.*) CDP$', '\1'),
    regexp_replace(name, '^.*\((.*)\) city$', '\1')], lambda n: city_key(n)));
CREATE OR REPLACE TEMP TABLE city_names AS
WITH shared AS (
  SELECT 1 AS rank, GEOID_ZCTA5_20 AS zip_code, GEOID_PLACE_20 AS place, NAMELSAD_PLACE_20 AS name, AREALAND_PART::DOUBLE AS part,
    AREALAND_ZCTA5_20::DOUBLE AS land, AREALAND_PLACE_20::DOUBLE AS city_land
  FROM 'data/static/landed/zcta_place.parquet'
  UNION ALL
  SELECT 2, GEOID_ZCTA5_20, GEOID_COUSUB_20, NAMELSAD_COUSUB_20, AREALAND_PART::DOUBLE, AREALAND_ZCTA5_20::DOUBLE, AREALAND_COUSUB_20::DOUBLE
  FROM 'data/static/landed/zcta_cousub.parquet' WHERE regexp_matches(NAMELSAD_COUSUB_20, ' (town|township|borough|village|city)$')
), named AS (
  SELECT state, unnest(census_names(name)) AS city, zip_code, rank, part / nullif(land, 0) AS share, land
  FROM shared JOIN states ON fips = left(place, 2)
  WHERE zip_code IS NOT NULL AND part > 0.01 * least(land, city_land)  -- not a ZIP code that only touches the city's edge
)
-- in the order worth reading them: mostly inside the city first, then built-up (small) before rural
SELECT state, city, rank, list(zip_code ORDER BY share >= 0.5 DESC, land >= 2600000 DESC, land, zip_code) AS zip_codes
FROM (SELECT state, city, rank, zip_code, max(share) AS share, max(land) AS land FROM named GROUP BY ALL) GROUP BY ALL;
INSERT INTO city_names
SELECT state, nickname, rank, zip_codes FROM city_names JOIN (SELECT n[1] AS state, n[2] AS city, n[3] AS nickname FROM (SELECT unnest([
  ['DC', 'washington', 'washington dc'], ['DC', 'washington', 'dc'], ['NY', 'new york', 'nyc'], ['NY', 'bronx', 'the bronx'], ['CA', 'los angeles', 'la'],
  ['CA', 'san francisco', 'sf'], ['PA', 'philadelphia', 'philly'], ['NV', 'las vegas', 'vegas'],
  ['LA', 'new orleans', 'nola'], ['UT', 'salt lake city', 'slc'], ['UT', 'salt lake city', 'salt lake'], ['GA', 'atlanta', 'atl'],
  ['OK', 'oklahoma city', 'okc'], ['MO', 'kansas city', 'kc'], ['MO', 'st louis', 'stl'], ['IN', 'indianapolis', 'indy'], ['FL', 'jacksonville', 'jax']
]) AS n)) USING (state, city) WHERE (state, nickname) NOT IN (SELECT (state, city) FROM city_names);
INSERT INTO city_names
WITH envelope AS (SELECT state, city_key(city) AS city, zip_code, sum(addresses) AS n FROM 'data/static/landed/overture_addresses.parquet'
  WHERE length(city) > 2 AND NOT regexp_matches(city, '^(un)?incorporated| county$|\d', 'i') GROUP BY ALL),
other AS (
  SELECT state, city, zip_code, n FROM envelope SEMI JOIN zips USING (zip_code, state) WHERE n >= 100 QUALIFY n >= 0.1 * sum(n) OVER (PARTITION BY zip_code)
  UNION ALL SELECT state, city_key(name), zip_code, 0 FROM (SELECT state, unnest([post_city, place]) AS name, zip_code FROM zips) WHERE name IS NOT NULL
)
SELECT state, city, 3, list(zip_code ORDER BY n DESC, zip_code) FROM (SELECT state, city, zip_code, max(n) AS n FROM other GROUP BY ALL)
  WHERE (state, city) NOT IN (SELECT (state, city) FROM city_names) GROUP BY ALL;

-- 4. LINES: one row per train or ferry route. The feeds draw a route once per variant and direction; here they are one drawing.
CREATE OR REPLACE TEMP TABLE transit_lines AS
WITH named AS (SELECT NTAD_NTD_ID AS ntd_id, min(coalesce(nullif(Common_Name, ''), Agency_Name)) AS agency, min(State) AS state
  FROM 'data/static/landed/transit_agencies.parquet' GROUP BY ALL),
drawn AS (
    SELECT state, agency, coalesce(nullif(route_long_name, ''), nullif(route_short_name, ''), route_id) AS name, nullif(route_short_name, '') AS short_name,
           CASE WHEN contains(route_type_text, 'Subway') THEN 'subway' WHEN contains(route_type_text, 'Tram,') THEN 'light rail' WHEN route_type_text = 'Rail'
             THEN 'rail' WHEN route_type_text = 'Ferry' THEN 'ferry' ELSE 'cable car or monorail' END AS mode,
           nullif(lower(route_color), '') AS color, ST_ReducePrecision(ST_SimplifyPreserveTopology(ST_Force2D(SHAPE), 0.0003), 0.0001) AS shape
    FROM 'data/static/landed/transit_routes.parquet' LEFT JOIN named USING (ntd_id)
    WHERE regexp_matches(route_type_text, 'Subway|Tram,|^Rail$|Ferry|Cable tram|Monorail|Funicular')
  )
SELECT state, agency, name, short_name, mode, min(color) AS color, ST_Union_Agg(shape) AS shape FROM drawn SEMI JOIN states USING (state) GROUP BY ALL;

-- 5. WHERE EACH THING IS: its state and ZIP code.
CREATE OR REPLACE TEMP MACRO static_miles(lat1, lon1, lat2, lon2) AS  -- as in read.sql
  7917.5 * asin(sqrt(sin(radians(lat2 - lat1) / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(radians(lon2 - lon1) / 2) ** 2));
CREATE OR REPLACE TEMP TABLE counties AS SELECT STUSPS AS state, GEOID AS county_id, NAMELSAD AS county, geom::GEOMETRY AS shape
  FROM 'data/static/landed/county_shapes.parquet' WHERE STATEFP <= '56';
-- Metro areas (Census Bureau, 2023): the counties that belong to one big town, by where people go to work.
CREATE OR REPLACE TEMP TABLE metros AS SELECT '310M700US' || metro_id AS metro_geo, metro, size, county_id FROM 'data/static/landed/metros.parquet'
  SEMI JOIN counties USING (county_id);
CREATE OR REPLACE TEMP TABLE zip_shapes AS SELECT ZCTA5CE20 AS zip_code, geom::GEOMETRY AS shape FROM 'data/static/landed/zcta_shapes.parquet';
CREATE OR REPLACE TEMP TABLE tracts AS SELECT GEOID AS tract, STUSPS AS state, NAMELSAD AS name, NAMELSADCO AS county, geom::GEOMETRY AS shape
  FROM 'data/static/landed/tract_shapes.parquet' WHERE STATEFP <= '56';
CREATE OR REPLACE TEMP TABLE districts AS SELECT kind, GEOID AS district, NAME AS name, STUSPS AS state, LOGRADE, HIGRADE, geom::GEOMETRY AS shape
  FROM 'data/static/landed/district_shapes.parquet' WHERE STATEFP <= '56' AND NOT ends_with(GEOID, '99999') AND NOT ends_with(GEOID, '99997');
CREATE OR REPLACE TEMP TABLE cities AS SELECT GEOID AS place, NAME AS name, NAMELSAD, STUSPS AS state, geom::GEOMETRY AS shape
  FROM 'data/static/landed/place_shapes.parquet' WHERE STATEFP <= '56';
CREATE OR REPLACE TEMP TABLE located AS
WITH spots AS (SELECT *, ST_Point(longitude, latitude) AS spot FROM places ANTI JOIN twins USING (n)),
-- a pier or an islet can lie just off the outlines, so the state may be a neighbour's within about three miles; what is
-- still without one is not in the 50 states or DC. Of the shore, only what is on the land's edge.
in_state AS (SELECT n, min(c.state) AS state FROM spots JOIN counties c ON ST_Intersects(c.shape, spot) GROUP BY n),
off_shore AS (SELECT n, arg_min(c.state, ST_Distance(c.shape, spot)) AS state
  FROM (FROM (FROM spots WHERE CASE WHEN outline THEN kind IN ('park', 'nature_reserve') ELSE true END) ANTI JOIN in_state USING (n))
  JOIN counties c ON ST_DWithin(c.shape, spot, 0.05) GROUP BY n),
in_zip AS (SELECT n, min(z.zip_code) AS zip_code FROM (FROM spots WHERE NOT outline) JOIN zip_shapes z ON ST_Intersects(z.shape, spot) GROUP BY n)
SELECT spots.* EXCLUDE (n, spot), s.state, zip_code FROM spots JOIN (FROM in_state UNION ALL FROM off_shore) s USING (n) LEFT JOIN in_zip USING (n);
DROP TABLE places; DROP TABLE twins;

-- 6. WHAT AN AREA IS LIKE. Measured on small dots and then averaged over the area by how many people live at each dot, so
-- that empty land counts for nothing. Areas: neighborhood (a census tract, about 4,000 people), zip, city, school
-- district, county, state, country.
-- What an area is like never includes who lives there by race, religion, age or family: homes are not to be chosen by that.
CREATE OR REPLACE TEMP TABLE dots AS
SELECT row_number() OVER () AS dot, * FROM (
  SELECT 'people' AS of, LATITUDE AS latitude, LONGITUDE AS longitude, POPULATION::DOUBLE AS people, NULL::DOUBLE AS walkability, NULL::BIGINT AS jobs_by_car,
    NULL::BIGINT AS jobs_by_transit, NULL::BIGINT AS buildings, NULL::BIGINT AS wet
  FROM 'data/static/landed/population_centres.parquet' WHERE POPULATION > 0
  UNION ALL  -- small places without such a centre inside: their own middle, weighing nothing where there is one
  SELECT 'people', latitude, longitude, 0.001, NULL, NULL, NULL, NULL, NULL
    FROM (SELECT latitude, longitude FROM zips UNION ALL SELECT INTPTLAT, INTPTLONG::DOUBLE FROM 'data/static/landed/place_points.parquet')
  UNION ALL  -- the walkability index is on the block groups of 2010
  SELECT 'walks', c.LATITUDE, c.LONGITUDE, greatest(c.POPULATION, 1), NatWalkInd, CASE WHEN D5AR >= 0 THEN D5AR END, CASE WHEN D5BR >= 0 THEN D5BR END, NULL,
    NULL
  FROM 'data/static/landed/walkability.parquet' w JOIN 'data/static/landed/population_centres_2010.parquet' c ON w.GEOID10 = c.STATEFP || c.COUNTYFP
    || c.TRACTCE || c.BLKGRPCE
  UNION ALL  -- buildings, and how many of them stand in a flood zone, on a grid of about 300 metres
  SELECT 'floods', avg(latitude), avg(longitude), NULL, NULL, NULL, NULL, sum(buildings), sum(buildings) FILTER (zone IS NOT NULL)
  FROM building_zones GROUP BY round(latitude / 0.003), round(longitude / 0.003)
);
DROP TABLE building_zones;
CREATE OR REPLACE TEMP TABLE dot_areas AS  -- the areas each dot is in
WITH d AS (SELECT dot, ST_Point(longitude, latitude) AS spot FROM dots),
t AS (SELECT dot, min(tract) AS tract FROM d JOIN tracts ON ST_Intersects(shape, spot) GROUP BY dot),
z AS (SELECT dot, min(zip_code) AS zip_code FROM d JOIN zip_shapes ON ST_Intersects(shape, spot) GROUP BY dot),
c AS (SELECT dot, min(place) AS place FROM d JOIN cities ON ST_Intersects(shape, spot) GROUP BY dot),
s AS (SELECT dot, min(district) FILTER (kind = 'unsd') AS unified, min(district) FILTER (kind = 'scsd') AS secondary,
  min(district) FILTER (kind = 'elsd') AS elementary FROM d JOIN districts ON ST_Intersects(shape, spot) GROUP BY dot)
FROM t LEFT JOIN z USING (dot) LEFT JOIN c USING (dot) LEFT JOIN s USING (dot);
-- Neighborhoods by name: the outline, or where only a point is known a circle of half a mile (a mile for a big part of a
-- city), and the ZIP codes and tracts its buildings stand in. One of a name for each city.
CREATE OR REPLACE TEMP TABLE hoods AS
SELECT row_number() OVER (ORDER BY id) AS hood, id, tidy(name) AS name, also_called, state, parts, subtype, latitude, longitude, shape IS NOT NULL AS outline,
       coalesce(shape, ST_MakePolygon(
       ST_MakeLine(list_transform(range(25), lambda i: ST_Point(longitude + miles / 69.17 / cos(radians(latitude)) * cos(radians(15 * (i % 24))),
       latitude + miles / 69.0 * sin(radians(15 * (i % 24)))))))) AS shape
FROM (SELECT *, CASE WHEN subtype = 'macrohood' THEN 1 ELSE 0.5 END AS miles FROM 'data/static/landed/overture_divisions.parquet' WHERE subtype <> 'locality'
  AND length(name) > 1 AND state IN (SELECT state FROM states));
CREATE OR REPLACE TEMP TABLE hood_dots AS
WITH d AS (SELECT dot, buildings, ST_Point(longitude, latitude) AS spot FROM dots WHERE of = 'floods')
SELECT hood, tract, zip_code, place, sum(buildings) AS buildings FROM (SELECT hood, dot, buildings FROM d JOIN hoods ON ST_Intersects(shape, spot))
  JOIN dot_areas USING (dot) GROUP BY ALL;
CREATE OR REPLACE TEMP TABLE hood_zips AS  -- where it has a tenth of its buildings or half of the ZIP code's; one too small to have any: where its middle is
WITH counted AS (SELECT hood, zip_code, sum(buildings) AS n FROM hood_dots WHERE zip_code IS NOT NULL GROUP BY ALL),
whole AS (SELECT zip_code, sum(buildings) AS whole FROM dots JOIN dot_areas USING (dot) WHERE of = 'floods' GROUP BY zip_code),
middle AS (SELECT hood, zip_code, 1 AS n FROM (SELECT hood, ST_Point(longitude, latitude) AS spot FROM hoods ANTI JOIN counted USING (hood))
  JOIN zip_shapes z ON ST_Intersects(z.shape, spot)),
kept AS (SELECT hood, zip_code, n FROM counted JOIN whole USING (zip_code) QUALIFY CASE WHEN n >= 0.5 * whole THEN true ELSE n >= 0.1 * sum(n)
  OVER (PARTITION BY hood) END)
SELECT hood, list(zip_code ORDER BY n DESC, zip_code) AS zip_codes FROM (FROM kept UNION ALL FROM middle) GROUP BY hood;
-- Manhattan is a part of a city and has a point there, but its ZIP codes are known: as of the borough.
UPDATE hood_zips SET zip_codes = known.zip_codes FROM (SELECT hood, min(c.zip_codes) AS zip_codes FROM hoods h JOIN hood_zips z USING (hood)
  JOIN city_names c ON c.state = h.state AND c.city = city_key(h.name) AND c.rank <= 2 AND list_contains(c.zip_codes, z.zip_codes[1]) WHERE NOT h.outline
  AND subtype = 'macrohood' GROUP BY hood) known WHERE known.hood = hood_zips.hood;

-- Risk (FEMA National Risk Index, by tract): of 100 tracts in the country, how many lose less of the worth of their
-- buildings and of life to this hazard in a typical year. 0 or NULL: the hazard is not known there.
CREATE OR REPLACE TEMP TABLE hazards AS
SELECT TRACTFIPS AS tract, IFLD_ALR_NPCTL AS flood, CFLD_ALR_NPCTL AS coastal_flood, WFIR_ALR_NPCTL AS wildfire, HRCN_ALR_NPCTL AS hurricane,
  TRND_ALR_NPCTL AS tornado, ERQK_ALR_NPCTL AS earthquake, HWAV_ALR_NPCTL AS heat, WNTW_ALR_NPCTL AS winter_storm, HAIL_ALR_NPCTL AS hail
  FROM 'data/static/landed/risk_index.parquet';
-- Climate (NOAA, normals of 1991 to 2020): from the four nearest stations within about 60 miles, the nearer the more.
CREATE OR REPLACE TEMP TABLE weather AS
WITH st AS (SELECT LATITUDE AS lat, LONGITUDE AS lon, floor(LATITUDE)::INTEGER AS cy, floor(LONGITUDE / 1.5)::INTEGER AS cx,
              "DJF-TMIN-NORMAL" AS winter_low, "JJA-TMAX-NORMAL" AS summer_high, "ANN-PRCP-NORMAL" AS rain_inches, "ANN-SNOW-NORMAL" AS snow_inches,
              "ANN-TMAX-AVGNDS-GRTH090" AS days_above_90, "ANN-TMIN-AVGNDS-LSTH032" AS nights_below_32, "ANN-SNOW-AVGNDS-GE001TI" AS snowy_days,
              "ANN-HTDD-NORMAL" AS heating_degree_days, "ANN-CLDD-NORMAL" AS cooling_degree_days
            FROM 'data/static/landed/climate.parquet'),
around AS (SELECT dot, latitude, longitude, floor(latitude)::INTEGER + dy AS cy, floor(longitude / 1.5)::INTEGER + dx AS cx
           FROM dots CROSS JOIN range(-1, 2) i(dx) CROSS JOIN range(-1, 2) j(dy) WHERE of = 'people'),
within AS (SELECT dot, static_miles(a.latitude, a.longitude, st.lat, st.lon) AS miles, st.* EXCLUDE (lat, lon, cy, cx) FROM around a JOIN st USING (cy, cx)),
-- the four nearest that have the number are kept while the rows are added up: one row per dot and station, never one per number
near AS (SELECT dot, min(CASE WHEN COLUMNS(* EXCLUDE (dot, miles)) > -100 THEN {'miles': miles, 'v': COLUMNS(* EXCLUDE (dot, miles))} END, 4) FROM within
  WHERE miles < 60
  GROUP BY dot)
SELECT dot, list_sum([s.v / (s.miles + 1) FOR s IN COLUMNS(* EXCLUDE (dot))]) / list_sum([1 / (s.miles + 1) FOR s IN COLUMNS(* EXCLUDE (dot))]) FROM near;
-- Clear skies and sticky air are only measured at some 460 airports, so there from the three nearest within 150 miles.
CREATE OR REPLACE TEMP TABLE skies AS
WITH st AS (SELECT LATITUDE AS lat, LONGITUDE AS lon, floor(LATITUDE / 2.5)::INTEGER AS cy, floor(LONGITUDE / 4)::INTEGER AS cx, clear_sky_percent,
  summer_dew_point FROM 'data/static/landed/climate_hourly.parquet' WHERE clear_sky_percent IS NOT NULL),
within AS (SELECT dot, clear_sky_percent, summer_dew_point, static_miles(d.latitude, d.longitude, st.lat, st.lon) AS miles
           FROM (SELECT dot, latitude, longitude, floor(latitude / 2.5)::INTEGER + dy AS cy, floor(longitude / 4)::INTEGER + dx AS cx
             FROM dots CROSS JOIN range(-1, 2) i(dx) CROSS JOIN range(-1, 2) j(dy) WHERE of = 'people') d
           JOIN st USING (cy, cx)),
near AS (SELECT dot, min({'miles': miles, 'clear': clear_sky_percent, 'dew': summer_dew_point}, 3) AS three FROM within WHERE miles < 150
  GROUP BY dot)
SELECT dot, list_sum([s.clear / (s.miles + 5) FOR s IN three]) / list_sum([1 / (s.miles + 5) FOR s IN three]) AS clear_sky_percent,
       list_sum([s.dew / (s.miles + 5) FOR s IN three]) / list_sum([1 / (s.miles + 5) FOR s IN three IF s.dew IS NOT NULL]) AS summer_dew_point FROM near;

-- What is known by neighborhood: fine particles in the air, how home prices went (Federal Housing Finance Agency, the same
-- homes sold again), and how the public schools around did in the tests: the five nearest with a rank, within 15 miles.
-- Connecticut's counties got new numbers in 2022, and its tracts kept theirs: there they meet on the tract's own number.
CREATE OR REPLACE TEMP MACRO same_tract(tract) AS CASE WHEN tract[1:2] = '09' THEN '09' || tract[6:] ELSE tract END;
CREATE OR REPLACE TEMP MACRO price_changes(prices) AS TABLE  -- prices: area, year, hpi
WITH p AS (SELECT area, year, hpi, max(year) OVER () AS now FROM query_table(prices) WHERE hpi > 0),
y AS (SELECT area, min(hpi) FILTER (year = now) AS p0, min(hpi) FILTER (year = now - 1) AS p1, min(hpi) FILTER (year = now - 5) AS p5,
  min(hpi) FILTER (year = now - 10) AS p10 FROM p GROUP BY area)
SELECT area, p0 / p1 - 1 AS price_change_1_year, p0 / p5 - 1 AS price_change_5_years, p0 / p10 - 1 AS price_change_10_years FROM y WHERE p0 IS NOT NULL;
CREATE OR REPLACE TEMP TABLE tract_prices AS SELECT same_tract(tract) AS area, year, hpi FROM 'data/static/landed/hpi_tract.parquet';
CREATE OR REPLACE TEMP TABLE zip_prices AS SELECT zip_code AS area, year, hpi FROM 'data/static/landed/hpi_zip5.parquet';
CREATE OR REPLACE TEMP TABLE school_ranks AS
WITH t AS (SELECT tract, sum(latitude * people) / sum(people) AS latitude, sum(longitude * people) / sum(people) AS longitude FROM dots
  JOIN dot_areas USING (dot) WHERE of = 'people' AND tract IS NOT NULL GROUP BY tract),
sch AS (SELECT latitude AS lat, longitude AS lon, test_rank, floor(latitude / 0.22)::INTEGER AS cy, floor(longitude / 0.3)::INTEGER AS cx FROM tested_schools)
SELECT tract, avg(test_rank) AS school_rank FROM (
  SELECT tract, test_rank FROM (SELECT * , floor(latitude / 0.22)::INTEGER + dy AS cy, floor(longitude / 0.3)::INTEGER + dx AS cx FROM t
    CROSS JOIN range(-1, 2) i(dx) CROSS JOIN range(-1, 2) j(dy)) t JOIN sch USING (cy, cx)
  QUALIFY static_miles(latitude, longitude, lat, lon) < 15 AND row_number() OVER (PARTITION BY tract ORDER BY static_miles(latitude, longitude, lat, lon),
    test_rank) <= 5)
    GROUP BY tract;
CREATE OR REPLACE TEMP TABLE by_tract AS
SELECT t.tract, pm25 AS fine_particles, price_change_1_year, price_change_5_years, price_change_10_years, school_rank
FROM tracts t LEFT JOIN (SELECT same_tract(tract) AS tract, avg(pm25) AS pm25 FROM 'data/static/landed/pm25_tract.parquet' GROUP BY ALL) a
  ON a.tract = same_tract(t.tract)
LEFT JOIN price_changes('tract_prices') p ON p.area = same_tract(t.tract) LEFT JOIN school_ranks r ON r.tract = t.tract;
DROP TABLE tested_schools; DROP TABLE tract_prices; DROP TABLE school_ranks;
-- By ZIP code: what a kilowatt hour costs a home in cents, from the companies that deliver it too (OpenEI), and how many home insurance policies the insurers
-- did not renew (US Treasury, 2020 to 2022; a state with none at all, like Texas, did not report it).
CREATE OR REPLACE TEMP TABLE by_zip AS
SELECT zip_code, power_price, not_renewed AS insurance_not_renewed, studio AS fair_rent_studio, bedrooms_1 AS fair_rent_1_bedroom,
  bedrooms_2 AS fair_rent_2_bedrooms, bedrooms_3 AS fair_rent_3_bedrooms, bedrooms_4 AS fair_rent_4_bedrooms
FROM (SELECT zip_code, 100 * median(res_rate) AS power_price FROM 'data/static/landed/power_rates.parquet' WHERE res_rate BETWEEN 0.02 AND 1
  AND service_type = 'Bundled' GROUP BY zip_code)
FULL JOIN (SELECT zip_code, avg(not_renewed) AS not_renewed FROM 'data/static/landed/homeowners_insurance.parquet' JOIN zips USING (zip_code) WHERE year >= 2020
  GROUP BY zip_code, state QUALIFY max(avg(not_renewed)) OVER (PARTITION BY state) > 0) USING (zip_code)
FULL JOIN 'data/static/landed/fair_market_rents.parquet' USING (zip_code);
-- By county: the EPA's radon zone (1 the highest), how many disasters the President declared in ten years, the pandemic apart
-- (FEMA), and the homes allowed to be built in 2025 for each 1,000 there are (Census Bureau). Not known: NULL.
CREATE OR REPLACE TEMP TABLE by_county AS
WITH d AS (SELECT county_id, count(DISTINCT disasterNumber) FILTER (declarationType = 'DR' AND incidentType <> 'Biological'
  AND declared >= DATE '2016-12-01') AS disasters FROM 'data/static/landed/disasters.parquet' WHERE NOT ends_with(county_id, '000') GROUP BY county_id),
r AS (SELECT s.state, lower(regexp_replace(county, ' (County|Parish|Borough|Municipality|Census Area|City and Borough|city)$|, VA$', '', 'i')) AS county,
  z.state = 'VA-CITY' AS town, min(zone::INTEGER) AS zone FROM 'data/static/landed/radon_zones.parquet' z
  JOIN states s ON lower(s.state_name) = lower(replace(z.state, 'VA-CITY', 'Virginia')) GROUP BY ALL)
SELECT c.county_id, r.zone AS radon_zone, d.disasters, 1000.0 * p.homes / nullif(h.homes, 0) AS new_homes_per_1000, loan_limit
FROM counties c LEFT JOIN d USING (county_id) LEFT JOIN r ON r.state = c.state
  AND r.county = lower(regexp_replace(c.county, ' (County|Parish|Borough|Municipality|Census Area|City and Borough|city)$', '', 'i'))
  AND r.town = (c.state = 'VA' AND ends_with(c.county, ' city'))
LEFT JOIN 'data/static/landed/permits_county.parquet' p USING (county_id) LEFT JOIN 'data/static/landed/loan_limits.parquet' USING (county_id)
  LEFT JOIN housing h ON h.geo_id = '0500000US' || c.county_id;
-- Where the Department of Agriculture lends for a home without a down payment: anywhere but in the towns on its map.
CREATE OR REPLACE TEMP TABLE town_dots AS
SELECT DISTINCT dot FROM (SELECT dot, ST_Point(longitude, latitude) AS spot FROM dots WHERE of = 'people') JOIN 'data/static/landed/rural_ineligible.parquet' t
  ON ST_Intersects(t.shape, spot);
CREATE OR REPLACE TEMP TABLE likeness AS
-- 15 million of the 15.6 million dots only count buildings. They are added up by the areas they stand in first, 270,000
-- rows, so that the row per dot and area, with all its columns, is only made for the dots where people live.
WITH buildings_in AS (SELECT tract, zip_code, place, unified, secondary, elementary, sum(buildings)::BIGINT AS buildings, sum(wet)::BIGINT AS wet FROM dots
  JOIN dot_areas USING (dot) WHERE of = 'floods' GROUP BY ALL),
measured AS (  -- one row per dot and area it is in
SELECT unnest(list_filter(['1400000US' || a.tract, '860Z200US' || a.zip_code, '1600000US' || place, '9700000US' || unified, '9600000US' || secondary,
  '9500000US' || elementary, '0500000US' || a.tract[1:5], metro_geo, '0400000US' || a.tract[1:2], '0100000US'], lambda g: g IS NOT NULL)) AS geo_id,
       dots.* EXCLUDE (dot), CASE WHEN dots.of = 'people' THEN (town_dots.dot IS NULL)::INTEGER END AS rural_loan_share, hazards.* EXCLUDE (tract), weather.*
       EXCLUDE (dot), skies.* EXCLUDE (dot), by_tract.* EXCLUDE (tract), by_zip.* EXCLUDE (zip_code), by_county.* EXCLUDE (county_id)
FROM (FROM dots WHERE of IN ('people', 'walks')) dots JOIN dot_areas a USING (dot) LEFT JOIN hazards ON dots.of = 'people' AND hazards.tract = a.tract
  LEFT JOIN weather USING (dot) LEFT JOIN skies USING (dot) LEFT JOIN town_dots USING (dot)
LEFT JOIN by_tract ON dots.of = 'people' AND by_tract.tract = a.tract LEFT JOIN by_zip ON dots.of = 'people' AND by_zip.zip_code = a.zip_code
  LEFT JOIN by_county ON dots.of = 'people' AND by_county.county_id = a.tract[1:5] LEFT JOIN metros m ON m.county_id = a.tract[1:5]
UNION ALL BY NAME
SELECT unnest(list_filter(['1400000US' || a.tract, '860Z200US' || a.zip_code, '1600000US' || place, '9700000US' || unified, '9600000US' || secondary,
  '9500000US' || elementary, '0500000US' || a.tract[1:5], metro_geo, '0400000US' || a.tract[1:2], '0100000US'], lambda g: g IS NOT NULL)) AS geo_id,
  'floods' AS of, buildings, wet FROM buildings_in a LEFT JOIN metros m ON m.county_id = a.tract[1:5])
SELECT geo_id, sum(latitude * people) FILTER (of = 'people') / sum(people) FILTER (of = 'people') AS latitude, sum(longitude * people)
  FILTER (of = 'people') / sum(people) FILTER (of = 'people') AS longitude,
       coalesce(sum(wet), 0) / nullif(sum(buildings), 0) AS in_flood_zone,
       sum(COLUMNS(* EXCLUDE (geo_id, of, latitude, longitude, people, buildings, wet)) * people) / sum(CASE WHEN COLUMNS(*
       EXCLUDE (geo_id, of, latitude, longitude, people, buildings, wet)) IS NOT NULL THEN people END)
FROM measured GROUP BY geo_id;
DROP TABLE hazards; DROP TABLE weather; DROP TABLE skies; DROP TABLE by_tract; DROP TABLE by_zip; DROP TABLE by_county; DROP TABLE town_dots;
-- A ZIP code or city that no block group of 2010 has its middle in walks like the neighborhood around its own middle.
UPDATE likeness SET walkability = t.walkability, jobs_by_car = t.jobs_by_car, jobs_by_transit = t.jobs_by_transit
FROM (SELECT * FROM (SELECT area, arg_max(tract, (people, tract)) AS tract
  FROM (SELECT unnest(['860Z200US' || zip_code, '1600000US' || place]) AS area, tract, people
  FROM dots JOIN dot_areas USING (dot) WHERE of = 'people') GROUP BY area)
      JOIN likeness ON geo_id = '1400000US' || tract) t
WHERE likeness.geo_id = t.area AND likeness.walkability IS NULL;
-- A ZIP code has price figures of its own, and a school district the ranks of its own schools.
UPDATE likeness SET price_change_1_year = p.price_change_1_year, price_change_5_years = p.price_change_5_years, price_change_10_years = p.price_change_10_years
  FROM price_changes('zip_prices') p WHERE geo_id = '860Z200US' || p.area;
DROP TABLE zip_prices;
UPDATE likeness SET school_rank = r.school_rank FROM (SELECT LEAID, sum(test_rank * tested) / sum(tested) AS school_rank FROM results GROUP BY LEAID) r
  WHERE geo_id[10:] = LEAID AND geo_id[1:3] IN ('950', '960', '970');
DROP TABLE results;
CREATE OR REPLACE TEMP TABLE of_district AS  -- the school district most people of an area live in; the secondary one where there are two
SELECT geo_id, arg_max(district, (n, district)) AS district FROM (
  SELECT geo_id, district, sum(people) AS n FROM (
    SELECT unnest(list_filter(['1400000US' || tract, '860Z200US' || zip_code, '1600000US' || place], lambda g: g IS NOT NULL)) AS geo_id,
      coalesce(unified, secondary) AS district, people
    FROM dots JOIN dot_areas USING (dot) WHERE of = 'people' AND coalesce(unified, secondary) IS NOT NULL) GROUP BY ALL) GROUP BY geo_id;

-- In 14 states most counties publish no address list. There the middle of a ZIP code is where the census found its people, and
-- the number of its addresses is the survey's number of homes.
UPDATE zips SET latitude = round(l.latitude, 5), longitude = round(l.longitude, 5), addresses = greatest(zips.addresses, homes)
FROM likeness l JOIN housing USING (geo_id) WHERE l.geo_id = '860Z200US' || zip_code AND zips.addresses < 0.5 * homes AND l.latitude IS NOT NULL;

-- Who asks "above 100,000 dollars" or "a short commute" asks the American Community Survey. Its codes for "too few answers"
-- are negative; its highest values are caps (income 250,001, home value 2,000,001, rent 3,501, tax 10,001).
CREATE OR REPLACE TEMP MACRO known(n) AS CASE WHEN n >= 0 THEN n END;
-- The middle of answers given in bands: how many chose each, and where the bands begin (and the last one ends).
CREATE OR REPLACE TEMP MACRO middle_of(n, edges) AS list_transform(list_filter(range(1, len(n) + 1), lambda i: list_sum(n[1:i]) * 2 >= list_sum(n))[1:1],
  lambda i: edges[i] + (edges[i + 1] - edges[i]) * (list_sum(n) / 2 - coalesce(list_sum(n[1:i - 1]), 0)) / nullif(n[i], 0))[1];
CREATE OR REPLACE TEMP TABLE survey AS
SELECT GEO_ID AS geo_id, B01003_E001 AS people,
  {'household_income': known(B19013_E001), 'home_value': known(B25077_E001), 'rent': known(B25064_E001), 'property_tax': known(B25103_E001),
   'college_share': round((B15003_E022 + B15003_E023 + B15003_E024 + B15003_E025) / nullif(B15003_E001, 0), 3)::DECIMAL(4, 3),
   'commute_minutes': round((2.5 * B08303_E002 + 7 * B08303_E003 + 12 * B08303_E004 + 17 * B08303_E005 + 22 * B08303_E006 + 27 * B08303_E007 + 32 * B08303_E008
   + 37 * B08303_E009 + 42 * B08303_E010 + 52 * B08303_E011 + 74 * B08303_E012 + 100 * B08303_E013) / nullif(B08303_E001, 0), 1)::DECIMAL(6, 1),
   'transit_share': round(B08301_E010 / nullif(B08301_E001, 0), 3)::DECIMAL(4, 3), 'walk_share': round(B08301_E019 / nullif(B08301_E001, 0), 3)::DECIMAL(4, 3),
   'home_office_share': round(B08301_E021 / nullif(B08301_E001, 0), 3)::DECIMAL(4, 3),
   'year_built': CASE WHEN B25035_E001 BETWEEN 1700 AND 2100 THEN B25035_E001 END,  -- the middle home
   'rent_1_bedroom': known(B25031_E003), 'rent_2_bedrooms': known(B25031_E004), 'rent_3_bedrooms': known(B25031_E005),
   -- of owners who pay 100 or more, as less is hardly insurance; 4,000 is 4,000 or more
   'home_insurance': round(middle_of([B25141_E004 + B25141_E017, B25141_E005 + B25141_E018, B25141_E006 + B25141_E019, B25141_E007 + B25141_E020,
   B25141_E008 + B25141_E021, B25141_E009 + B25141_E022, B25141_E010 + B25141_E023, B25141_E011 + B25141_E024, B25141_E012 + B25141_E025,
   B25141_E013 + B25141_E026, B25141_E014 + B25141_E027], [100, 300, 500, 800, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4000]))::INTEGER,
   -- a month; 250 is 250 or more
   'electricity_bill': round(middle_of([B25132_E004, B25132_E005, B25132_E006, B25132_E007, B25132_E008, B25132_E009],
   [0, 50, 100, 150, 200, 250, 250]))::INTEGER,
   'three_bedroom_share': round((B25041_E005 + B25041_E006 + B25041_E007) / nullif(B25041_E001, 0), 3)::DECIMAL(4, 3),
   'wired_internet_share': round(B28002_E007 / nullif(B28002_E001, 0), 3)::DECIMAL(4, 3),
   'detached_share': round(B25024_E002 / nullif(B25024_E001, 0), 3)::DECIMAL(4, 3),
   'townhouse_share': round(B25024_E003 / nullif(B25024_E001, 0), 3)::DECIMAL(4, 3),
   'apartment_share': round((B25024_E006 + B25024_E007 + B25024_E008 + B25024_E009) / nullif(B25024_E001, 0), 3)::DECIMAL(4, 3)} AS living
FROM 'data/static/landed/acs_b01003.parquet' LEFT JOIN 'data/static/landed/acs_b19013.parquet' USING (GEO_ID)
  LEFT JOIN 'data/static/landed/acs_b25077.parquet' USING (GEO_ID) LEFT JOIN 'data/static/landed/acs_b25064.parquet' USING (GEO_ID)
LEFT JOIN 'data/static/landed/acs_b25103.parquet' USING (GEO_ID) LEFT JOIN 'data/static/landed/acs_b15003.parquet' USING (GEO_ID)
  LEFT JOIN 'data/static/landed/acs_b08303.parquet' USING (GEO_ID) LEFT JOIN 'data/static/landed/acs_b08301.parquet' USING (GEO_ID)
LEFT JOIN 'data/static/landed/acs_b25035.parquet' USING (GEO_ID) LEFT JOIN 'data/static/landed/acs_b25024.parquet' USING (GEO_ID)
LEFT JOIN 'data/static/landed/acs_b25031.parquet' USING (GEO_ID) LEFT JOIN 'data/static/landed/acs_b25141.parquet' USING (GEO_ID)
  LEFT JOIN 'data/static/landed/acs_b25132.parquet' USING (GEO_ID) LEFT JOIN 'data/static/landed/acs_b25041.parquet' USING (GEO_ID)
  LEFT JOIN 'data/static/landed/acs_b28002.parquet' USING (GEO_ID);

-- What a state collects in income tax and in sales tax for each person living there (Census Bureau, fiscal 2025), in dollars. 0: it has none.
-- What Oregon files as sales tax is a tax on big companies: nothing is added in its shops.
CREATE OR REPLACE TEMP TABLE state_taxes AS
SELECT s.state, round(1000.0 * sum(thousands) FILTER (item = 'T40') / min(people))::INTEGER AS income_tax_per_person,
  round(1000.0 * coalesce(sum(thousands) FILTER (item = 'T09' AND s.state <> 'OR'), 0) / min(people))::INTEGER AS sales_tax_per_person
FROM (SELECT state_name, trim("Item") AS item, coalesce(TRY_CAST(replace(thousands, ',', '') AS DOUBLE), 0) AS thousands
  FROM 'data/static/landed/state_taxes.parquet') t JOIN states s ON lower(s.state_name) = lower(trim(t.state_name)) JOIN survey v ON v.geo_id = '0400000US'
  || s.fips GROUP BY s.state;

-- Townships and New York's boroughs: Connecticut's have new county numbers in the survey, so they meet on state and town
CREATE OR REPLACE TEMP TABLE towns AS
  SELECT 'town' AS kind, min(name) AS name, min(city_key(name)) AS city_key, min(also_called) AS also_called, state, 'census' AS source, geo_id
  FROM (SELECT DISTINCT state, GEOID_COUSUB_20[6:] AS town, GEOID_COUSUB_20 AS geoid, regexp_replace(NAMELSAD_COUSUB_20, ' [a-z]+$', '') AS name,
    census_names(NAMELSAD_COUSUB_20) AS also_called
        FROM 'data/static/landed/zcta_cousub.parquet' JOIN states ON fips = left(GEOID_COUSUB_20, 2)
          WHERE regexp_matches(NAMELSAD_COUSUB_20, ' (town|township|borough|village|city)$')) t
  JOIN (SELECT geo_id, geo_id[10:11] AS fips, geo_id[15:] AS town FROM housing WHERE starts_with(geo_id, '0600000US')) h
    ON h.town = t.town AND h.fips = left(t.geoid, 2) AND CASE h.fips WHEN '09' THEN true ELSE geo_id[10:] = geoid END
  GROUP BY state, geo_id;

-- Crimes for each 1,000 people in a year (FBI, 2025). The country has them by police force and no smaller, so a neighborhood
-- or ZIP code gets the figures of the city most of its people live in, and says so in reported_by. Outside the cities that
-- report it gets the county police's, over the people who live outside those cities. NULL: no report, which is not no crime.
CREATE OR REPLACE TEMP TABLE city_crime AS
WITH reports AS (
  SELECT s.state, c.city, regexp_replace(regexp_replace(c.city, ',.*$', ''),
    '(?i)[ -](metropolitan|metro)( police department)?$| (township|town|village|borough)$', '') AS name,
    regexp_matches(c.city, '(?i) (township|town|village|borough)\b') AS town, population, violent_crime, property_crime
  FROM 'data/static/landed/crime_city.parquet' c JOIN states s ON upper(s.state_name) = upper(trim(c.state)) WHERE population >= 500
), matches AS (
  SELECT '1600000US' || p.place AS geo_id, r.*, NOT town AS better, abs(ln(population / nullif(v.people, 0))) AS off FROM reports r
    JOIN (SELECT place, state, unnest(census_names(NAMELSAD)) AS key FROM cities) p ON p.state = r.state AND p.key = city_key(r.name)
    JOIN survey v ON v.geo_id = '1600000US' || p.place
  UNION ALL
  SELECT t.geo_id, r.*, town, abs(ln(population / nullif(v.people, 0))) FROM reports r JOIN towns t ON t.state = r.state
    AND list_contains(t.also_called, city_key(r.name)) JOIN survey v USING (geo_id)
)  -- a town and a city can share a name: the one with about as many people as the police say they serve
SELECT geo_id, min(state) AS state, arg_min(city, (off, city, population)) AS city, arg_min(population, (off, city, population)) AS population,
  arg_min(violent_crime, (off, city, population)) AS violent, arg_min(property_crime, (off, city, population)) AS property
FROM (FROM matches WHERE off < 0.5 QUALIFY row_number() OVER (PARTITION BY state, city ORDER BY better DESC, off, geo_id) = 1) GROUP BY geo_id;
CREATE OR REPLACE TEMP TABLE people_in AS  -- how many people of each neighborhood, ZIP code and county live in each city
SELECT geo_id, city_id, county_id, sum(people) AS people
FROM (SELECT unnest(['1400000US' || tract, '860Z200US' || zip_code, '0500000US' || tract[1:5]]) AS geo_id, '1600000US' || place AS city_id,
  tract[1:5] AS county_id, people FROM dots JOIN dot_areas USING (dot) WHERE of = 'people') WHERE geo_id IS NOT NULL GROUP BY ALL;
CREATE OR REPLACE TEMP TABLE county_crime AS
WITH reports AS (SELECT s.state, regexp_replace(c.county, ' County( Police Department)?$| Police Department$', '') AS county, sum(violent_crime) AS violent,
  sum(property_crime) AS property FROM 'data/static/landed/crime_county.parquet' c JOIN states s ON upper(s.state_name) = upper(trim(c.state)) GROUP BY ALL),
outside AS (SELECT county_id, sum(people) AS people FROM people_in p WHERE starts_with(geo_id, '0500000US')
  AND NOT EXISTS (FROM city_crime c WHERE c.geo_id = p.city_id AND c.violent IS NOT NULL) GROUP BY county_id)
SELECT county_id, c.county || ' police' AS reported_by, 1000.0 * violent / people AS violent, 1000.0 * property / people AS property
FROM reports r JOIN counties c ON c.state = r.state AND regexp_replace(c.county, ' (County|Parish|Borough|Municipality|Census Area|city)$', '') = r.county
  JOIN outside o USING (county_id) WHERE people >= 2000;
CREATE OR REPLACE TEMP TABLE crime AS
WITH main AS (SELECT geo_id, arg_max(city_id, (people, city_id)) AS city_id, arg_max(county_id, (people, city_id)) AS county_id
  FROM (SELECT geo_id, city_id, min(county_id) AS county_id, sum(people) AS people FROM people_in WHERE NOT starts_with(geo_id, '0500000US') GROUP BY ALL)
  GROUP BY geo_id)
SELECT geo_id, {'violent': round(violent, 1)::DECIMAL(6, 1), 'property': round(property, 1)::DECIMAL(6, 1), 'reported_by': reported_by} AS crime FROM (
  SELECT geo_id, 1000.0 * violent / population AS violent, 1000.0 * property / population AS property, city || ' police' AS reported_by FROM city_crime
  UNION ALL
  SELECT m.geo_id, coalesce(1000.0 * c.violent / population, y.violent), coalesce(1000.0 * c.property / population, y.property), CASE WHEN c.violent IS NOT NULL
    THEN c.city || ' police' ELSE y.reported_by END
  FROM main m LEFT JOIN city_crime c ON c.geo_id = m.city_id LEFT JOIN cities p ON '1600000US' || p.place = m.city_id
  LEFT JOIN county_crime y ON y.county_id = m.county_id AND c.violent IS NULL AND CASE WHEN p.place IS NULL THEN true ELSE ends_with(p.NAMELSAD, ' CDP') END
  UNION ALL
  SELECT '0400000US' || fips, 1000.0 * sum(violent) / sum(population), 1000.0 * sum(property) / sum(population), 'the cities that report' FROM city_crime
    JOIN states USING (state) GROUP BY fips
) WHERE coalesce(violent, property) IS NOT NULL;
DROP TABLE city_crime; DROP TABLE people_in; DROP TABLE county_crime;
-- The larger areas that no single police force answers for: the average of their neighborhoods, by people, where most have a report.
CREATE OR REPLACE TEMP TABLE neighborhoods_in AS  -- which neighborhoods each larger area has, with how many people
SELECT geo_id, tract, sum(people) AS people
  FROM (SELECT unnest(list_filter(['1600000US' || a.place, '9700000US' || a.unified, '9600000US' || a.secondary, '9500000US' || a.elementary,
  '0500000US' || a.tract[1:5], metro_geo, '0400000US' || a.tract[1:2], '0100000US'], lambda g: g IS NOT NULL)) AS geo_id, tract, people
  FROM dots JOIN dot_areas a USING (dot) LEFT JOIN metros m ON m.county_id = a.tract[1:5] WHERE of = 'people' AND tract IS NOT NULL) GROUP BY ALL;
INSERT INTO crime
SELECT geo_id, {'violent': round(violent, 1)::DECIMAL(6, 1), 'property': round(property, 1)::DECIMAL(6, 1), 'reported_by': 'the police forces in it'} FROM (
  SELECT n.geo_id, sum(n.people * c.crime.violent) / sum(n.people) FILTER (c.crime.violent IS NOT NULL) AS violent,
    sum(n.people * c.crime.property) / sum(n.people) FILTER (c.crime.property IS NOT NULL) AS property
  FROM neighborhoods_in n LEFT JOIN crime c ON c.geo_id = '1400000US' || n.tract WHERE n.geo_id[1:3] IN ('050', '310', '010') GROUP BY n.geo_id
    HAVING sum(n.people) FILTER (c.crime.violent IS NOT NULL) > 0.6 * sum(n.people));

-- How far the nearest of each kind is from where the people of a neighborhood or ZIP code live, and how many are within a
-- mile. In four rounds, each only for what the one before did not find: within 1 mile, 6 miles, 20 miles, 60 miles.
CREATE OR REPLACE TEMP TABLE middles AS
SELECT geo_id, latitude, longitude FROM likeness WHERE starts_with(geo_id, '1400000US') AND latitude IS NOT NULL UNION ALL SELECT '860Z200US' || zip_code,
  latitude, longitude FROM zips;
CREATE OR REPLACE TEMP TABLE targets AS SELECT kind, latitude, longitude, outline FROM located WHERE kind <> 'flood_zone';
CREATE OR REPLACE TEMP MACRO around(wanted, high, wide, reach) AS TABLE
SELECT geo_id, kind, min(miles) AS miles, count(kind) FILTER (miles <= 1 AND NOT outline) AS within_mile
FROM (SELECT m.geo_id, t.kind, t.outline, static_miles(m.latitude, m.longitude, t.latitude, t.longitude) AS miles
      FROM (SELECT w.geo_id, w.kind, latitude, longitude, floor(latitude / high)::INTEGER + dy AS cy, floor(longitude / wide)::INTEGER + dx AS cx
        FROM query_table(wanted) w JOIN middles USING (geo_id) CROSS JOIN range(-1, 2) i(dx) CROSS JOIN range(-1, 2) j(dy)) m
      JOIN (SELECT *, floor(latitude / high)::INTEGER AS cy, floor(longitude / wide)::INTEGER AS cx FROM targets) t USING (kind, cy, cx))
WHERE miles <= reach GROUP BY ALL;
CREATE OR REPLACE TEMP TABLE round_1 AS SELECT geo_id, kind FROM middles CROSS JOIN (SELECT DISTINCT kind FROM targets);
CREATE OR REPLACE TEMP TABLE found_1 AS FROM around('round_1', 0.0146, 0.036, 1);
CREATE OR REPLACE TEMP TABLE round_2 AS FROM round_1 ANTI JOIN found_1 USING (geo_id, kind);
DROP TABLE round_1;
CREATE OR REPLACE TEMP TABLE found_2 AS FROM around('round_2', 0.0875, 0.215, 6);
CREATE OR REPLACE TEMP TABLE round_3 AS FROM round_2 ANTI JOIN found_2 USING (geo_id, kind);
DROP TABLE round_2;
CREATE OR REPLACE TEMP TABLE found_3 AS FROM around('round_3', 0.2917, 0.717, 20);
CREATE OR REPLACE TEMP TABLE round_4 AS FROM round_3 ANTI JOIN found_3 USING (geo_id, kind);
DROP TABLE round_3;
CREATE OR REPLACE TEMP TABLE found_4 AS FROM around('round_4', 0.875, 2.15, 60);
DROP TABLE middles; DROP TABLE round_4;
CREATE OR REPLACE TEMP TABLE each_near AS FROM found_1 UNION ALL FROM found_2 UNION ALL FROM found_3 UNION ALL FROM found_4;
DROP TABLE found_1; DROP TABLE found_2; DROP TABLE found_3; DROP TABLE found_4;
-- Added up: for a city, school district, county, metro area, state and the country, the middle of its neighborhoods, so that
-- half of them are nearer and have more. None within 60 miles counts as far away.
-- Ranked and the middle one or two taken, in place of median(): that keeps every value of 2.4 million groups in memory at once
-- (6 GB, and it cannot go to disk), and a sort can.
INSERT INTO each_near
WITH every AS (
  SELECT a.geo_id, k.kind, coalesce(miles, 99) AS miles, coalesce(within_mile, 0) AS within_mile
  FROM neighborhoods_in a CROSS JOIN (SELECT DISTINCT kind FROM targets) k LEFT JOIN each_near n ON n.geo_id = '1400000US' || tract AND n.kind = k.kind),
ranked AS (
  SELECT geo_id, kind, miles, within_mile, row_number() OVER (PARTITION BY geo_id, kind ORDER BY miles) AS by_miles,
         row_number() OVER (PARTITION BY geo_id, kind ORDER BY within_mile) AS by_count, count(kind) OVER (PARTITION BY geo_id, kind) AS n FROM every),
middle AS (
  SELECT geo_id, kind, avg(miles) FILTER (by_miles IN ((n + 1) // 2, (n + 2) // 2)) AS miles,
         avg(within_mile) FILTER (by_count IN ((n + 1) // 2, (n + 2) // 2)) AS within_mile FROM ranked GROUP BY ALL)
SELECT geo_id, kind, CASE WHEN miles <= 60 THEN miles END AS miles, floor(within_mile)::INTEGER AS within_mile FROM middle;
DROP TABLE neighborhoods_in; DROP TABLE targets;
CREATE OR REPLACE TEMP TABLE nearest AS
WITH n AS (FROM each_near WHERE coalesce(miles, within_mile) IS NOT NULL),
far AS (PIVOT n ON kind IN ('highway', 'main_road', 'railway', 'train_station', 'bus_stop', 'ferry_terminal', 'airport', 'school', 'college', 'daycare',
  'library', 'park', 'playground', 'dog_park', 'nature_reserve', 'hiking_trail', 'swimming_pool', 'community_center', 'golf_course', 'ski_resort', 'marina',
  'beach', 'ocean', 'lake', 'grocery', 'small_grocery', 'pharmacy', 'hospital', 'urgent_care', 'veterinarian', 'restaurant', 'coffee_shop', 'bar', 'gym',
  'farmers_market', 'movie_theater', 'live_venue', 'museum', 'hardware_store', 'post_office', 'police_station', 'fire_station', 'superfund_site', 'ev_charger',
  'historic_place', 'historic_district', 'railway_crossing') USING round(min(miles), 2)::DECIMAL(5, 2) GROUP BY geo_id),
many AS (PIVOT n ON kind IN ('restaurant', 'coffee_shop', 'bar', 'grocery', 'small_grocery', 'pharmacy', 'park', 'playground', 'school', 'daycare', 'library',
  'gym', 'bus_stop', 'train_station', 'museum', 'live_venue', 'ev_charger', 'historic_place', 'fatal_crash') USING min(within_mile)::INTEGER GROUP BY geo_id)
SELECT geo_id, -- NULL: none within 60 miles
  {'highway': far.highway, 'main_road': far.main_road, 'railway': far.railway, 'train_station': far.train_station, 'bus_stop': far.bus_stop,
  'ferry_terminal': far.ferry_terminal, 'airport': far.airport, 'school': far.school, 'college': far.college, 'daycare': far.daycare, 'library': far.library,
  'park': far.park, 'playground': far.playground, 'dog_park': far.dog_park, 'nature_reserve': far.nature_reserve, 'hiking_trail': far.hiking_trail,
  'swimming_pool': far.swimming_pool, 'community_center': far.community_center, 'golf_course': far.golf_course, 'ski_resort': far.ski_resort,
  'marina': far.marina, 'beach': far.beach, 'ocean': far.ocean, 'lake': far.lake, 'grocery': far.grocery, 'small_grocery': far.small_grocery,
  'pharmacy': far.pharmacy, 'hospital': far.hospital, 'urgent_care': far.urgent_care, 'veterinarian': far.veterinarian, 'restaurant': far.restaurant,
  'coffee_shop': far.coffee_shop, 'bar': far.bar, 'gym': far.gym, 'farmers_market': far.farmers_market, 'movie_theater': far.movie_theater,
  'live_venue': far.live_venue, 'museum': far.museum, 'hardware_store': far.hardware_store, 'post_office': far.post_office,
  'police_station': far.police_station, 'fire_station': far.fire_station, 'superfund_site': far.superfund_site, 'ev_charger': far.ev_charger,
  'historic_place': far.historic_place, 'historic_district': far.historic_district, 'railway_crossing': far.railway_crossing} AS miles_to,
  {'restaurant': coalesce(many.restaurant, 0), 'coffee_shop': coalesce(many.coffee_shop, 0), 'bar': coalesce(many.bar, 0), 'grocery': coalesce(many.grocery, 0),
  'small_grocery': coalesce(many.small_grocery, 0), 'pharmacy': coalesce(many.pharmacy, 0), 'park': coalesce(many.park, 0),
  'playground': coalesce(many.playground, 0), 'school': coalesce(many.school, 0), 'daycare': coalesce(many.daycare, 0), 'library': coalesce(many.library, 0),
  'gym': coalesce(many.gym, 0), 'bus_stop': coalesce(many.bus_stop, 0), 'train_station': coalesce(many.train_station, 0), 'museum': coalesce(many.museum, 0),
  'live_venue': coalesce(many.live_venue, 0), 'ev_charger': coalesce(many.ev_charger, 0), 'historic_place': coalesce(many.historic_place, 0),
  'fatal_crash': coalesce(many.fatal_crash, 0)} AS within_mile
FROM far JOIN many USING (geo_id);
DROP TABLE each_near;

-- 7. THE TRANSFORMATION: all of it in one table.
CREATE OR REPLACE TEMP MACRO counted(n, known) AS CASE WHEN known THEN coalesce(n, 0)::INTEGER END;
-- Whole numbers of 0.00001 degrees take half the room of floating point ones; read.sql turns them back.
COPY (SELECT * REPLACE (latitude::DECIMAL(8, 5) AS latitude, longitude::DECIMAL(9, 5) AS longitude),
             NOT outline AND CASE WHEN name IS NULL THEN kind IN ('park', 'playground', 'dog_park', 'ferry_terminal', 'fatal_crash', 'railway_crossing')
             ELSE true END AS pinned FROM (
WITH inside AS (PIVOT (SELECT zip_code, kind FROM located WHERE NOT outline AND zip_code IS NOT NULL)
           ON kind IN ('school', 'college', 'park', 'playground', 'dog_park', 'library', 'grocery', 'small_grocery', 'pharmacy', 'hospital', 'train_station',
             'bus_stop') USING count(kind) GROUP BY zip_code),
far AS (  -- things worth a drive: the nearest within about 100 miles
  SELECT zip_code, kind, {'name': arg_min(name, (miles, name)), 'miles': round(min(miles), 1)} AS nearest
  FROM (SELECT z.zip_code, l.kind, l.name, static_miles(z.latitude, z.longitude, l.latitude, l.longitude) AS miles
        FROM zips z JOIN located l ON l.kind IN ('train_station', 'hospital', 'airport') AND abs(l.latitude - z.latitude) < 1.5
          AND abs(l.longitude - z.longitude) < 2.5) GROUP BY ALL
),
zip_rows AS (
  SELECT 'zip' AS kind, z.zip_code AS name, z.state, z.latitude, z.longitude, z.zip_code, 'census' AS source, map_shape(zs.shape) AS shape,
    -- a ZIP code made since 2020 has no outline, so what is in it is unknown (NULL), not none
    {'post_city': post_city, 'place': place, 'county': county, 'land_sq_miles': land_sq_miles, 'addresses': addresses, 'has_shape': has_shape,
     'schools': counted(i.school, has_shape), 'colleges': counted(i.college, has_shape), 'parks': counted(i.park, has_shape),
     'playgrounds': counted(i.playground, has_shape), 'dog_parks': counted(i.dog_park, has_shape), 'libraries': counted(i."library", has_shape),
     'groceries': counted(i.grocery, has_shape), 'small_groceries': counted(i.small_grocery, has_shape), 'pharmacies': counted(i.pharmacy, has_shape),
     'hospitals': counted(i.hospital, has_shape), 'train_stations': counted(i.train_station, has_shape), 'bus_stops': counted(i.bus_stop, has_shape),
     'nearest_train_station': t.nearest.name, 'train_station_miles': t.nearest.miles, 'nearest_hospital': h.nearest.name, 'hospital_miles': h.nearest.miles,
     'nearest_airport': a.nearest.name, 'airport_miles': a.nearest.miles} AS zip_facts,
    '860Z200US' || z.zip_code AS geo_id
  FROM zips z LEFT JOIN zip_shapes zs USING (zip_code) LEFT JOIN inside i USING (zip_code) LEFT JOIN far t ON t.zip_code = z.zip_code
    AND t.kind = 'train_station'
  LEFT JOIN far h ON h.zip_code = z.zip_code AND h.kind = 'hospital' LEFT JOIN far a ON a.zip_code = z.zip_code AND a.kind = 'airport'
),
city_rows AS (
  SELECT 'city' AS kind, NAME AS name, city_key(NAME) AS city_key, census_names(NAMELSAD) AS also_called, STUSPS AS state, INTPTLAT AS latitude,
    INTPTLONG::DOUBLE AS longitude, 'census' AS source, map_shape(geom) AS shape, '1600000US' || GEOID AS geo_id
  FROM 'data/static/landed/place_shapes.parquet' SEMI JOIN states ON fips = STATEFP
    LEFT JOIN (SELECT GEOID, INTPTLAT, INTPTLONG FROM 'data/static/landed/place_points.parquet') USING (GEOID)
),
neighborhood_rows AS (
  SELECT 'neighborhood' AS kind, concat_ws(', ', t.name, c.name, t.county) AS name, c.name AS in_city, h.zip_code, t.state, round(l.latitude, 5) AS latitude,
    round(l.longitude, 5) AS longitude, 'census' AS source, map_shape(t.shape) AS shape, '1400000US' || tract AS geo_id
  FROM tracts t LEFT JOIN likeness l ON l.geo_id = '1400000US' || tract
  -- the city and the ZIP code most of its people are in
  LEFT JOIN (SELECT tract, arg_max(place, (people, place)) AS place FROM (SELECT tract, place, sum(people) AS people FROM dots JOIN dot_areas USING (dot)
    WHERE of = 'people' GROUP BY ALL) GROUP BY tract) m USING (tract) LEFT JOIN cities c ON c.place = m.place
  LEFT JOIN (SELECT tract, arg_max(zip_code, (people, zip_code)) AS zip_code
    FROM (SELECT tract, zip_code, sum(people) AS people FROM dots JOIN dot_areas USING (dot)
    WHERE of = 'people' GROUP BY ALL) GROUP BY tract) h USING (tract)
),
county_rows AS (
  SELECT 'county' AS kind, county AS name, c.state, round(l.latitude, 5) AS latitude, round(l.longitude, 5) AS longitude, 'census' AS source,
    map_shape(shape) AS shape, '0500000US' || county_id AS geo_id
  FROM counties c LEFT JOIN likeness l ON l.geo_id = '0500000US' || county_id
),
metro_rows AS (  -- filed under the state its name starts with; states has them all
  SELECT 'metro' AS kind, min(metro) AS name, min(size) AS detail, regexp_extract(min(metro), ', ([A-Z]{2})', 1) AS state,
    min(round(l.latitude, 5)) AS latitude, min(round(l.longitude, 5)) AS longitude, 'census' AS source, map_shape(ST_Union_Agg(shape)) AS shape,
    metro_geo AS geo_id
  FROM metros JOIN counties USING (county_id) LEFT JOIN likeness l ON l.geo_id = metro_geo GROUP BY metro_geo
),
belongs AS (  -- the county most of its people live in, and that county's metro area
  SELECT b.geo_id, c.county AS in_county, metro AS in_metro FROM (
    SELECT geo_id, arg_max(county_id, (people, county_id)) AS county_id FROM (SELECT geo_id, tract[1:5] AS county_id, sum(people) AS people FROM (
      SELECT unnest(list_filter(['1400000US' || tract, '860Z200US' || zip_code, '1600000US' || place, '9700000US' || unified, '9600000US' || secondary,
        '9500000US' || elementary, '0500000US' || tract[1:5]], lambda g: g IS NOT NULL)) AS geo_id, tract, people FROM dots JOIN dot_areas USING (dot)
        WHERE of = 'people' AND tract IS NOT NULL) GROUP BY ALL) GROUP BY geo_id) b
  JOIN counties c USING (county_id) LEFT JOIN metros USING (county_id)
),
district_rows AS (
  SELECT 'school_district' AS kind, d.name, CASE d.kind WHEN 'unsd' THEN 'unified' WHEN 'elsd' THEN 'elementary' ELSE 'secondary' END AS detail, d.state,
    round(l.latitude, 5) AS latitude, round(l.longitude, 5) AS longitude, 'census' AS source, map_shape(shape) AS shape,
         CASE d.kind WHEN 'unsd' THEN '9700000US' WHEN 'elsd' THEN '9500000US' ELSE '9600000US' END || district AS geo_id, ltrim(LOGRADE, '0') AS low_grade,
           ltrim(HIGRADE, '0') AS high_grade, n.students, n.students_per_teacher
  FROM districts d LEFT JOIN likeness l ON l.geo_id = CASE d.kind WHEN 'unsd' THEN '9700000US' WHEN 'elsd' THEN '9500000US' ELSE '9600000US' END || district
  -- New York City's schools report under 32 parts of the city, which are one district on the map
  LEFT JOIN (SELECT CASE WHEN starts_with(LEA_NAME, 'NEW YORK CITY GEOGRAPHIC DISTRICT') THEN '3620580' ELSE LEAID END AS LEAID,
    sum(STUDENT_COUNT)::INTEGER AS students, round(sum(STUDENT_COUNT) FILTER (TEACHERS > 0) / nullif(sum(TEACHERS) FILTER (STUDENT_COUNT > 0), 0),
    1) AS students_per_teacher
             FROM (SELECT NCESSCH, LEAID, STUDENT_COUNT FROM 'data/static/landed/school_students.parquet')
               LEFT JOIN (SELECT LEAID, min(LEA_NAME) AS LEA_NAME FROM 'data/static/landed/school_grades.parquet' GROUP BY LEAID) USING (LEAID)
             LEFT JOIN (SELECT NCESSCH, TEACHERS FROM 'data/static/landed/school_teachers.parquet') USING (NCESSCH) GROUP BY ALL) n ON n.LEAID = d.district
),
hood_rows AS (  -- tracts: each with the share of its buildings that stand in the neighborhood
  SELECT 'named_neighborhood' AS kind, h.id AS detail, h.name, city_key(h.name) AS city_key,
    list_distinct(list_filter([city_key(n) FOR n IN h.also_called IF regexp_matches(strip_accents(n), '^[ -~]+$')],
    lambda n: n <> city_key(h.name))) AS also_called,
         h.state, h.latitude, h.longitude, h.outline, 'overture' AS source, coalesce(c.name, h.parts[1], y.county) AS in_city, y.county AS in_county,
         m.metro AS in_metro, h.parts, z.zip_codes, z.zip_codes[1] AS zip_code, t.tracts, map_shape(h.shape) AS shape
  FROM hoods h JOIN hood_zips z USING (hood)
  LEFT JOIN (SELECT hood, arg_max(place, (n, place)) AS place FROM (SELECT hood, place, sum(buildings) AS n FROM hood_dots GROUP BY ALL)
    GROUP BY hood) p USING (hood)
    LEFT JOIN cities c USING (place)
  LEFT JOIN (SELECT hood, arg_max(tract, (n, tract))[1:5] AS county_id, sum(n) AS buildings,
    list({'tract': tract, 'part': round(least(n / whole, 1), 3)::DECIMAL(4, 3)}
    ORDER BY n DESC, tract) FILTER (n / whole >= 0.005) AS tracts
             FROM (SELECT hood, tract, sum(buildings)::DOUBLE AS n FROM hood_dots WHERE tract IS NOT NULL GROUP BY ALL)
               JOIN (SELECT tract, sum(buildings) AS whole FROM dots JOIN dot_areas USING (dot) WHERE of = 'floods' GROUP BY tract) USING (tract)
               GROUP BY hood) t USING (hood)
  LEFT JOIN counties y USING (county_id) LEFT JOIN metros m USING (county_id)
  QUALIFY row_number() OVER (PARTITION BY h.state, coalesce(c.name, h.parts[1], y.county), city_key(h.name) ORDER BY h.outline DESC,
    t.buildings DESC NULLS LAST, h.id) = 1
),
state_rows AS (SELECT 'state' AS kind, state_name AS name, state, 'census' AS source, '0400000US' || fips AS geo_id FROM states),
everything AS (
  SELECT kind, name, detail, state, tile_x(longitude) AS x, tile_y(latitude) AS y, latitude, longitude, outline, zip_code, source, level, low_grade, high_grade,
    students, students_per_teacher, run_by, test_rank, reading_percent, math_percent, graduation_percent FROM located
  UNION ALL BY NAME FROM zip_rows
  UNION ALL BY NAME FROM city_rows
  UNION ALL BY NAME FROM towns
  UNION ALL BY NAME FROM neighborhood_rows
  UNION ALL BY NAME FROM hood_rows
  UNION ALL BY NAME FROM county_rows
  UNION ALL BY NAME FROM metro_rows
  UNION ALL BY NAME FROM district_rows
  UNION ALL BY NAME FROM state_rows
  UNION ALL BY NAME SELECT 'country' AS kind, 'United States' AS name, 'US' AS state, 'census' AS source, '0100000US' AS geo_id
  UNION ALL BY NAME SELECT 'city_name' AS kind, city AS name, city AS city_key, state, rank::UTINYINT AS rank, zip_codes, 'census' AS source FROM city_names
  UNION ALL BY NAME SELECT 'transit_line' AS kind, name, mode AS detail, state, agency, short_name, color, 'ntm' AS source, shape FROM transit_lines
)
SELECT e.kind, e.name, e.detail, e.state, zip_code, e.latitude, e.longitude, x, y, outline, source, geo_id,
       CASE WHEN geo_id IS NOT NULL AND homes IS NOT NULL THEN {'total': homes, 'owned': owned, 'rented': rented, 'for_rent': for_rent, 'for_sale': for_sale}
         END AS homes,
       survey.people, survey.living, crime.crime, district_name AS school_district, miles_to, within_mile,
       CASE WHEN l.geo_id IS NOT NULL THEN {'walkability': round(l.walkability, 1)::DECIMAL(6, 1), 'jobs_by_car': round(l.jobs_by_car)::INTEGER,
         'jobs_by_transit': round(l.jobs_by_transit)::INTEGER} END AS getting_around,
       CASE WHEN l.geo_id IS NOT NULL THEN {'in_flood_zone': round(l.in_flood_zone, 3)::DECIMAL(4, 3), 'flood': round(l.flood)::UTINYINT,
         'coastal_flood': round(l.coastal_flood)::UTINYINT, 'wildfire': round(l.wildfire)::UTINYINT, 'hurricane': round(l.hurricane)::UTINYINT,
         'tornado': round(l.tornado)::UTINYINT, 'earthquake': round(l.earthquake)::UTINYINT, 'heat': round(l.heat)::UTINYINT,
         'winter_storm': round(l.winter_storm)::UTINYINT, 'hail': round(l.hail)::UTINYINT, 'disasters': round(l.disasters)::UTINYINT,
         'fine_particles': round(l.fine_particles, 1)::DECIMAL(4, 1), 'radon_zone': round(l.radon_zone)::UTINYINT} END AS risk,
       CASE WHEN l.geo_id IS NOT NULL THEN {'winter_low': round(l.winter_low)::SMALLINT, 'summer_high': round(l.summer_high)::SMALLINT,
         'rain_inches': round(l.rain_inches)::SMALLINT, 'snow_inches': round(l.snow_inches)::SMALLINT, 'days_above_90': round(l.days_above_90)::SMALLINT,
         'nights_below_32': round(l.nights_below_32)::SMALLINT, 'snowy_days': round(l.snowy_days)::SMALLINT,
         'heating_degree_days': round(l.heating_degree_days)::SMALLINT, 'cooling_degree_days': round(l.cooling_degree_days)::SMALLINT,
         'summer_dew_point': round(l.summer_dew_point)::SMALLINT, 'clear_sky_percent': round(l.clear_sky_percent)::UTINYINT} END AS climate,
       CASE WHEN l.geo_id IS NOT NULL THEN {'price_change_1_year': round(l.price_change_1_year, 3)::DECIMAL(6, 3),
         'price_change_5_years': round(l.price_change_5_years, 3)::DECIMAL(6, 3), 'price_change_10_years': round(l.price_change_10_years, 3)::DECIMAL(6, 3),
         'new_homes_per_1000': round(l.new_homes_per_1000, 1)::DECIMAL(6, 1), 'power_price': round(l.power_price, 1)::DECIMAL(4, 1),
         'insurance_not_renewed': round(l.insurance_not_renewed, 4)::DECIMAL(5, 4), 'income_tax_per_person': income_tax_per_person,
         'sales_tax_per_person': sales_tax_per_person, 'fair_rent_studio': round(l.fair_rent_studio)::INTEGER,
         'fair_rent_1_bedroom': round(l.fair_rent_1_bedroom)::INTEGER, 'fair_rent_2_bedrooms': round(l.fair_rent_2_bedrooms)::INTEGER,
         'fair_rent_3_bedrooms': round(l.fair_rent_3_bedrooms)::INTEGER, 'fair_rent_4_bedrooms': round(l.fair_rent_4_bedrooms)::INTEGER,
         'loan_limit': round(l.loan_limit)::INTEGER, 'rural_loan_share': round(l.rural_loan_share, 3)::DECIMAL(4, 3)} END AS market,
       round(l.school_rank)::UTINYINT AS school_rank, test_rank, reading_percent, math_percent, graduation_percent,
       level, low_grade, high_grade, students, students_per_teacher, run_by,
       CASE WHEN shape IS NOT NULL AND kind <> 'transit_line' THEN {'west': ST_XMin(shape)::FLOAT, 'south': ST_YMin(shape)::FLOAT,
         'east': ST_XMax(shape)::FLOAT, 'north': ST_YMax(shape)::FLOAT} END AS box,
       in_city, coalesce(e.in_county, belongs.in_county) AS in_county, coalesce(e.in_metro, belongs.in_metro) AS in_metro, zip_facts, city_key, also_called,
       rank, zip_codes, parts, tracts, agency, short_name, color, shape
FROM everything e LEFT JOIN housing USING (geo_id) LEFT JOIN survey USING (geo_id) LEFT JOIN crime USING (geo_id) LEFT JOIN nearest USING (geo_id)
  LEFT JOIN likeness l USING (geo_id) LEFT JOIN belongs USING (geo_id) LEFT JOIN state_taxes ON state_taxes.state = e.state
LEFT JOIN of_district o USING (geo_id) LEFT JOIN (SELECT district, min(name) AS district_name FROM districts GROUP BY district) d USING (district)
)) TO 'data/static/us.parquet' (FORMAT parquet, COMPRESSION zstd);

-- 8. THE FILES. The table goes into four, by who reads it (read.sql, whole.sql), and nothing that runs is in two of them:
--   ask/places     every place with a pin. ChatGPT asks it and the search for homes measures to it.
--   us/outlines    edges and lines, and stops without a name: only measured to.
--   us/areas       of the areas, the rows and columns a search asks.
--   build/areas    every area with all that is known of it, and its shape. Steps 5 and 6 and the checks read it; it is not sent to the server.
-- Near things lie together: they pack small, and a question about a spot opens a few row groups. Places are in blocks of 20 by 20 tiles, about 200 by
-- 100 miles, and by kind within one, since the map is asked for all kinds around a spot; lines are asked for by kind. One file reads as fast as one
-- for each state did, with a small part of their headers (docs/evaluation/map-size.md).
SET preserve_insertion_order = true;
COPY (SELECT kind, name, detail,
             -- the words of detail, one by one, and what can be said of a school
             list_filter(list_distinct(list_transform(string_split(coalesce(detail, ''), ', '),
             lambda t: replace(lower(CASE WHEN starts_with(ltrim(t, '0123456789'), ' ') THEN ltrim(ltrim(t, '0123456789')) ELSE t END), ' ', '_'))
                 || CASE WHEN kind = 'school' THEN [CASE WHEN starts_with(detail, 'public charter') THEN 'public' END,
                 CASE WHEN starts_with(detail, 'public charter')
                 THEN 'charter' END, CASE WHEN high_grade = '12' THEN 'has_grade_12' END, CASE WHEN low_grade IN ('PK', 'KG') THEN 'has_kindergarten' END,
                 CASE WHEN students >= 1000 THEN 'large' WHEN students BETWEEN 1 AND 299 THEN 'small' END, CASE WHEN test_rank >= 90 THEN 'top_results' END,
                 CASE WHEN test_rank >= 67 THEN 'good_results' END, CASE WHEN graduation_percent >= 95 THEN 'nearly_all_graduate' END,
                 CASE WHEN students_per_teacher < 14 THEN 'small_classes' END] ELSE [] END), lambda t: t IS NOT NULL AND t <> ''
                 AND NOT starts_with(t, 'grades') AND NOT starts_with(t, 'public_charter') AND t[1] NOT BETWEEN '0' AND '9') AS tags,
             state, zip_code, latitude, longitude, x, y, source, level AS school_level, low_grade, high_grade, students, students_per_teacher,
             run_by AS district, test_rank, reading_percent, math_percent, graduation_percent
      FROM 'data/static/us.parquet' WHERE x IS NOT NULL AND pinned
      ORDER BY x // 20, y // 20, kind, x, y, latitude, longitude, name, detail, students)
TO 'db/static/data/ask/places.parquet' (FORMAT parquet, COMPRESSION zstd, COMPRESSION_LEVEL 19, PARQUET_VERSION v2, ROW_GROUP_SIZE 40960);
COPY (SELECT kind, name, detail, state, zip_code, latitude, longitude, x, y, outline, source
      FROM 'data/static/us.parquet' WHERE x IS NOT NULL AND NOT pinned
      ORDER BY kind, state, x, y, latitude, longitude, name, detail)
TO 'db/static/data/us/outlines.parquet' (FORMAT parquet, COMPRESSION zstd, COMPRESSION_LEVEL 19, PARQUET_VERSION v2, ROW_GROUP_SIZE 122880);
COPY (SELECT kind, name, detail, state, zip_code, latitude, longitude, outline, geo_id, homes, people, living, crime, school_district, getting_around, risk,
             climate, market, school_rank, in_city, in_county, in_metro, zip_facts, city_key, also_called, rank, zip_codes, parts
      FROM 'data/static/us.parquet' WHERE kind IN ('zip', 'city', 'town', 'city_name', 'named_neighborhood')
      ORDER BY kind, state, name, zip_code, detail, latitude, longitude, geo_id)
TO 'db/static/data/us/areas.parquet' (FORMAT parquet, COMPRESSION zstd, COMPRESSION_LEVEL 19, PARQUET_VERSION v2, ROW_GROUP_SIZE 20480);
COPY (SELECT * EXCLUDE (x, y, pinned, test_rank, reading_percent, math_percent, graduation_percent, level, low_grade, high_grade, run_by)
      FROM 'data/static/us.parquet' WHERE x IS NULL ORDER BY kind, state, name, zip_code, detail, latitude, longitude, geo_id)
TO 'db/static/data/build/areas.parquet' (FORMAT parquet, COMPRESSION zstd, COMPRESSION_LEVEL 12, PARQUET_VERSION v2, ROW_GROUP_SIZE 20480);
