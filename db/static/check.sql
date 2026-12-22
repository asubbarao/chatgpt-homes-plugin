-- Is the built static layer sound? Stops with an error at the first thing that is not. Run from the repo folder after a
-- rebuild: duckdb -bail -c ".read db/static/check.sql"
.read db/static/read.sql
CREATE OR REPLACE TEMP MACRO must(what, holds) AS CASE WHEN holds THEN what ELSE error('static layer: not true that ' || what) END;

SELECT must('all 50 states and DC have points', count(DISTINCT state) = 51) FROM static_points;
SELECT must('every state has schools, parks, groceries, hospitals and bus stops', count(*) = 51 * 5)
FROM (SELECT DISTINCT state, kind FROM static_points WHERE kind IN ('school', 'park', 'grocery', 'hospital', 'bus_stop'));
SELECT must('there is about as much of each kind as the country has', bool_and(n BETWEEN low AND high) AND count(*) = 9)
FROM (SELECT kind, count(*) AS n FROM static_points WHERE NOT outline GROUP BY kind)
JOIN (VALUES ('school', 110000, 135000), ('college', 5000, 8000), ('grocery', 35000, 50000), ('hospital', 5000, 8000), ('pharmacy', 40000, 70000),
             ('library', 15000, 30000), ('train_station', 4000, 7000), ('bus_stop', 500000, 900000), ('park', 120000, 250000)) t(kind, low, high) USING (kind);
SELECT must('points carry the tile they are in', bool_and(x = floor(longitude / 0.15) AND y = floor(latitude / 0.075))) FROM static_points;
SELECT must('ZIP codes are unique', count(*) = count(DISTINCT zip_code) AND count(*) > 33000) FROM static_zips;
SELECT must('ZIP codes keep their leading zeros', bool_and(length(zip_code) = 5)) FROM static_zips;
SELECT must('nearly every ZIP code with an outline has one here', count(*) FILTER (s.zip_code IS NULL) = 0) FROM static_zips z LEFT JOIN static_zip_shapes s USING (zip_code) WHERE z.has_shape;
SELECT must('Austin, Boise, Nashville and St Louis are found by their everyday names', count(DISTINCT state) = 4)
FROM static_city_zips WHERE (state, city) IN (('TX', 'austin'), ('ID', 'boise'), ('TN', 'nashville'), ('MO', 'st louis'));

-- Known neighbours, at distances checked against a map.
SELECT must('Central Park is beside the Museum of Natural History', bool_or(kind = 'park' AND name = 'Central Park' AND miles < 0.1)) FROM nearest_places(40.7810, -73.9730, ['park'], 1);
SELECT must('the museum has its subway stop', bool_or(name LIKE '81 St%' AND detail = 'subway')) FROM nearest_places(40.7810, -73.9730, ['train_station'], 1);
SELECT must('Union Station in Washington is a station', bool_or(name ILIKE '%union station%' AND miles < 0.2)) FROM nearest_places(38.8977, -77.0063, ['train_station'], 1);
SELECT must('Yellowstone has no train station within 5 miles of Old Faithful', count(*) = 0) FROM nearest_places(44.4605, -110.8281, ['train_station'], 5);
