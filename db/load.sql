-- Set up every layer. db/serve_homes.sql runs this at start. Run from the repo folder.
.read db/setup.sql
.read db/web.sql
.read db/addresses.sql
.read db/0_control.sql
.read db/1_raw.sql
.read db/2_landed.sql
.read db/static/read.sql
.read db/sources/filters.sql
.read db/sources/facts.sql
.read db/sources/apartmentlist.sql
.read db/sources/rentable.sql
.read db/sources/xome.sql
.read db/sources/coldwellbanker.sql
.read db/sources/fsbo.sql
.read db/sources/pages.sql
.read db/sources/records.sql
.read db/sitemap.sql
.read db/asks.sql
.read db/4_map.sql
.read db/3_homes.sql
.read db/5_coverage.sql
.read db/6_areas.sql
.read db/7_criteria.sql
-- From here on a question reads the files of one state or two, several times: their headers are kept, about 2 to 7 MB for a state. Read again
-- every time, a search took a fifth longer.
SET GLOBAL parquet_metadata_cache = true;
