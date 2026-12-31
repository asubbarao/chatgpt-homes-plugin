-- Which areas a spot is in: its neighborhood, ZIP code, city, school district and county, each with everything known about it.
-- Apart from read.sql because it needs the spatial extension (a core one, 'INSTALL spatial' once). Run after read.sql and whole.sql.
LOAD spatial;
CREATE OR REPLACE MACRO area_at(p_lat, p_lon) AS TABLE
SELECT a.* FROM static_areas a JOIN (
  SELECT geo_id FROM static_us WHERE box.west <= p_lon + 0.001 AND box.east >= p_lon - 0.001 AND box.south <= p_lat + 0.001 AND box.north >= p_lat - 0.001
    AND kind IN ('neighborhood', 'zip', 'city', 'school_district', 'county') AND ST_Contains(shape, ST_Point(p_lon, p_lat))) USING (geo_id);
