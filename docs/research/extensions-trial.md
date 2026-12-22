# webbed, sitemap and netquack on the listing adapters: what was measured

Commit f8600e2 on claude/project-thread-928jrn. Method: the f27bd0d adapters and the webbed ones were run on the same saved
pages on the Mac, DuckDB 2.0.1, 268 to 310 pages a site, about 1,500 in all, and every column of page_homes and page_facts
was compared. No listing page was fetched for it. page_facts was the same on every page.

## webbed v2.18.0: used on four sites

db/setup.sql loads it. Functions used: html_extract_text, parse_html, xml_extract_elements. Helpers in db/sources/facts.sql:
first_text, next_stream, late_parts, with_parts.

| Site | Homes before / after | What changed | ms a page before / after |
|---|---|---|---|
| Apartment List | 14,748 / 14,748 | address missing 261 -> 0; ZIP code missing 943 -> 0; homes without features 5,021 -> 520 | 72 / 124 |
| FSBO.com | 1,143 / 1,156 | none lost; 10 new homes; 10 more with address, city and price | 23 / 28 |
| Coldwell Banker | 7,673 / 7,673 | nothing | 28 / 26 |
| Xome | 10,417 / 10,417 | nothing; webbed finds the script, the listings inside are still found by expression (not all JSON) | 33 / 37 |

Apartment List: the gain comes from cards the page sends in pieces, which the old adapter lost. 345 cards on 9 saved pages,
opened offline in Chrome, agreed with the new version. 450 addresses changed: 256 are another spelling (475 9th Ave, now
475 9th Avenue), 194 were the listing's title or another home's address before. One loss: the card leaves out unit numbers,
so for up to 32 of 10,843 homes a unit that came from the title is now only in building_name.

## webbed: not used for Rentable

8,420 homes and every column the same, but 31 ms a page became 73. webbed returns nothing when asked for this site's cards,
because its AMP markup is not valid XML, so the page has to be cut by text first anyway. Page parsing is the bottleneck on
the hosted server, so Rentable keeps its text cuts.

html_query is a separate community extension (87af2dc), not part of webbed, and was not needed.

## sitemap (ab4c5718d2): not used

Tried on Little Rock, Albuquerque and Boston and their 66 ZIP codes; robots.txt and sitemap files only, nothing refused.

| Site | City pages listed | ZIP pages listed | Saved pages NOT in the sitemap that show homes |
|---|---|---|---|
| Apartment List | 3 of 3 | has none | 78 of 198 |
| Rentable | 3 of 3 | 47 of 66 | 44 of 47 |
| Xome | 3 of 3 | 62 of 66 | 25 of 56 |
| FSBO.com | 3 of 3 | has none | 73 of 210 |
| Coldwell Banker | 0 of 3 | 0 of 66 | (its sitemap holds single homes only) |

It cannot replace the built addresses, because pages that are not listed often do have homes. It could be a hint: all 153
Apartment List and Rentable addresses that gave no page were missing from the sitemap. The extension itself asks three
guessed addresses first and names itself DuckDB-Sitemap/1.0 instead of our curl identity, which the scraping rules of this
project do not allow as it stands.

## netquack (c896786a03): not used

It takes web addresses apart correctly (host, path, query values). Our code mostly builds addresses, for which it has
nothing; the few places that take one apart are single short expressions. normalize_url reorders the query, so it must not
touch addresses we send. It does nothing for street addresses: "475 9th Ave", "352 Norfolk St #2" and
"123 N Main St Apt 4, Little Rock, AR 72204" all give "not a valid URL", while street_key already matches "475 9th Ave" with
"475 Ninth Avenue".

## Limit

This cloud cannot download webbed (its network settings refuse community-extensions.duckdb.org). plugin/test/database.ts
loads stand-ins that find nothing and exports `webbed`; one test that reads a Coldwell Banker page is skipped here, 186 pass.
The new adapters are proven by the comparison above, not by unit tests in the cloud. GitHub's machines can install webbed.
