-- Makes the two small lists that ship with the plugin, so that planning a search needs no network. Run once from the
-- repo folder, and again for a new Overture release (they keep a release online for about two months):
--   duckdb -c ".read db/build_indexes.sql"
INSTALL httpfs; LOAD httpfs;
CREATE OR REPLACE TEMPORARY SECRET overture (TYPE s3, PROVIDER config, REGION 'us-west-2');  -- open data, no key
.read db/addresses.sql

-- 1. db/overture_index.parquet: the box each part of each Overture places file covers, from the files' own footers.
COPY (
  SELECT replace(file_name, 's3://overturemaps-us-west-2/', 'https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/') AS file_name,
         min(stats_min::DOUBLE) FILTER (path_in_schema = 'bbox, xmin') AS w, min(stats_min::DOUBLE) FILTER (path_in_schema = 'bbox, ymin') AS s,
         max(stats_max::DOUBLE) FILTER (path_in_schema = 'bbox, xmax') AS e, max(stats_max::DOUBLE) FILTER (path_in_schema = 'bbox, ymax') AS n
  FROM parquet_metadata('s3://overturemaps-us-west-2/release/2026-12-16.0/theme=places/type=place/*.parquet')
  WHERE path_in_schema IN ('bbox, xmin', 'bbox, xmax', 'bbox, ymin', 'bbox, ymax')
  GROUP BY file_name, row_group_id ORDER BY file_name, w
) TO 'db/overture_index.parquet' (FORMAT parquet, COMPRESSION zstd);

-- 2. db/city_zips.parquet: which ZIP codes a city has, from the Census Bureau's lists of how ZIP code areas and places overlap.
-- rank 1: cities and other places; rank 2: towns, townships and New York's boroughs, asked only when no place has the name.
CREATE OR REPLACE TEMP MACRO state_code(fips) AS MAP {'01':'AL','02':'AK','04':'AZ','05':'AR','06':'CA','08':'CO','09':'CT','10':'DE','11':'DC','12':'FL','13':'GA','15':'HI',
  '16':'ID','17':'IL','18':'IN','19':'IA','20':'KS','21':'KY','22':'LA','23':'ME','24':'MD','25':'MA','26':'MI','27':'MN','28':'MS','29':'MO','30':'MT','31':'NE',
  '32':'NV','33':'NH','34':'NJ','35':'NM','36':'NY','37':'NC','38':'ND','39':'OH','40':'OK','41':'OR','42':'PA','44':'RI','45':'SC','46':'SD','47':'TN','48':'TX',
  '49':'UT','50':'VT','51':'VA','53':'WA','54':'WV','55':'WI','56':'WY'}[fips];
-- The everyday names of a Census place: 'Boise City city' is 'boise city' and 'boise', 'Nashville-Davidson
-- metropolitan government (balance)' is 'nashville-davidson' and 'nashville'.
CREATE OR REPLACE TEMP MACRO census_names(name) AS list_distinct(list_transform([
    regexp_replace(regexp_replace(name, ' \(balance\)$', ''), ' (city and borough|(metropolitan|metro|consolidated|unified) government|urban county|[a-z]+|CDP|County)$', ''),
    regexp_replace(name, ' City city$', ''),
    CASE WHEN regexp_matches(name, ' government| urban county') THEN regexp_extract(name, '^[^-/]+') ELSE name END,
    regexp_replace(name, '^Urban (.*) CDP$', '\1'),
    regexp_replace(name, '^.*\((.*)\) city$', '\1')], lambda n: city_key(n)));
COPY (
  WITH shared AS (
    SELECT 1 AS rank, GEOID_ZCTA5_20 AS zip_code, GEOID_PLACE_20 AS place, NAMELSAD_PLACE_20 AS name, AREALAND_PART::DOUBLE AS part, AREALAND_ZCTA5_20::DOUBLE AS land, AREALAND_PLACE_20::DOUBLE AS city_land
    FROM read_csv('https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_place20_natl.txt', delim = '|', header = true, all_varchar = true)
    UNION ALL
    SELECT 2, GEOID_ZCTA5_20, GEOID_COUSUB_20, NAMELSAD_COUSUB_20, AREALAND_PART::DOUBLE, AREALAND_ZCTA5_20::DOUBLE, AREALAND_COUSUB_20::DOUBLE
    FROM read_csv('https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_cousub20_natl.txt', delim = '|', header = true, all_varchar = true)
    WHERE regexp_matches(NAMELSAD_COUSUB_20, ' (town|township|borough|village|city)$')
  ), named AS (
    SELECT state_code(left(place, 2)) AS state, unnest(census_names(name)) AS city, zip_code, rank, part / nullif(land, 0) AS share, land
    FROM shared WHERE zip_code IS NOT NULL AND place IS NOT NULL AND (part > 0.01 * land OR part > 0.01 * city_land)  -- not a ZIP code that only touches the city's edge
  )
  -- in the order worth reading them: mostly inside the city first, then built-up (small) before rural
  SELECT state, city, rank::UTINYINT AS rank, zip_code, (row_number() OVER (PARTITION BY state, city, rank ORDER BY share >= 0.5 DESC, land >= 2600000 DESC, land, zip_code))::USMALLINT AS turn
  FROM (SELECT state, city, rank, zip_code, max(share) AS share, max(land) AS land FROM named WHERE state IS NOT NULL GROUP BY ALL)
  ORDER BY state, city, rank, turn
) TO 'db/city_zips.parquet' (FORMAT parquet, COMPRESSION zstd);
