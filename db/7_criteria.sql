-- What a search can require of a home, and how it is checked. plugin/src/homes.ts turns the person's wishes into a list of criteria;
-- the routes in db/routes/homes.sql ask home_meets for each. Needs db/3_homes.sql.

-- The features a line of a listing names, by the names the search tool uses for them. Sites use hundreds of phrasings for the
-- same thing. A line can name a feature and not mean the home has it: 'No pets', 'Garage: None', 'Dogs allowed: no', 'Pool table',
-- 'Garage not included', 'Washer/dryer hookups', 'Unfurnished'. The names are the ones listed in plugin/src/homes.ts.
CREATE OR REPLACE MACRO features_named(line) AS CASE WHEN regexp_matches(line,
  '^\s*(no|not)\b|:\s*(no|none|n/?a|false)\b|\bno (pets?|dogs?|cats?|garage|parking|pool|laundry)\b|\bnot (included|allowed|available|permitted)\b|\bpool '
  'table|hook-?ups?\b|\bunfurnished', 'i') THEN []::VARCHAR[] ELSE list_filter([
  CASE WHEN regexp_matches(line, '(pet|dog|cat)s?[- ]?friendly|(pets?|dogs?|cats?) (allowed|welcome|ok)|(dog|bark|pet) parks?', 'i') THEN 'pets_allowed' END,
  -- a washer in the building is not one in the home
  CASE WHEN regexp_matches(line,
    'in[- ]?unit (laundry|washer)|(washer\s*(and|&|/)\s*dryer|\bw/d|laundry) in[- ]?(unit|home)|washer (and|&) dryer in|in[- ]home washer', 'i')
    AND NOT regexp_matches(line, '(laundry|washer|dryer)[^,;]* in (the )?building', 'i') THEN 'in_unit_laundry' END,
  CASE WHEN regexp_matches(line,
    '(laundry|washer|dryer)[^,;]* (in|on)[- ]?(the )?(building|site|premises)|on[- ]?site laundry|laundry (room|facilit)|shared laundry|coin[- ]?op',
    'i') THEN 'laundry_in_building' END,
  CASE WHEN regexp_matches(line, 'short[- ]term|month[- ]to[- ]month|\b[1-6][- ]month lease|flexible lease', 'i') THEN 'short_lease' END,
  CASE WHEN regexp_matches(line, 'garage', 'i') THEN 'garage' END,
  CASE WHEN regexp_matches(line, 'parking|garage|carport', 'i') THEN 'parking' END,
  CASE WHEN regexp_matches(line, '\bpool\b', 'i') THEN 'pool' END,
  CASE WHEN regexp_matches(line, 'gym|fitness', 'i') THEN 'gym' END,
  CASE WHEN regexp_matches(line, 'air condition|central air|\ba/?c\b', 'i') THEN 'air_conditioning' END,
  CASE WHEN regexp_matches(line, 'dishwasher', 'i') THEN 'dishwasher' END,
  CASE WHEN regexp_matches(line, 'balcon|patio', 'i') THEN 'balcony_or_patio' END,
  CASE WHEN regexp_matches(line, 'hardwood', 'i') THEN 'hardwood_floors' END,
  CASE WHEN regexp_matches(line, 'walk[- ]?in closet', 'i') THEN 'walk_in_closet' END,
  CASE WHEN regexp_matches(line, 'fireplace', 'i') THEN 'fireplace' END,
  CASE WHEN regexp_matches(line, 'elevator', 'i') THEN 'elevator' END,
  CASE WHEN regexp_matches(line, '\bfurnished', 'i') THEN 'furnished' END,
  CASE WHEN regexp_matches(line, '\bev\b|electric (vehicle|car)', 'i') THEN 'ev_charging' END,
  CASE WHEN regexp_matches(line, '\byard|backyard', 'i') THEN 'yard' END,
  CASE WHEN regexp_matches(line, 'basement', 'i') THEN 'basement' END,
  -- as the readers of homes for sale word them (db/sources): 'Price Reduced: from $320,000', 'Condition: New construction', 'Sale: Foreclosure'
  CASE WHEN regexp_matches(line, '^price reduced:', 'i') THEN 'price_reduced' END,
  CASE WHEN regexp_matches(line, 'new construction', 'i') THEN 'new_construction' END,
  CASE WHEN regexp_matches(line, '^(sale|auction): .*(foreclos|short sale)|^auction:', 'i') THEN 'distressed_sale' END,
  CASE WHEN regexp_matches(line, '\bfenc(e|ed|ing)\b', 'i') THEN 'fenced_yard' END,
  -- a line can also say that a home is not so: not_<name> (home_meets)
  CASE WHEN regexp_matches(line, '^new this week$', 'i') THEN 'new_this_week' END,
  CASE WHEN regexp_matches(line, '^listed more than a week ago$', 'i') THEN 'not_new_this_week' END,
  CASE WHEN regexp_matches(line, '\bin-?law (suite|apartment|quarters|unit)|\baccessory dwelling|\badu\b', 'i') THEN 'in_law_suite' END,
  CASE WHEN regexp_matches(line, '\b(primary|master) (bed(room)?|suite)\b.*\b(main|first|ground|1st) (floor|level)|'
    '\b(main|first|ground|1st)[- ](floor|level) (primary|master)\b', 'i') THEN 'primary_on_main_floor' END,
  CASE WHEN regexp_matches(line, '\bfixer', 'i') THEN 'fixer_upper' END,
  -- "pet friendly" does not say which animal: only a line that names it does
  CASE WHEN regexp_matches(line, 'dogs?[- ]?friendly|dogs? (allowed|welcome|ok)|(dog|bark) parks?|dog (run|wash|spa|fee|rent|deposit)', 'i') THEN 'dogs_allowed'
    END,
  CASE WHEN regexp_matches(line, 'cats?[- ]?friendly|cats? (allowed|welcome|ok)|cat (fee|rent|deposit)', 'i') THEN 'cats_allowed' END,
  CASE WHEN regexp_matches(line, '(water|lake|ocean|beach|river|bay)[- ]?front', 'i') THEN 'waterfront' END], lambda name: name IS NOT NULL) END;

