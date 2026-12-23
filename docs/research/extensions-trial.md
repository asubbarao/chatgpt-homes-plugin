# sitemap, netquack, us_address_standardizer, FineType and webbed on the listing data: second trial

Corrected 2026-12-23. The first version of this note said sitemap and netquack "do not fit". That trial was done badly, and
this one replaces it. Everything ran on the Mac on DuckDB 2.0.1. Only robots.txt and sitemap files were fetched (about 3,300
requests, plain curl, all answered 200, no refusal).

## What the first trial got wrong

- It never called sitemap_urls on a real site. It used curl and grep on a few files: about 10 of Rentable's 422, 1 of
  Apartment List's 34, 8 of Xome's 735, 3 of Coldwell Banker's 2,147.
- It tested three big cities and called that coverage.
- It counted page 2 and later as pages of their own, and compared addresses with and without a trailing slash: 52 of
  Apartment List's 78 "missing" pages were that mistake.
- It said the extension "names itself and makes three guessed requests". The name is the setting sitemap_user_agent, and
  the guesses only happen when the address given lacks the word sitemap.
- It never called netquack's parse_uri, the function that fits, and judged netquack on street addresses, which is not its job.
- It never tried us_address_standardizer or FineType at all.

## sitemap (ab4c571)

Functions: sitemap_urls(address or list, follow_robots, max_depth 3, max_retries 5, backoff_ms, max_backoff_ms,
ignore_errors); bruteforce_find_sitemap (guesses 587 or more addresses: not to be used); settings sitemap_user_agent,
sitemap_max_size.

On the live site it returns nothing, and that is not our query:

    SET sitemap_user_agent = 'curl/8.7.1';
    SELECT * FROM sitemap_urls('https://www.rentable.co', max_retries := 0);
    -- IO Error: Failed to find sitemap for https://www.rentable.co

src/http_client.cpp lines 88 and 89 read the answer's Content-Type and Retry-After headers without checking they are there;
DuckDB 2.0.1 raises "Header value not found" and the extension throws a good answer away. The same saved files served
locally:

| Headers sent | Result |
|---|---|
| neither, Content-Type only, or Retry-After only | Failed to find sitemap |
| both | 810,052 different pages, the same as curl |

    SELECT count(*), count(DISTINCT url) FROM sitemap_urls('http://127.0.0.1:38751', max_retries := 0);
    -- 988045 | 810052

(For the live call this cause is inferred from the same error; the live headers were not fetched again.)

The suspects: recursion limit, yes but no site goes deeper than 2; cap on rows, no (Xome 7,290,697 rows, as grep counts);
.gz, read fine (all 728 Xome files); only the first Sitemap line, no; errors dropped without a word, YES (a nested file
answering 404 gives fewer rows and no error). Two real limits: it does not obey robots.txt Allow and Disallow, and it
carries on after a 403, which our scraping rules do not allow.

The same files read with webbed, which is what db/sitemap.sql does:

    SELECT count(loc), count(DISTINCT loc) FROM read_xml('maps/rentable/*sitemaps_*.xml.gz', record_element := 'url',
      columns := {'loc': 'VARCHAR', 'lastmod': 'VARCHAR'}, maximum_file_size := 200000000);
    -- 955378 | 810052, in 0.5 s   (sitemap_urls on the same local files: the same counts in 4.6 s)

| Site | Files read | Different pages | City | ZIP | Single listings |
|---|---|---|---|---|---|
| Rentable | 422 | 810,052 | 5,041 | 6,644 | 666,865 |
| Apartment List | 34 | 247,753 | 6,395 (counties included) | 0 | 214,896 |
| Xome | 735 of about 4,640 | 7,290,673 | 67,402 | 122,072 | 7,012,911 |
| FSBO.com | 1 | 21,371 | 103 | 0 | 20,688 |
| Coldwell Banker | 2,147 | 2,012,454 | 0 | 0 | 2,012,454 |

Coverage over 151 cities in 50 states and DC and 1,667 ZIP codes (first trial: 3 cities):

| Site | City pages we build that are listed | ZIP pages listed |
|---|---|---|
| Apartment List | 75 of 151 | has none |
| Rentable | 75 of 151 | 941 of 1,667 |
| Xome | 133 of 151 | 1,326 of 1,667 |
| FSBO.com | 32 of 151 | has none |
| Coldwell Banker | 0 of 151 | 0 of 1,667 |

Saved pages that show homes but are not in the sitemap, every one sorted by cause:

| Site | First trial | Now | Why |
|---|---|---|---|
| Rentable | 44 of 47 | 44 of 47 | Truly absent: 26 are pages the site marks noindex, 5 name another city as their real address, 13 are towns with no page of their own |
| Apartment List | 78 of 198 | 26 | 52 were our mistake (page 2 counted, trailing slash); the 26 are small towns with 1 to 7 homes |
| Xome | 25 of 56 | 19 | All 19 ZIP codes are listed under another town; in 7 our town name was empty |
| FSBO.com | 73 of 210 | 73 | Truly absent: it lists only 103 cities |
| Coldwell Banker | all | all | Its files list only single homes |

