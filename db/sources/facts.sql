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