-- The homes of some areas as a search keeps them: with `has`, the features above. A line many homes share is read once: names is
-- not filtered on, because DuckDB would move that filter, and the reading with it, below the DISTINCT.
CREATE OR REPLACE MACRO homes_merged(p_areas, p_listed, p_zips := NULL::VARCHAR[]) AS TABLE
WITH homes AS (FROM homes_among(p_areas, p_listed, p_zips := p_zips)),
own_lines AS (SELECT home_id, unnest(features) AS line FROM homes),
lines AS (SELECT line, features_named(line) AS names FROM (SELECT DISTINCT line FROM own_lines)),
named AS (SELECT home_id, list_distinct(flatten(list(names))) AS has FROM own_lines JOIN lines USING (line) GROUP BY home_id)
SELECT homes.*, coalesce(named.has, []) AS has FROM homes LEFT JOIN named USING (home_id);

-- The criteria of a search, a row for each, with the street, if one was named, as a key to compare addresses with. They are rows so that
-- homes are joined to them: a lambda over a list of them copies a home once for each, which took 14 seconds for a big city.
CREATE OR REPLACE MACRO criteria_read(p_criteria) AS TABLE
SELECT n::INTEGER AS n, c.must_have AS must_have, {'what': c.what, 'least': c.least, 'most': c.most, 'low': c.low, 'high': c.high, 'words': c.words,
  'denied': [concat('not_', word) FOR word IN c.words],
  'ask': c.ask, 'latitude': c.latitude, 'longitude': c.longitude,
         'street': CASE WHEN c.what = 'street' THEN street_key(c.text) END} AS c
FROM unnest(p_criteria) WITH ORDINALITY AS asked(c, n);

-- Does home h meet criterion c? NULL is "not known": a missing fact makes a comparison NULL. Some sites list a whole building as a
-- range. It has a home this large if its largest one is, but if only its cheapest home is in budget we cannot tell whether
-- that is the one they want, so that is "not known" too. h is a row of a merge with `miles` (to the place asked for), `own_street` and, from
-- the map, `nearby` and `map_known`.
CREATE OR REPLACE MACRO at_least(h_level, h_from, h_to, least) AS
  CASE WHEN h_from >= least THEN true WHEN coalesce(h_to, h_from) < least THEN false WHEN h_level = 'building' AND h_from IS NOT NULL THEN true END;
