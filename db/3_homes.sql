-- Layer 3, homes: merged when somebody searches, from whatever has landed for that area. Nothing here is stored or
-- rebuilt. Table macros; plain SQL, goes online for nothing. Needs db/addresses.sql, db/2_landed.sql and db/4_map.sql.

CREATE OR REPLACE MACRO miles_between(lat1, lon1, lat2, lon2) AS
  3958.8 * 2 * asin(sqrt(pow(sin(radians(lat2 - lat1) / 2), 2) + cos(radians(lat1)) * cos(radians(lat2)) * pow(sin(radians(lon2 - lon1) / 2), 2)));

-- How an address is written when the Census geocoder is asked about it.
CREATE OR REPLACE MACRO geocode_key(address, city, state, zip_code) AS lower(concat_ws('|', regexp_replace(address, ',.*', ''), city, state, zip_code));

-- The areas of one search, as a list: each is a ZIP code if there is one, else a city. Everything below takes the whole
-- list and answers in one go, so that twelve ZIP codes are one question and not twelve.
CREATE OR REPLACE MACRO area(p_city, p_state, p_zip) AS {'city': p_city::VARCHAR, 'state': p_state::VARCHAR, 'zip_code': p_zip::VARCHAR};
CREATE OR REPLACE MACRO areas_asked(p_areas) AS TABLE
SELECT DISTINCT upper(a.state) AS state, a.zip_code, CASE WHEN a.zip_code IS NULL THEN city_key(a.city) END AS city_key FROM (SELECT unnest(p_areas) AS a);

-- The listings of some areas, the newest reading of each, placed on the map where its site did not say. A page is read
-- again after a day, so a listing older than two is no longer shown.
-- The floor plans of a building's own page that a listing of it is about: those with as many bedrooms as the listing says (all of
-- them if it says none), and of those the ones with a home free now, if any is.
-- The single home on a building's own page that a listing is: the one with the id the site's list gave it ('apartmentlist:<id>').
CREATE OR REPLACE MACRO unit_of(units, home_id) AS list_filter(units, lambda unit: unit.unit_id = split_part(home_id, ':', 2))[1];
CREATE OR REPLACE MACRO plans_sized(plans, low, high) AS
  list_filter(plans, lambda plan: coalesce(plan.bedrooms >= low, true) AND coalesce(plan.bedrooms <= coalesce(high, low), true));
CREATE OR REPLACE MACRO plans_free(sized) AS coalesce(nullif(list_filter(sized, lambda plan: plan.available > 0), []), sized);
-- A site's words for a street the seller keeps to themselves are not an address: two such homes in a ZIP code are not one home.
CREATE OR REPLACE MACRO said_address(address) AS CASE WHEN lower(trim(address)) NOT
  IN ('address withheld by seller', 'address not provided', 'address not available',
  'undisclosed address') THEN address END;
CREATE OR REPLACE MACRO listings_placed(p_areas) AS TABLE
WITH asked AS MATERIALIZED (FROM areas_asked(p_areas)),
with_own_page AS (  -- of the states asked for; own_unit and own_plans are what its own page says of it, each worked out once
  SELECT l.* EXCLUDE (facts, from_nearby), {'zip_code': d.zip_code, 'latitude': d.latitude, 'longitude': d.longitude, 'address': d.address,
      'year_built': d.year_built, 'features': d.features} AS own, d.home, unit_of(d.units, l.home_id) AS own_unit,
    plans_free(plans_sized(d.plans, l.bedrooms, l.bedrooms_max)) AS own_plans,
    CASE WHEN l.address IS NOT NULL THEN geocode_key(l.address, l.city, l.state, l.zip_code) END AS asked
  FROM listings l SEMI JOIN asked USING (state) LEFT JOIN details d USING (source_url) WHERE l.fetched_at > now() - INTERVAL 2 DAYS
), read_lately AS MATERIALIZED (  -- placed by its address: a listing's ZIP code may be known only from there
  -- and with what its own page adds, if that has been read (details): the site's own place for it before anyone else's
  SELECT l.* EXCLUDE (own, home, own_unit, own_plans, asked) REPLACE (coalesce(l.zip_code, own.zip_code, g.zip_code) AS zip_code,
    coalesce(l.latitude, own.latitude, g.latitude) AS latitude, coalesce(l.longitude, own.longitude, g.longitude) AS longitude,
    coalesce(said_address(l.address), own.address) AS address, coalesce(l.year_built, own.year_built) AS year_built,
    -- its own unit on that page, if the page names it; else the floor plans of its size
    coalesce(l.property_type, home.property_type) AS property_type, coalesce(l.bedrooms, home.bedrooms) AS bedrooms,
    coalesce(l.lot_sqft, home.lot_sqft) AS lot_sqft,
    coalesce(l.bathrooms, home.bathrooms, own_unit.bathrooms, list_min([plan.bathrooms FOR plan IN own_plans])) AS bathrooms,
    coalesce(l.bathrooms_max, l.bathrooms, own_unit.bathrooms, list_max([plan.bathrooms FOR plan IN own_plans])) AS bathrooms_max,
    coalesce(l.sqft, home.sqft, own_unit.sqft, list_min([plan.sqft FOR plan IN own_plans])) AS sqft,
    coalesce(l.sqft_max, l.sqft, own_unit.sqft, list_max([plan.sqft_max FOR plan IN own_plans])) AS sqft_max,
    CASE WHEN own.features IS NULL THEN l.features ELSE list_distinct(list_concat(coalesce(l.features, []), own.features)) END AS features),
         -- what only the own page of a home for sale tells
         CASE WHEN home IS NOT NULL THEN {'stories': home.stories, 'garage_spaces': home.garage_spaces, 'hoa_usd_month': home.hoa_usd_month,
           'tax_usd_year': home.tax_usd_year, 'days_on_market': home.days_on_market, 'listed_on': home.listed_on, 'sale_status': home.sale_status}
           END AS sale,
         g.latitude IS NULL AS lost, g.placed_by IS NOT DISTINCT FROM 'records' AS by_record
  FROM with_own_page l LEFT JOIN geocodes g USING (asked)
), cities AS (SELECT city, city_key(city) AS city_key FROM (SELECT DISTINCT city FROM read_lately)
), inside AS (
  FROM read_lately SEMI JOIN asked USING (state, zip_code)
  UNION ALL
  FROM read_lately SEMI JOIN (SELECT asked.state, cities.city FROM asked JOIN cities USING (city_key)) USING (state, city)
)
SELECT * EXCLUDE (page, lost, by_record) REPLACE (
         -- a $1 house is a site's way of not naming a price, and one for $2,100 is a rental filed as a sale
         CASE WHEN price_usd >= CASE WHEN price_kind = 'list' THEN 5000 ELSE 100 END THEN price_usd END AS price_usd,
           CASE WHEN price_max_usd >= CASE WHEN price_kind = 'list' THEN 5000 ELSE 100 END THEN price_max_usd END AS price_max_usd)
