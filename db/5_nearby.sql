-- The nearest school, station, park, grocery and hospital to every place, within about five miles.
CREATE OR REPLACE TABLE place_nearby AS
SELECT place_id, list({'kind': kind, 'name': name, 'miles': miles} ORDER BY kind) AS nearby
FROM (SELECT place_id, kind, arg_min(name, miles) AS name, round(min(miles), 2) AS miles
      FROM (SELECT p.place_id, t.kind, t.name, miles_between(p.latitude, p.longitude, t.latitude, t.longitude) AS miles
            FROM places p JOIN points t ON ST_DWithin(ST_Point(p.longitude, p.latitude), ST_Point(t.longitude, t.latitude), 0.09))
      WHERE miles <= 5 GROUP BY place_id, kind)
GROUP BY place_id;
