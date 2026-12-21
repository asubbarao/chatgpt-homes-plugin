# Adding a listing site

One site is one file here. Nothing else in the plugin knows about it.

1. Check that the site's `robots.txt` allows the city page and that a plain request gets real listings back. A site that refuses is not used.
2. Add its city page address to `pages.sql`, once for `rent` and once for `sale` if it has both.
3. Search a city it covers. Its pages land untouched in `data/raw/source=<site>/day=<date>/`.
4. Write `<site>.sql`: a view called `<site>_homes` that reads `recent_pages` and returns the columns of `listings` in `2_listings.sql`. Leave a fact the site does not give as `NULL`. Do not read agent or owner names, phones or emails.
5. Add the file to `../load.sql`, and the site's photo address to `PHOTO_DOMAINS` in `plugin/src/server.ts`.
6. Compare three homes in `listings` with the saved page.