-- the other direction: a building has a home this small if its smallest one is
CREATE OR REPLACE MACRO at_most(h_level, h_from, h_to, most) AS
  CASE WHEN coalesce(h_to, h_from) <= most THEN true WHEN h_from > most THEN false WHEN h_level = 'building' AND h_from IS NOT NULL THEN true END;
CREATE OR REPLACE MACRO home_meets(h, c) AS CASE c.what
  -- Over the budget is over it; under it, a rent that may be for one bedroom tells us nothing about the home: not known. And a
  -- building whose homes of the size asked for (low to high bedrooms) are all over it does not fit, whatever its smaller ones cost.
  -- Nor does a rent under half the fair rent for the size asked for say what such a home costs: a building's "from" rent is its smallest home's.
  WHEN 'max_price' THEN CASE WHEN h.price_usd > c.most THEN false WHEN h.price_note IS NOT NULL THEN NULL
    WHEN h.price_kind = 'rent_monthly' AND h.price_usd < fair_rent(h.fair, c.low) * 0.5 THEN NULL WHEN coalesce(h.price_max_usd, h.price_usd) <= c.most
      THEN true
    WHEN len(list_filter(h.unit_prices, lambda u: u.bedrooms BETWEEN c.low AND c.high)) > 0
     AND len(list_filter(h.unit_prices, lambda u: u.bedrooms BETWEEN c.low AND c.high AND u.price_usd <= c.most)) = 0 THEN false END
  WHEN 'min_price' THEN CASE WHEN h.price_usd >= c.least THEN true WHEN coalesce(h.price_max_usd, h.price_usd) < c.least THEN false END
  WHEN 'min_bedrooms' THEN at_least(h.listing_level, h.bedrooms, h.bedrooms_max, c.least)
  WHEN 'max_bedrooms' THEN at_most(h.listing_level, h.bedrooms, h.bedrooms_max, c.most)
  WHEN 'min_bathrooms' THEN at_least(h.listing_level, h.bathrooms, h.bathrooms_max, c.least)
  WHEN 'max_bathrooms' THEN at_most(h.listing_level, h.bathrooms, h.bathrooms_max, c.most)
  WHEN 'min_sqft' THEN at_least(h.listing_level, h.sqft, h.sqft_max, c.least)
  WHEN 'max_sqft' THEN at_most(h.listing_level, h.sqft, h.sqft_max, c.most)
  WHEN 'min_year_built' THEN h.year_built >= c.least
  WHEN 'max_year_built' THEN h.year_built <= c.most
  WHEN 'min_lot_sqft' THEN h.lot_sqft >= c.least
  WHEN 'max_lot_sqft' THEN h.lot_sqft <= c.most
  -- from the home's own page; a page that does not say is not known, never "no fee"
  WHEN 'max_hoa' THEN h.sale.hoa_usd_month <= c.most
  WHEN 'min_garage_spaces' THEN h.sale.garage_spaces >= c.least
  WHEN 'max_stories' THEN h.sale.stories <= c.most
  WHEN 'street' THEN on_street(h.own_street, c.street)
  -- a listing of a whole building, with homes of several sizes, is not a house or a townhouse even when no site names its kind
  WHEN 'property_type' THEN CASE WHEN h.property_type IS NOT NULL THEN list_contains(c.words, h.property_type)
    WHEN h.listing_level = 'building' AND h.bedrooms_max > h.bedrooms AND NOT list_has_any(c.words, ['apartment', 'condo', 'multi-family']) THEN false END
  -- listings name what a home has, not what it lacks, so an unlisted feature is unknown, not missing
  -- (but for one a listing can deny, as new_this_week: missed when every one asked for is denied)
  WHEN 'any_feature' THEN CASE WHEN list_has_any(h.has, c.words) THEN true WHEN list_has_all(h.has, c.denied) THEN false END
  WHEN 'near' THEN h.miles <= c.most
  WHEN 'also_near' THEN miles_between(h.latitude, h.longitude, c.latitude, c.longitude) <= c.most
  WHEN 'nearby' THEN CASE WHEN h.map_known THEN coalesce(list_filter(h.nearby, lambda n: n.ask = c.ask)[1].miles <= c.most, false) END
END;
