-- The tables ChatGPT may ask, and nothing else: what places in the US are like, with no home in them. Made by 5_derive.sql;
-- the view dictionary says what every column means. Run from the repo folder. Needs no extension and no network, and may be
-- locked to db/static/data/ask afterwards.
SET GLOBAL parquet_metadata_cache = true;  -- the files' headers are read once, not for every question
CREATE OR REPLACE VIEW areas AS FROM 'db/static/data/ask/areas.parquet';
CREATE OR REPLACE VIEW neighborhoods AS FROM 'db/static/data/ask/neighborhoods.parquet';
CREATE OR REPLACE VIEW nearby AS FROM 'db/static/data/ask/nearby.parquet';
-- The homes' process reads this file too (read.sql). x and y are the tile a place is in, 0.15 degrees wide and 0.075 high, and near things lie together
-- in the file: a question about a spot that names the tiles around it (db/routes/map.sql) reads a few thousand rows and not three million.
CREATE OR REPLACE VIEW places_by_tile AS SELECT * EXCLUDE (source) REPLACE (latitude::DOUBLE AS latitude, longitude::DOUBLE AS longitude)
  FROM 'db/static/data/ask/places.parquet';
CREATE OR REPLACE VIEW places AS SELECT * EXCLUDE (x, y) FROM places_by_tile;
CREATE OR REPLACE VIEW ranks AS FROM 'db/static/data/ask/ranks.parquet';
CREATE OR REPLACE VIEW ranges AS FROM 'db/static/data/ask/ranges.parquet';
CREATE OR REPLACE VIEW alike AS FROM 'db/static/data/ask/alike.parquet';
CREATE OR REPLACE VIEW drive_times AS FROM 'db/static/data/ask/drive_times.parquet';
CREATE OR REPLACE VIEW tags AS FROM 'db/static/data/ask/tags.parquet';
CREATE OR REPLACE VIEW dictionary AS FROM 'db/static/data/ask/dictionary.parquet';
-- Miles in a straight line between two spots.
CREATE OR REPLACE MACRO static_miles(lat1, lon1, lat2, lon2) AS
  7917.5 * asin(sqrt(sin(radians(lat2 - lat1) / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(radians(lon2 - lon1) / 2) ** 2));