FROM inside
-- the Census Bureau's point before a home record's, which is sometimes half a mile off
QUALIFY row_number() OVER (PARTITION BY home_id ORDER BY fetched_at DESC, lost, by_record, page) = 1;
-- The same with the key of each address, for what compares addresses: DuckDB takes 20 ms to read street_key alone, so who can does without.
CREATE OR REPLACE MACRO listings_among(p_areas) AS TABLE
SELECT *, CASE WHEN address IS NOT NULL AND zip_code IS NOT NULL THEN concat(street_key(address), '|', zip_code) ELSE split_part(home_id, '#', 1)
  END AS address_key FROM listings_placed(p_areas);

-- Only the ZIP codes of those listings, of one status. It is asked twice each time a list is made, so it reads nothing else of a listing.
CREATE OR REPLACE MACRO zips_listed(p_areas, p_status) AS TABLE
WITH asked AS MATERIALIZED (FROM areas_asked(p_areas)),
read_lately AS MATERIALIZED (
  SELECT DISTINCT l.state, l.city, coalesce(l.zip_code, d.zip_code, g.zip_code) AS zip_code
  FROM listings l SEMI JOIN asked USING (state) LEFT JOIN details d USING (source_url) LEFT JOIN geocodes g ON g.asked = CASE WHEN l.zip_code IS NULL
    AND l.address IS NOT NULL THEN geocode_key(l.address, l.city, l.state, l.zip_code) END
  WHERE l.status = p_status AND l.fetched_at > now() - INTERVAL 2 DAYS
)
SELECT zip_code FROM read_lately SEMI JOIN asked USING (state, zip_code)
UNION
SELECT zip_code FROM (SELECT state, zip_code, city_key(city) AS city_key FROM read_lately) SEMI JOIN asked USING (state, city_key);

-- What rent is typical in a ZIP code (Census Bureau, all sizes of home together), to see a rent that cannot be for the whole home. A
-- small table made when the database is set up, like zip_middles (db/4_map.sql): every merge asks it, and the map itself is a large file.
DROP VIEW IF EXISTS typical_rents; DROP VIEW IF EXISTS typical_city_rents;  -- what they were called before, in a database made then
-- fair: what the government takes as a fair rent there for a studio and for one to four bedrooms (HUD), in that order. A rent
-- under half of it for its size is not the rent of a whole home on the open market.
-- owning: what owners there pay beside the mortgage (Census Bureau). tax_rate is the middle tax bill of a year over the middle
-- home's worth; the bill is counted up to 10,001 dollars, and a rate made from that would be too low, so there is none then.
-- insurance is dollars a year (counted up to 4,000) and power dollars a month (counted up to 250).
CREATE OR REPLACE TABLE zip_rents AS
SELECT zip_code, living.rent::DOUBLE AS rent, nullif(living.home_value, 0)::DOUBLE AS home_value, living.property_tax::DOUBLE AS property_tax,
       [market.fair_rent_studio, market.fair_rent_1_bedroom, market.fair_rent_2_bedrooms, market.fair_rent_3_bedrooms,
       market.fair_rent_4_bedrooms]::DOUBLE[] AS fair,
       {'tax_rate': CASE WHEN living.property_tax <= 10000 THEN living.property_tax / nullif(living.home_value, 0) END::DOUBLE,
        'insurance': living.home_insurance::DOUBLE, 'power': living.electricity_bill::DOUBLE} AS owning
FROM static_zips WHERE greatest(living.rent, living.home_value, market.fair_rent_2_bedrooms) > 0;
-- The fair rent for a home of so many bedrooms: five or more count as four.
CREATE OR REPLACE MACRO fair_rent(fair, bedrooms) AS fair[least(greatest(bedrooms, 0), 4)::INTEGER + 1];
-- What owning a home for sale costs each month beside the mortgage, as is typical where it stands: tax by the rate there on its
-- asking price, and the middle insurance and electricity bills of its ZIP code. A part nobody counted is NULL, and so is the tax
-- on a price that may be an opening bid. NULL altogether for a rental or a home that is not for sale.
CREATE OR REPLACE MACRO monthly_costs(h_status, h_price_kind, h_price_usd, h_price_note, owning) AS
  CASE WHEN h_status = 'for_sale' AND h_price_kind = 'list' AND h_price_usd IS NOT NULL AND owning IS NOT NULL
        AND coalesce(owning.tax_rate, owning.insurance, owning.power) IS NOT NULL
       THEN {'property_tax_usd': CASE WHEN h_price_note IS NULL THEN round(owning.tax_rate * h_price_usd / 12) END::INTEGER,
             'home_insurance_usd': round(owning.insurance / 12)::INTEGER, 'electricity_usd': round(owning.power)::INTEGER} END;
