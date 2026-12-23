# Adding a listing site

One site is one file here, plus one line in each union in `pages.sql`. Nothing else in the fetching or searching code names a site.

1. Check that the site's `robots.txt` allows the city page and that a plain request gets real listings back. A site that refuses is not used.
2. Write `<site>.sql` with these macros. `NULL` always means the site does not say.

   | Macro | Gives |
   |---|---|
   | `<site>_url(town, state, kind, page, filters)` | The address of one page. `town` and `state` come as sites write them, `st-louis` and `mo`. `kind` is `rent` or `sale`; `NULL` if the site has no homes of that kind |
   | `<site>_asks(filters)` | The filters the site is really asked for, as a list: usually one. A filter it cannot do is `NULL`. More than one if it needs several addresses. Given its own answer, it must answer the same |
   | `<site>_homes(file)` | The homes on one saved page, with the columns of `listings` in `../2_landed.sql`, in two steps. `landed`: all the site says of a home, through `without_contacts` (`facts.sql`), as `facts`. `parsed`: the columns, each read from `facts` |
   | `<site>_pages(file)` | How many pages the site has for what was asked |
   | `<site>_total(file)` | How many homes the site says match |

   Say in the file what each filter does and where on the site it was seen. Use one only after a plain request showed that the page then holds just matching homes. A filter that would hide homes that fit needs a `<site>_leaves_out(filters)`, as in `rentable.sql`, so that the person is told.
3. Add its line to `site_pages`, `page_homes` and `page_facts` in `pages.sql`, and to `own_reader` in `db/routes/fetch.sql`.
4. Add the site to `source_list` in `../0_control.sql` (requests at once, and the most pages of one list) and its file to `../load.sql`.
5. In the plugin, add its photo address to `PHOTO_DOMAINS` in `src/server.ts` and its name to `SITES` in `web/widget.ts`: ChatGPT shows pictures only from addresses it is told of.
6. Search a city it covers. The page lands untouched in `data/raw/source=<site>/day=<date>/`. Compare three homes in `listings` with it, and the total in `site_totals`.

A site that starts to say something new needs no change here: it is in `listings.facts` from the next page read, for example `SELECT facts.daysOnMarket FROM listings`. To search on it, add one line to that site's `parsed` step or its columns. `facts` is never sent to ChatGPT or the widget.

`filters.sql` says what a question's filters are. A site that gives no location or ZIP code still works: the US Census geocoder finds them from the address.

## What each site can be asked for

| Site | ZIP code | Price | Bedrooms | Type |
|---|---|---|---|---|
| Apartment List | no | yes | 1, 2 or 3 and more | no |
| Rentable | yes, but then nothing else | no | exactly 1 to 4, one list each; five or more are left out | not together with bedrooms |
| Xome | yes | yes | that many or more | yes; condos and townhouses are one |
| Coldwell Banker | yes | yes | that many or more | yes |
| FSBO.com | no | no | no | has pages per type, not used: the whole city is one page |
