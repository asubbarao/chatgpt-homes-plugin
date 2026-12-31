-- What a site says about a listing is landed whole, as `facts`, and the columns of `listings` are read from it afterwards. So
-- a field a site adds tomorrow is kept from the first day, and using it is one more line in that site's second step.
-- `facts` is JSON while a page is being read and VARIANT in the table: facts.numberBedrooms, facts.unit.price.

-- Never landed: agents, owners and how to reach them. Any field with such a name is dropped at any depth (inside a list, the
-- whole list goes), and a phone number or email address is taken out of any text. A person's name inside free text cannot be
-- told from other words, so a site's long remarks go too.
CREATE OR REPLACE MACRO without_contacts(p_facts) AS (
  regexp_replace(regexp_replace((
    SELECT list_reduce(list_concat([p_facts], coalesce(list(cut), [])), lambda whole, less: json_merge_patch(whole, less)) FROM (
      -- '$.listing.phone' as {"listing":{"phone":null}}, which merged in takes that field out
      SELECT DISTINCT list_reduce(list_concat(['null'], list_reverse(regexp_extract_all(regexp_replace(fullkey[3:], '\[\d.*$', ''), '"[^"]*"|[^.]+'))),
        lambda inside, name: concat('{', CASE WHEN starts_with(name, '"') THEN name ELSE concat('"', name, '"') END, ':', inside, '}'))::JSON AS cut
      FROM json_tree(p_facts) WHERE regexp_matches(key, '(?i)agent|realtor|broker|owner|landlord|phone|fax|e_?mail|contact|courtesy|remarks|office_?name'))
    )::VARCHAR,
    '(^|[\s">(:,]|\\[nrt])(?:(?:\+?1[-. ]?)?(?:\(\d{3}\)[-. ]?|\d{3}[-. ])\d{3}[-. ]\d{4}|\+1\d{10})\b', '\1', 'g'),
    '((?:\\[nrt])?)[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z0-9.-]+', '\1', 'g')::JSON);  -- in JSON text a line break is \n: it stays, what follows it goes

-- Text from a page as people read it. Some sites escape a name more than once ('307 &amp;amp;amp; 311 East 31st'), so it is undone until nothing is left to
-- undo.
CREATE OR REPLACE MACRO plain_text(s) AS html_unescape(html_unescape(html_unescape(s)));

-- The text an XPath finds in a page or a piece of one, the first or '' if there is none. Entities are already undone.
CREATE OR REPLACE MACRO first_text(html, xpath) AS coalesce(html_extract_text(html, xpath)[1], '');
-- The data a Next.js page sends along, put together from its scripts: self.__next_f.push([1,"..."]). It is lines of React's own
-- format, not HTML and not all JSON, so what is inside is still found by its field names.
CREATE OR REPLACE MACRO next_stream(body) AS array_to_string(list_transform(
  html_extract_text(body, '//script[starts-with(., "self.__next_f.push([1,")]'), lambda script: script[len('self.__next_f.push(') + 1:-2]::JSON->>'$[1]'), '');
-- Next.js sends a page in parts. What was not ready in time follows later as <div hidden id="S:4c">, and <template id="P:4c"> or
-- "B:4c" marks where it goes; a script in the page puts it there. These two do the same for a piece of the page, as
-- xml_extract_elements(parse_html(body), ...) gives it. A part may have such marks itself, so it is done three times over.
CREATE OR REPLACE MACRO late_parts(page) AS list_transform(xml_extract_elements(page, '//div[@hidden][starts-with(@id, "S:")]')::VARCHAR[],
  -- '4c"/>' and what is inside
  lambda part: concat(split_part(split_part(part, 'id="S:', 2), '"', 1), '"/>', CASE WHEN ends_with(part, '</div>') THEN part[strpos(part, '>') + 1:-7] ELSE ''
  END));
