-- Everything the plugin server needs to read listing sites. It then calls save_page for each row of
-- due_pages and refresh_source for each site (plugin/src/loader.ts).
.read db/setup.sql
.read db/web.sql
.read db/raw_pages.sql
.read db/city_pages.sql
.read db/sources/zumper.sql
.read db/sources/apartmentlist.sql
.read db/homes.sql