-- What a home for sale would let for, for someone buying to let: the fair rent of its ZIP code for its bedrooms (HUD, an area
-- figure that includes utilities), and that rent of a year as a share of the asking price, before any cost. NULL for a rental, a
-- home without bedrooms or price, a price that may not be the asking price, land, and a multi-family home (its bedrooms are the
-- whole building's, and it lets by the unit).
CREATE OR REPLACE MACRO as_rental(h_status, h_price_kind, h_price_usd, h_price_note, h_bedrooms, h_type, fair) AS
  CASE WHEN h_status = 'for_sale' AND h_price_kind = 'list' AND h_price_usd > 0 AND h_price_note IS NULL AND fair_rent(fair, h_bedrooms) > 0
            AND coalesce(h_type, '') NOT IN ('multi-family', 'multifamily', 'land')
       THEN {'fair_rent_usd': fair_rent(fair, h_bedrooms)::INTEGER, 'yield_percent': round(1200.0 * fair_rent(fair, h_bedrooms) / h_price_usd, 1)} END;
-- The same for a city, for a listing whose ZIP code nobody gives. Of two towns with one name in a state, the bigger.
-- fair: the middle of its ZIP codes' fair rents, size by size, and for a city the Census Bureau names otherwise (Nashville) the
-- middle of their rents too.
CREATE OR REPLACE TABLE city_rents AS
WITH named AS (SELECT city_key, state, arg_max(living.rent, people)::DOUBLE AS rent FROM static_us WHERE kind IN ('city', 'town') AND living.rent > 0
  GROUP BY city_key, state
), by_zip AS (
  SELECT c.city AS city_key, c.state, median(r.rent) AS rent,
         [median(r.fair[1]), median(r.fair[2]), median(r.fair[3]), median(r.fair[4]), median(r.fair[5])]::DOUBLE[] AS fair
  FROM (SELECT DISTINCT state, city, zip_code FROM static_city_zips) c JOIN zip_rents r USING (zip_code) GROUP BY c.city, c.state
)
SELECT city_key, state, coalesce(named.rent, by_zip.rent) AS rent, by_zip.fair FROM named FULL JOIN by_zip USING (city_key, state);

-- The areas' homes on the market, one row per listing. Listings that are the same place on different sites share a
-- place_id and each other's facts; what is still missing comes from the home's public record.
-- Price is always a listing's own. A size or bath count borrowed from the building is a range.
-- p_zips: only these ZIP codes of the areas ('' for homes without one). Nothing below joins homes of two ZIP codes, so the parts
-- put together are the whole; a rule that did would have to end db/routes/homes.sql's merging by ZIP code.
CREATE OR REPLACE MACRO in_part(p_zips, zip_code) AS coalesce(list_contains(p_zips, coalesce(zip_code, '')), true);
CREATE OR REPLACE MACRO listed_among(p_areas, p_zips := NULL::VARCHAR[]) AS TABLE
WITH RECURSIVE  -- review: allow one home is found through a chain of others (a = b, b = c), as long as the longest chain: flat steps cannot follow it
l AS MATERIALIZED (FROM listings_among(p_areas) WHERE in_part(p_zips, zip_code)), spots AS MATERIALIZED (
  -- every part of a key is worked out here, once for each address: inside a join it would be worked out for every pair. A kind of street
  -- or a direction that nobody gives is NULL.
  SELECT address_key, min(zip_code) AS zip_code,  -- min, not any_value: the same rows must always give the same places
         avg(latitude) AS latitude, avg(longitude) AS longitude,
         nullif(regexp_replace(regexp_replace(lower(min(building_name)), '\b(the|apartments?|apartment homes|at)\b', '', 'g'), '[^a-z0-9]', '', 'g'),
         '') AS name_key,
         contains(address_key, ' ') AS is_address,  -- not a listing known only by its id
         key_house(address_key) AS house, key_name(address_key) AS street, nullif(key_kind(address_key), '-') AS street_kind,
         nullif(key_direction(address_key), '-') AS direction, key_unit(address_key) AS unit
  FROM l GROUP BY address_key
), addresses AS MATERIALIZED (SELECT * EXCLUDE (name_key, is_address), untyped_key(address_key) AS untyped_key,
  regexp_replace(street, '[^0-9]+', ' ', 'g') AS numbers FROM spots WHERE is_address
), same AS MATERIALIZED (
  -- Same ZIP code, and one of three things. The same building name: close by when both are on the map (a short name
  -- such as 'Vue' only at the same spot), since two complexes of one name can stand miles apart.
  SELECT a.address_key AS one, b.address_key AS other
  FROM spots a JOIN spots b ON a.zip_code = b.zip_code AND a.name_key = b.name_key AND a.address_key <> b.address_key
  WHERE coalesce(miles_between(a.latitude, a.longitude, b.latitude, b.longitude) < CASE WHEN length(a.name_key) >= 5 THEN 0.5 ELSE 0.05 END,
    length(a.name_key) >= 5)
  UNION ALL
  -- Or the same house number, kind of street and direction at the same spot, with a street name spelled nearly the same and the same unit:
  -- a slip of the finger, never Oak Dr and Oak Ct, N Main and S Main, or apartments 6R and 6S. A direction only one of them gives does not count against them.
  SELECT a.address_key AS one, b.address_key AS other
  FROM addresses a JOIN addresses b ON a.zip_code = b.zip_code AND a.house = b.house AND a.unit = b.unit AND a.street_kind IS NOT DISTINCT FROM b.street_kind
    AND a.address_key <> b.address_key
    AND a.numbers = b.numbers  -- 92nd is not 93rd
  -- a slip of the pen in a long name; Avenue B is not Avenue C
  WHERE coalesce(a.direction = b.direction, true) AND least(length(a.street), length(b.street)) >= 6
    AND jaro_winkler_similarity(a.street, b.street) > 0.85 AND miles_between(a.latitude, a.longitude, b.latitude, b.longitude) < 0.05
  UNION ALL
  -- One site writes '4633 Douglas' and another '4633 Douglas Street', wherever they put it on the map: the same home, unless
  -- the ZIP code also has a '4633 Douglas Avenue', when nobody can tell which is meant.
  SELECT unnest([one, other]) AS one, unnest([other, one]) AS other
  FROM (SELECT a.address_key AS one, min(b.address_key) AS other FROM addresses a JOIN addresses b USING (untyped_key)
        WHERE a.street_kind IS NULL AND b.street_kind IS NOT NULL AND coalesce(a.direction = b.direction, true)
        GROUP BY a.address_key HAVING count(b.address_key) = 1)
), reached AS (  -- from the few addresses that are the same place as another, and not from every one
  SELECT DISTINCT one AS address_key, one AS place_key FROM same
  UNION
  SELECT same.other, reached.place_key FROM reached JOIN same ON same.one = reached.address_key
), roots AS (SELECT address_key, min(place_key) AS place_id FROM reached GROUP BY address_key),
placed AS MATERIALIZED (  -- building: building_key of the address, read from its key, since street_key is slow to plan and to run
  SELECT l.*, coalesce(place_id, address_key) AS place_id, regexp_replace(address_key, ' [^ |]+\|', ' -|') AS building FROM l
    LEFT JOIN roots USING (address_key)),
-- A rent that cannot be the whole home's. Under half the fair rent of the ZIP code for the listing's size, a building's smallest
-- size: a room, or a home kept for people under an income limit, which is honest and is not what was asked for. And student
-- housing is let by the bedroom, its card giving that rent beside "4 BR" without saying so: three or more bedrooms for under
-- three quarters of what is typical in the ZIP code (two for under half), or less than a smaller home in the same building.
-- The home stays, with its price as the site gives it and this said beside it.
doubts AS (
  SELECT l.home_id, CASE
    -- for sale at under a tenth of what homes there are worth: an auction's opening bid, a share, a lot or a rental filed as a sale
    -- an auction's price is where the bidding opens
    WHEN l.price_kind = 'list' AND greatest(coalesce(l.sale.sale_status = 'auction', false), contains(l.source_url, 'xome.com/auctions/'))
      THEN concat('an auction: $', l.price_usd, ' is the minimum bid, not an asking price')
    WHEN l.price_kind = 'list' AND l.price_usd < t.home_value * 0.1
      THEN concat('may not be the asking price: $', l.price_usd, ', where $', t.home_value::INTEGER, ' is typical for a home')
    -- a year's fair rent is over a quarter of the price: a $15,000 house led a search for the best return at "85.6%" (Cleveland, 2026-12-23)
    WHEN l.price_kind = 'list' AND coalesce(l.property_type, '') NOT IN ('multi-family', 'multifamily')
      THEN concat('priced far below what it could rent for: $', l.price_usd, ', where a fair rent for its size is $',
        fair_rent(coalesce(t.fair, c.fair), l.bedrooms)::INTEGER, ' a month. It may need major repairs, or not be what it seems')
    WHEN l.price_usd < fair_rent(coalesce(t.fair, c.fair), l.bedrooms) * 0.5
      THEN concat('may be for a room, or for people under an income limit: $', l.price_usd, ' for ', CASE WHEN l.bedrooms < 1 THEN 'a studio'
        WHEN l.bedrooms < 2 THEN '1 bedroom' ELSE concat(l.bedrooms::INTEGER, ' bedrooms') END,
                  ', where $', fair_rent(coalesce(t.fair, c.fair), l.bedrooms)::INTEGER, ' is a fair rent')
    WHEN l.bedrooms >= 2 AND l.price_usd < coalesce(t.rent, c.rent) * CASE WHEN l.bedrooms >= 3 THEN 0.75 ELSE 0.5 END
      THEN concat('may be the rent for one bedroom: $', l.price_usd, ' for ', l.bedrooms::INTEGER, ' bedrooms, where $', coalesce(t.rent, c.rent)::INTEGER,
        ' is typical for a home')
    WHEN smaller.price_usd IS NOT NULL
      THEN concat('may be the rent for one bedroom: $', l.price_usd, ' for ', l.bedrooms::INTEGER,
        ' bedrooms, less than a smaller home in the same building ($', smaller.price_usd, ')') END AS price_note
  FROM l LEFT JOIN zip_rents t USING (zip_code) LEFT JOIN city_rents c ON c.city_key = city_key(l.city) AND c.state = l.state
  LEFT JOIN (SELECT a.home_id, max(b.price_usd) AS price_usd FROM l a JOIN l b ON b.source = a.source
    AND split_part(b.home_id, '#', 1) = split_part(a.home_id, '#', 1)
               AND contains(a.home_id, '#') AND b.bedrooms < a.bedrooms AND b.price_usd > a.price_usd * 1.1 GROUP BY a.home_id) smaller USING (home_id)
  WHERE CASE l.price_kind WHEN 'rent_monthly' THEN l.price_usd IS NOT NULL
    WHEN 'list' THEN greatest(coalesce(l.price_usd < t.home_value * 0.1, false), coalesce(l.sale.sale_status = 'auction', false),
      contains(l.source_url, 'xome.com/auctions/'), coalesce(fair_rent(coalesce(t.fair, c.fair), l.bedrooms) * 12 > l.price_usd * 0.25
        AND coalesce(l.property_type, '') NOT IN ('multi-family', 'multifamily'), false)) END
),
-- What a building's homes of each size cost, where its site was asked size by size ('rentable:3#2' is building 3's two-bedrooms): the
-- building's own row then knows that its three-bedrooms are over a budget, whatever its studios cost.
sized AS (SELECT split_part(home_id, '#', 1) AS home_id, list({'bedrooms': bedrooms, 'price_usd': price_usd}) AS unit_prices FROM l WHERE contains(home_id, '#')
  AND bedrooms IS NOT NULL AND price_usd IS NOT NULL GROUP BY 1),
places AS (  -- the union of what every site says about a place
  SELECT place_id, avg(latitude) AS latitude, avg(longitude) AS longitude,
         -- one site writes '1742 Westland' where another writes '1742 N Westland Dr': the fullest spelling of the place is shown
         first(address ORDER BY len(address) DESC, address) FILTER (address IS NOT NULL) AS address,
         min(building_name) AS building_name, min(property_type) AS property_type, first(photo_url ORDER BY home_id)
         FILTER (photo_url IS NOT NULL) AS photo_url, min(year_built) AS year_built,
         min(bathrooms) AS bathrooms, max(coalesce(bathrooms_max, bathrooms)) AS bathrooms_max, min(sqft) AS sqft, max(coalesce(sqft_max, sqft)) AS sqft_max,
         coalesce(flatten(list(features) FILTER (features IS NOT NULL)), []) AS features,
         -- what the sites' own pages of the home say together: one gives the stories, another the fee
         max(lot_sqft) AS lot_sqft, bool_or(sale IS NOT NULL) AS page_read, max(sale.stories) AS stories, max(sale.garage_spaces) AS garage_spaces,
         max(sale.hoa_usd_month) AS hoa_usd_month, max(sale.tax_usd_year) AS tax_usd_year, min(sale.days_on_market) AS days_on_market,
         min(sale.listed_on) AS listed_on,
         min(sale.sale_status) AS sale_status
  FROM placed GROUP BY place_id
), sites AS (  -- a size or a number of rooms only where the site gives one for the whole home, so that two sites can be held against each other
  SELECT place_id, list({'source': source, 'url': source_url, 'price_usd': price_usd, 'price_max_usd': price_max_usd, 'bedrooms': bedrooms,
    'bathrooms': bathrooms, 'sqft': sqft, 'as_of': as_of} ORDER BY source) AS listed_on
  FROM (SELECT place_id, source, first(source_url ORDER BY price_usd NULLS LAST, source_url) AS source_url, min(price_usd) AS price_usd,
               max(coalesce(price_max_usd, price_usd)) AS price_max_usd, strftime(max(fetched_at), '%Y-%m-%d') AS as_of,
               bool_and(listing_level = 'unit') AND count(DISTINCT home_id) = 1 AS one_home,
               CASE WHEN one_home THEN min(bedrooms) END AS bedrooms, CASE WHEN one_home THEN min(bathrooms) END AS bathrooms,
               CASE WHEN one_home THEN min(sqft) END AS sqft
        FROM placed GROUP BY place_id, source)
  GROUP BY place_id
), around_here AS MATERIALIZED (  -- the records of these ZIP codes; asked for by ZIP code, the scan skips the rest of the country
  SELECT record_id, address_key, building, latitude, longitude, property_type, bedrooms, nullif(bathrooms, 0) AS bathrooms, sqft, lot_sqft, year_built,
    features, last_sold_usd, last_sold_date
  FROM records SEMI JOIN l USING (zip_code)
), kindless AS (  -- listings that leave out the kind of street
  SELECT address_key, untyped_key(address_key) AS untyped_key, nullif(key_direction(address_key), '-') AS direction FROM addresses WHERE street_kind IS NULL
), found AS (  -- a home's own record: the one at its address, or for a listing that leaves out the kind of street, the only one it can mean
  SELECT address_key, address_key AS record_key FROM around_here SEMI JOIN l USING (address_key)
  UNION ALL
  SELECT k.address_key, min(r.address_key) FROM kindless k
    JOIN (SELECT address_key, untyped_key(address_key) AS untyped_key, nullif(key_direction(address_key), '-') AS direction FROM around_here
                                                                 WHERE split_part(address_key, ' ', 1) IN (SELECT split_part(address_key, ' ', 1)
                                                                   FROM kindless)) r USING (untyped_key)
  WHERE r.address_key <> k.address_key AND coalesce(r.direction = k.direction, true)
  GROUP BY k.address_key HAVING count(r.address_key) = 1
), record AS (
  SELECT DISTINCT ON (f.address_key) r.* REPLACE (f.address_key AS address_key), f.record_key
  FROM found f JOIN around_here r ON r.address_key = f.record_key ORDER BY f.address_key, f.record_key <> f.address_key, r.record_id
), buildings AS (  -- what the records of a building's other homes agree on
  SELECT building, mode(property_type) AS property_type, mode(year_built) AS year_built, avg(latitude) AS latitude, avg(longitude) AS longitude
  FROM around_here SEMI JOIN placed USING (building) GROUP BY building
)
-- A record describes one home, so it fills a one-home listing fully and a whole-building listing only
-- with what is true of the building. An apartment building often has one record at its street address, with the whole
-- building's size and no bedroom count: size and bathrooms are taken only from a record that counts the same bedrooms.
SELECT l.home_id, l.source, l.source_url, l.fetched_at, l.status, l.listing_level, coalesce(l.building_name, p.building_name) AS building_name,
       l.unit, coalesce(p.address, l.address) AS address, l.city, l.state, l.zip_code,
       coalesce(l.latitude, p.latitude, r.latitude, b.latitude) AS latitude, coalesce(l.longitude, p.longitude, r.longitude, b.longitude) AS longitude,
       coalesce(l.property_type, p.property_type, r.property_type, b.property_type) AS property_type,
       CASE WHEN l.listing_level = 'unit' THEN coalesce(l.bedrooms, r.bedrooms) ELSE l.bedrooms END AS bedrooms, l.bedrooms_max,
       coalesce(l.bathrooms, p.bathrooms, CASE WHEN l.listing_level = 'unit' AND r.bedrooms = coalesce(l.bedrooms, r.bedrooms) THEN r.bathrooms
       END) AS bathrooms, CASE WHEN l.bathrooms IS NULL THEN p.bathrooms_max ELSE l.bathrooms_max END AS bathrooms_max,
       coalesce(l.sqft, p.sqft, CASE WHEN l.listing_level = 'unit' AND r.bedrooms = coalesce(l.bedrooms, r.bedrooms) THEN r.sqft END) AS sqft,
       CASE WHEN l.sqft IS NULL THEN p.sqft_max ELSE l.sqft_max END AS sqft_max,
       coalesce(l.lot_sqft, p.lot_sqft, r.lot_sqft) AS lot_sqft, coalesce(l.year_built, p.year_built, r.year_built, b.year_built) AS year_built,
       l.price_usd, l.price_max_usd, l.price_kind, l.price_includes_fees, d.price_note, z.unit_prices, coalesce(l.photo_url, p.photo_url) AS photo_url,
       list_sort(list_distinct(list_concat(p.features, coalesce(r.features, [])))) AS features,
       r.last_sold_usd, r.last_sold_date,
       CASE WHEN p.page_read THEN {'stories': coalesce(l.sale.stories, p.stories), 'garage_spaces': coalesce(l.sale.garage_spaces, p.garage_spaces),
         'hoa_usd_month': coalesce(l.sale.hoa_usd_month, p.hoa_usd_month), 'tax_usd_year': coalesce(l.sale.tax_usd_year, p.tax_usd_year),
         'days_on_market': coalesce(l.sale.days_on_market, p.days_on_market), 'listed_on': coalesce(l.sale.listed_on, p.listed_on),
         'sale_status': coalesce(l.sale.sale_status, p.sale_status)} END AS sale, l.place_id, l.address_key, r.record_key, s.listed_on
FROM placed l JOIN places p USING (place_id) JOIN sites s USING (place_id) LEFT JOIN doubts d USING (home_id) LEFT JOIN sized z USING (home_id)
LEFT JOIN record r ON r.address_key = l.address_key LEFT JOIN buildings b ON b.building = l.building
-- For sale with no type, bedrooms, bathrooms or size from anybody, and no home on record there: an empty lot, not a home.
WHERE CASE WHEN l.status = 'for_sale' THEN coalesce(l.property_type, p.property_type, r.property_type, b.property_type, l.bedrooms::VARCHAR,
  p.bathrooms::VARCHAR, p.sqft::VARCHAR) IS NOT NULL ELSE true END
  -- Land is not a home, whatever a record of a house that once stood there says (a vacant lot led as "4 bed, 1,527 sq ft", Indianapolis, 2026-12-23).
  AND coalesce(l.property_type, p.property_type, r.property_type, b.property_type, '') <> 'land';

-- The home records of some areas. By ZIP code and by city apart, so that each is one key to join on and the scan can skip the rest.
CREATE OR REPLACE MACRO records_among(p_areas) AS TABLE
WITH asked AS MATERIALIZED (FROM areas_asked(p_areas))
FROM records SEMI JOIN asked USING (state, zip_code)
UNION ALL
FROM records SEMI JOIN asked USING (state, city_key) ANTI JOIN asked USING (state, zip_code);

-- Every home we know of in the areas. A home on record that no site lists is here too, as 'not_listed', with no price,
-- unless p_listed says that only homes on the market are wanted: then the records are not read for it at all.
CREATE OR REPLACE MACRO homes_among(p_areas, p_listed, p_zips := NULL::VARCHAR[]) AS TABLE
WITH listed AS MATERIALIZED (FROM listed_among(p_areas, p_zips := p_zips))
SELECT * EXCLUDE (address_key, record_key) FROM listed
UNION ALL BY NAME
SELECT concat('record:', record_id) AS home_id, 'realestatedataset' AS source, fetched_at, 'not_listed' AS status, 'unit' AS listing_level,
       street AS address, unit, city, state, zip_code, latitude, longitude, property_type, bedrooms, nullif(bathrooms, 0) AS bathrooms, sqft, lot_sqft,
       year_built,
       features, last_sold_usd, last_sold_date, address_key AS place_id, [] AS listed_on
FROM records_among(CASE WHEN NOT p_listed THEN p_areas END) ANTI JOIN (SELECT unnest([address_key, record_key]) AS address_key FROM listed) USING (address_key)
WHERE in_part(p_zips, zip_code);

-- The nearest place for each of p_asks around the homes of a table, within five miles, measured against the static layer. An ask is
-- a kind and, or NULL, words the place's detail and name must contain and a school's fewest and most students, as in db/6_areas.sql;
-- `ask` in the answer is its number. One row for each square of about 100 metres that p_done does not hold yet: the squares are worked
-- out once and kept, and a landing only adds those it brings. p_ids: only the squares of these homes, or NULL for all.
CREATE OR REPLACE MACRO squares_nearest(p_table, p_asks, p_done, p_ids := NULL::VARCHAR[]) AS TABLE
WITH asks AS MATERIALIZED (SELECT a.kind, ask_words(a.kind, a.detail) AS detail, lower(a.name) AS name, a.min_students, a.max_students, ask::INTEGER AS ask
  FROM unnest(p_asks) WITH ORDINALITY AS asked(a, ask)
), squares AS MATERIALIZED (
  SELECT square, lat, lon, tile_x(lon) AS x, tile_y(lat) AS y, floor(lon / 0.0125)::INTEGER AS cell_x, floor(lat / 0.0125)::INTEGER AS cell_y
  FROM (SELECT map_square(latitude, longitude) AS square, avg(latitude) AS lat, avg(longitude) AS lon FROM query_table(p_table)
        WHERE latitude IS NOT NULL AND coalesce(list_contains(p_ids, home_id), true) GROUP BY 1) ANTI JOIN query_table(p_done) USING (square)
-- squares within a mile or two of each other look at the same places. By tile and never by state: the nearest school may be across the state line
), cells AS MATERIALIZED (
  SELECT x, y, cell_x, cell_y, avg(lat) AS cell_lat, avg(lon) AS cell_lon FROM squares GROUP BY ALL
), spread AS MATERIALIZED (  -- how far a cell's squares lie from its middle
  SELECT x, y, cell_x, cell_y, cell_lat, cell_lon, max(miles_between(cell_lat, cell_lon, lat, lon)) AS spread
  FROM squares JOIN cells USING (x, y, cell_x, cell_y) GROUP BY ALL
), tiles AS MATERIALIZED (
  SELECT state, x, y FROM tile_states SEMI JOIN (SELECT cells.x + dx AS x, cells.y + dy AS y FROM cells CROSS JOIN around) USING (x, y)
-- by tile first and alone: the scan then skips the rest of the country, which it does not when the asks are joined in the same step
), points AS MATERIALIZED (
  SELECT kind, name, detail, students, latitude, longitude, x, y FROM static_points JOIN tiles USING (state, x, y) WHERE kind IN (SELECT kind FROM asks)
), places AS MATERIALIZED (  -- the places that answer an ask
  SELECT a.ask, t.kind, t.name, t.latitude, t.longitude, t.x, t.y FROM points t JOIN asks a ON answers_ask(t, a)
), seen AS MATERIALIZED (  -- within five miles of one of its squares, at best
  FROM (SELECT c.x, c.y, cell_x, cell_y, spread, p.* EXCLUDE (x, y), miles_between(cell_lat, cell_lon, latitude, longitude) AS miles
    FROM (SELECT spread.*, x + dx AS near_x, y + dy AS near_y FROM spread CROSS JOIN around) c JOIN places p ON p.x = near_x AND p.y = near_y)
  WHERE miles <= 5.001 + spread
), reach AS (  -- a place farther from a cell's middle than the nearest one by twice the spread is nearest to none of its squares
  SELECT x, y, cell_x, cell_y, ask, min(miles) + 2 * max(spread) + 0.001 AS reach FROM seen GROUP BY x, y, cell_x, cell_y, ask
), worth_measuring AS (SELECT seen.* EXCLUDE (miles, spread) FROM seen JOIN reach USING (x, y, cell_x, cell_y, ask) WHERE miles <= reach
), nearest AS (  -- of two at one distance, the same one every time
  SELECT square, ask, kind,
    arg_min({'name': name, 'lat': latitude, 'lon': longitude}, {'miles': miles, 'lat': latitude, 'lon': longitude, 'name': name}) AS spot
  FROM (SELECT square, p.*, miles_between(lat, lon, latitude, longitude) AS miles FROM squares JOIN worth_measuring p USING (x, y, cell_x, cell_y))
    WHERE miles <= 5 GROUP BY square, ask, kind
), nearby AS (SELECT square, list({'ask': ask, 'kind': kind, 'name': spot.name, 'lat': spot.lat, 'lon': spot.lon} ORDER BY kind, ask) AS spots FROM nearest
  GROUP BY square)
SELECT square, coalesce(spots, []) AS spots FROM squares LEFT JOIN nearby USING (square);
-- Homes with the nearest places of their squares. The distance is each home's own, not its square's: "within half a mile" is held to.
-- map_known false: the home has no location, so nothing is claimed about what is near it.
CREATE OR REPLACE MACRO miles_to_spots(spots, lat, lon) AS
  coalesce([{'ask': s.ask, 'kind': s.kind, 'name': s.name, 'miles': round(miles_between(lat, lon, s.lat, s.lon), 2)} FOR s IN spots], []);
CREATE OR REPLACE MACRO homes_with_nearest(p_table, p_squares) AS TABLE
SELECT area.*, miles_to_spots(s.spots, latitude, longitude) AS nearby, s.square IS NOT NULL AS map_known
FROM query_table(p_table) area LEFT JOIN query_table(p_squares) s ON s.square = map_square(area.latitude, area.longitude);

-- Where to look for homes named by id: their ZIP code, or their city if the site gives no ZIP code.
CREATE OR REPLACE MACRO areas_of(p_ids) AS TABLE
SELECT DISTINCT city, state, zip_code FROM listings WHERE list_contains(p_ids, home_id)
UNION SELECT DISTINCT city, state, zip_code FROM records WHERE list_contains(p_ids, concat('record:', record_id));

-- Listings the Census Bureau has not been asked about: their site gives no location, and none was looked up or is being
-- looked up (a row in geocodes with no looked_up_at is an address somebody is asking about right now). A home record's
-- point does not count: it shows the home at once, and the Census Bureau is still asked.
CREATE OR REPLACE VIEW lost_addresses AS
SELECT DISTINCT geocode_key(address, city, state, zip_code) AS asked, regexp_replace(address, ',.*', '') AS street, city, state, zip_code
FROM listings WHERE address IS NOT NULL AND city IS NOT NULL AND latitude IS NULL AND fetched_at > now() - INTERVAL 2 DAYS
  -- a quotation mark never reaches the Census Bureau (the take route, db/routes/fetch.sql), so its answer is filed without it
  AND replace(geocode_key(address, city, state, zip_code), '"', '') NOT IN (SELECT replace(asked, '"', '') FROM geocodes WHERE asked IS NOT NULL
    AND placed_by IS DISTINCT FROM 'records');

-- The ones a home record already places: the record at that address in its ZIP code, or with no ZIP code, in its city when
-- only one ZIP code of the city has such an address. Nobody needs to be asked about these.
-- The keys are worked out before the join: inside its condition, street_key makes DuckDB pair every address with every record. An address
-- with no ZIP code is tried in each ZIP code of its city, so that all of them meet the records on one whole key.
CREATE OR REPLACE VIEW placed_by_records AS
WITH lost AS MATERIALIZED (SELECT asked, state, city_key(city) AS city_key, zip_code, street_key(street) AS street_key FROM lost_addresses
  WHERE asked NOT IN (SELECT asked FROM geocodes WHERE placed_by = 'records'))
SELECT p.*, 'records' AS placed_by FROM (SELECT asked, avg(latitude) AS latitude, avg(longitude) AS longitude, min(zip_code) AS zip_code, now() AS looked_up_at
  FROM (
  SELECT a.asked, r.latitude, r.longitude, r.zip_code FROM (
    SELECT asked, concat(street_key, '|', zip_code) AS address_key, NULL AS city_key FROM lost WHERE zip_code IS NOT NULL
    UNION ALL
    SELECT asked, concat(street_key, '|', z.zip_code), city_key FROM (FROM lost WHERE zip_code IS NULL) JOIN record_zips z USING (state, city_key)
  ) a JOIN records r USING (address_key)
  WHERE r.latitude IS NOT NULL AND a.city_key IS NOT DISTINCT FROM CASE WHEN a.city_key IS NOT NULL THEN r.city_key END)
-- A record's point is not always its home's: one for 3211 Tom Green St lay two miles off, on the river. A point that is not
-- about where its ZIP code is places nothing, and the address is asked of the Census Bureau like any other.
GROUP BY asked HAVING count(DISTINCT zip_code) = 1) p LEFT JOIN zip_middles z USING (zip_code)
-- about where its ZIP code is: within one and a half times as far from its middle as a circle of its size reaches, and a
-- quarter mile. A ZIP code the map does not know says nothing against the point.
WHERE coalesce(static_miles(p.latitude, p.longitude, z.latitude, z.longitude) <= 1.5 * z.reach + 0.25, z.zip_code IS NULL);

-- For each ZIP code of some areas ('' for homes without one), a text that changes whenever its homes would come out differently: a
-- listing or a record there landed, changed or was placed. plugin/src/homes.ts merges again only the ZIP codes whose text moved.
CREATE OR REPLACE MACRO merge_stamps(p_areas) AS TABLE
WITH l AS MATERIALIZED (SELECT home_id, fetched_at, price_usd, price_max_usd, latitude, zip_code, bathrooms, sqft, lot_sqft, sale
  FROM listings_placed(p_areas)),
asked AS MATERIALIZED (FROM areas_asked(p_areas)),
listed AS (SELECT coalesce(zip_code, '') AS part,
  concat_ws(' ', count(home_id), bit_xor(hash(home_id, fetched_at, price_usd, price_max_usd, latitude, bathrooms, sqft, lot_sqft, sale))) AS stamp
  FROM l GROUP BY part),
recorded AS (
  SELECT zip_code AS part, concat_ws(' ', sum(homes), max(fetched_at)) AS stamp FROM (
    FROM record_zips SEMI JOIN l USING (zip_code)
    UNION ALL
    FROM record_zips SEMI JOIN asked USING (state, zip_code) ANTI JOIN l USING (zip_code)
    UNION ALL
    FROM record_zips SEMI JOIN asked USING (state, city_key) ANTI JOIN asked USING (state, zip_code) ANTI JOIN l USING (zip_code)) GROUP BY part)
SELECT part, concat_ws(' / ', coalesce(listed.stamp, '-'), coalesce(recorded.stamp, '-')) AS stamp FROM listed FULL JOIN recorded USING (part);
