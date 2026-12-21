-- Set up every layer. The plugin server runs this at start (plugin/src/fetch.ts). Run from the repo folder.
.read db/setup.sql
.read db/web.sql
.read db/addresses.sql
.read db/0_control.sql
.read db/1_raw.sql
.read db/2_landed.sql
.read db/sources/pages.sql
.read db/sources/zumper.sql
.read db/sources/apartmentlist.sql
.read db/sources/rentable.sql
.read db/sources/xome.sql
.read db/sources/coldwellbanker.sql
.read db/sources/fsbo.sql
.read db/sources/records.sql
.read db/4_map.sql
.read db/3_homes.sql
