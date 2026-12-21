-- Set up every layer. The plugin server runs this at start (plugin/src/loader.ts). Run from the repo folder.
.read db/setup.sql
.read db/web.sql
.read db/0_control.sql
.read db/1_raw.sql
.read db/1_landed.sql
.read db/sources/pages.sql
.read db/sources/zumper.sql
.read db/sources/apartmentlist.sql
.read db/2_listings.sql
.read db/3_places.sql
.read db/sources/records.sql
.read db/4_map.sql
.read db/5_nearby.sql
.read db/6_homes.sql
