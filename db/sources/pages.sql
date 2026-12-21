-- The address of one page of one city's listings, for every site that has that kind; p_kind is 'rent' or 'sale'.
-- Only sites that answered a plain request and whose robots.txt allows these paths (checked 2026-12-21).
CREATE OR REPLACE MACRO site_pages(p_city, p_state, p_kind, p_page) AS TABLE
WITH place AS (
  SELECT trim(regexp_replace(city_key(p_city), '[^a-z0-9]+', '-', 'g'), '-') AS city, regexp_replace(lower(p_state), '[^a-z]', '', 'g') AS state,
         CASE WHEN p_page > 1 THEN concat('?page=', p_page) ELSE '' END AS later
), sites AS (
  SELECT unnest([
    {'source': 'zumper', 'name': 'Zumper', 'kind': 'rent', 'url': concat('https://www.zumper.com/apartments-for-rent/', city, '-', state, later)},
    {'source': 'apartmentlist', 'name': 'Apartment List', 'kind': 'rent', 'url': concat('https://www.apartmentlist.com/', state, '/', city, CASE WHEN p_page > 1 THEN concat('/page-', p_page) ELSE '' END)},
    {'source': 'rentable', 'name': 'Rentable', 'kind': 'rent', 'url': concat('https://www.rentable.co/', city, '-', state, later)},
    {'source': 'xome', 'name': 'Xome', 'kind': 'sale', 'url': concat('https://www.xome.com/realestate/', state, '/', city, later)},
    {'source': 'coldwellbanker', 'name': 'Coldwell Banker', 'kind': 'sale', 'url': concat('https://www.coldwellbanker.com/city/', state, '/', city, later)},
    {'source': 'fsbo', 'name': 'FSBO.com', 'kind': 'sale', 'url': concat('https://fsbo.com/search/list/', city, '-', state, later)}], recursive := true)
  FROM place)
FROM sites WHERE kind = p_kind;