What we found wrong in the plugin through the sitemaps:
- We often ask for a ZIP code under the wrong town: 194 of Rentable's 726 unlisted ZIP pages and 313 of Xome's 341 are
  listed under another town (11234 is brooklyn-ny, not new-york-ny).
- On Rentable no listed page we asked for failed, and all 120 first pages that answered 404 were unlisted. So the sitemap
  says which pages to ask first, and which town a ZIP code belongs to.
- Single homes with a date: of the homes on our saved pages, listed are FSBO.com 794 of 807, Coldwell Banker 7,087 of
  7,408, Apartment List 7,485 of 7,890, Rentable 3,707 of 7,148, Xome 7,251 of 10,007 (0 if letter case is not ignored).

Verdict: use the sites' sitemaps (which pages exist, the right town for a ZIP code, a count to check coverage against).
Read them with curl and webbed (db/sitemap.sql) until the extension's header bug is fixed; unlisted means "probably little
there", not "does not exist", so it orders the asking and does not forbid it.

## netquack (1.16.2)

Checked on 71,625 web addresses (6,865 saved pages, 33,260 homes, 31,500 photos).
- parse_uri (scheme, host, port, path, query, fragment in one call) against our string rules: 0 differences, ports,
  fragments like #serp-item-property-id-7, encoded characters and trailing slashes included. This is the one to use.
- extract_path makes the path lower case: it changed 17,415 home addresses and would break Coldwell Banker's ids.
- normalize_url sorts the query and drops fragment and trailing slash: fine for comparing pages, wrong for homes (it merged
  106 Rentable homes that differ only after the #).

    CASE WHEN split_part(parse_uri(url).path, '/', 3) = 'zip-codes' THEN split_part(parse_uri(url).path, '/', 4) END AS asked_zip

Rewrites: rentable.sql (ZIP code and bedrooms asked for) same on 1,896 page addresses and 46,613 rows; apartmentlist.sql
and fsbo.sql same, no gain; web.sql, pages.sql and 5_coverage.sql take no address apart; it has nothing that builds a query.
Verdict: correct and usable wherever a web address is taken apart; today that is one place.

## us_address_standardizer (0.2.1; "addrust" is its second parser, addrust_parse)

    SELECT load_us_address_data();
    SELECT standardize_address('us_lex', 'us_gaz', 'us_rules', address, 'Omaha, NE 68117');
    SELECT addrust_parse(address, 'addrust.toml');   -- ordinal_to_word off

32,008 different listing addresses against our key (db/addresses.sql street_key):

| | Same | Differ |
|---|---|---|
| standardize_address | 29,334 | 2,674 (name 1,916, house 515, direction 126, unit 96, kind 21) |
| addrust_parse | 29,870 | 2,138 (name 1,249, house 884, unit 3, kind 2) |

Reading 20 of each kind of difference: ours is right in most (it makes "Northwest" a unit in "1904 16th Street Northwest",
drops the 0 of "142-05 Roosevelt Ave", drops "Old" of "506 Old Wheat Street"), theirs in some ("704 706 Gladstone Ave",
"5329 1/4 3rd Avenue", a city and ZIP code written inside the address).

The project's golden pairs of same and different homes (98 pairs): ours 95 of 98, a key from standardize_address 81 of 98.
Verdict: not as the key, yes as a checker. Its differences showed gaps in our rules, now fixed in db/addresses.sql: Av, Pky,
Lp, Alley; Run, Pike, Pass, Row, Path as kinds of street; a direction at the end with no kind ("3234 Gladstone S").
238 keys change, 2 more real pairs join, none splits.

## FineType (0.6.70)

    FROM finetype_profile('l');
    -- address full_address 1.0 | city city 1.0 | state state_code 0.5 | zip_code postal_code 0.90 | price integer_number 0.60 | source_url url 1.0

It trusts the column's name: prices or web addresses put in a column called address still come back as full_address. Value
by value it recognises 47 to 49% of real addresses and 0% of cities, prices and web addresses. Verdict: a second opinion in
adapter tests ("under 30% of this column look like addresses"), not while the plugin runs.

## webbed (v2.18.0): unchanged from the first trial

Used for Apartment List (14,748 homes both ways; address missing 261 -> 0, ZIP code missing 943 -> 0), FSBO.com (1,143 ->
1,156 homes), Coldwell Banker and Xome (same homes). Not for Rentable's cards: same 8,420 homes at 73 ms a page against 31,
and its AMP markup is not valid XML.
