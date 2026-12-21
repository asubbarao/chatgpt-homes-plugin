# Adding a listing site

One site is one file here, one row in `fetch_sources` and one address in `pages.sql`.

1. Check that the site's `robots.txt` allows the city page and that a plain request gets real listings back. A site that refuses is not used.
2. Add the site to `fetch_sources` in `../0_control.sql`: how many requests at once, and at most how many pages of a city.
3. Add its city page address to `pages.sql`, once for `rent` and once for `sale` if it has both.
4. Write `<site>.sql` with two macros. `<site>_homes(p_file)` reads one saved page and returns the columns of `listings` in `../2_landed.sql`. `<site>_pages(p_file)` says how many pages the city has. Leave a fact the site does not give as `NULL`. Do not read agent or owner names, phones or emails.
5. Add the file to `../load.sql`, the site's photo address to `PHOTO_DOMAINS` in `plugin/src/server.ts`, and its name to `SITES` in `plugin/web/widget.ts`.
6. Search a city it covers. The page lands untouched in `data/raw/source=<site>/day=<date>/`. Compare three homes in `listings` with it.

A site that gives no location or ZIP code still works: the US Census geocoder finds them from the address.