CREATE OR REPLACE MACRO with_parts(piece, parts) AS list_reduce([piece, '', '', ''], lambda whole, _: CASE WHEN contains(whole, '<template id="') THEN
  list_reduce(list_concat([whole], list_filter(parts, lambda p: contains(whole, concat(':', split_part(p, '>', 1), '>')))), lambda filled, p:
    replace(replace(filled, concat('<template id="P:', split_part(p, '>', 1), '>'), p[strpos(p, '>') + 1:]),
    concat('<template id="B:', split_part(p, '>', 1), '>'), p[strpos(p, '>') + 1:])) ELSE whole END);

-- For the pages of homes for sale.
-- A street that begins with a house number (not 0, which sites write for none), and the five digits a ZIP code begins with.
CREATE OR REPLACE MACRO numbered_street(street) AS CASE WHEN ltrim(street, '0')[1] BETWEEN '1' AND '9' THEN plain_text(street) END;
CREATE OR REPLACE MACRO zip5(zip) AS CASE WHEN length(left(zip, 5)) = 5 AND left(zip, 1) BETWEEN '0' AND '9' AND zip[5] BETWEEN '0' AND '9'
  AND TRY_CAST(left(zip, 5) AS UINTEGER) IS NOT NULL THEN left(zip, 5) END;
-- A site's list in words, without what the home does not have: 'Driveway, Garage, No Parking.' is 'Driveway, Garage', and
-- 'Electric, No Fireplace.' is nothing when that is what is asked about. NULL if nothing is left.
CREATE OR REPLACE MACRO what_it_has(said) AS nullif(array_to_string(list_filter(regexp_split_to_array(plain_text(said), '\s*(,|\.(\s|$))\s*'),
  lambda part: part <> '' AND NOT regexp_matches(part, '^(no|none|not|n/?a|false|unknown|0)\b', 'i')), ', '), '');
-- The same of many things at once, [{what, said}] as a map from what to said. A macro is written out wherever it is named, and this one is long: nine times
-- in one statement, it was most of what reading a home's page cost.
CREATE OR REPLACE MACRO what_each_has(pairs) AS map_from_entries(list_transform(pairs, lambda t: {'k': t.what, 'v': what_it_has(t.said)}));
-- [{what, said}] as plain lines, 'Heating: Central'; what is not said is left out.
CREATE OR REPLACE MACRO fact_lines(pairs) AS list_transform(list_filter(pairs, lambda t: coalesce(t.said, '') <> ''), lambda t: concat(t.what, ': ', t.said));
-- 'Garage: 2 spaces', and an amount as the page's own dollars
CREATE OR REPLACE MACRO spaces(n) AS CASE WHEN TRY_CAST(n AS DOUBLE) > 0 THEN concat(n::DOUBLE::INTEGER, CASE WHEN n::DOUBLE::INTEGER = 1 THEN ' space'
  ELSE ' spaces' END) END;
CREATE OR REPLACE MACRO dollars(n) AS CASE WHEN n > 0 THEN concat('$', format('{:,}', n::BIGINT)) END;
-- a basement, of what what_it_has gave, not the crawl space or slab some sites put under the same name
CREATE OR REPLACE MACRO basement_of(has) AS nullif(array_to_string(list_filter(string_split(has, ', '),
  lambda part: NOT regexp_matches(part, 'crawl|slab|pier|other', 'i')), ', '), '');
-- One line for each thing said: two sites' pages of one home both give 'Heating: ...' and a tax bill a dollar apart. The fullest stays.
CREATE OR REPLACE MACRO once_each(lines) AS list_sort(list_transform(list_distinct(list_transform(lines, lambda line: lower(split_part(line, ': ', 1)))),
  lambda said: list_reverse_sort(list_transform(list_filter(lines, lambda line: lower(split_part(line, ': ', 1)) = said),
    lambda line: {'n': len(line), 'line': line}))[1].line));

-- Whether a home was put on the market in the seven days before its list was read, as a line of the listing. Two sites tell it: they agree on 249 of the 251
-- homes both list, and differ only over the day after a week (2026-12-30): then once_each keeps the longer line, the new one.
CREATE OR REPLACE MACRO listed_lately(is_new) AS CASE is_new WHEN true THEN 'Listed: in the last seven days' WHEN false THEN 'Listed: over a week ago' END;
