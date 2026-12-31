-- Coldwell Banker city page -> homes columns. One row per listing, 32 on the first page.
-- Data: the page's own __NEXT_DATA__ object. Some coming-soon homes carry no price, on the page either.
-- Every listing links to its own page; brokerage and agent fields are never landed.
-- The list often writes a street without its direction and kind ('1742 Westland') where the home's link has them
-- (/id/boise/1742-n-westland-dr/lid-...; a unit follows '--'). Only added to: every word of the address must be in the link, with the same
-- house number, so '820 Carpet Grass Avenue' stays as written where the link says 'dr'. Words keep the list's own spelling.
CREATE OR REPLACE MACRO fuller_street(address, path) AS CASE
  WHEN len(string_split(split_part(split_part(path, '/', 4), '--', 1), '-')) > len(string_split(translate(lower(address), '.,#', ''),
    ' '))
    AND list_has_all(string_split(split_part(split_part(path, '/', 4), '--', 1), '-'),
      string_split(translate(lower(address), '.,#', ''), ' '))
    AND starts_with(split_part(split_part(path, '/', 4), '--', 1), concat(split_part(lower(address), ' ', 1), '-'))
  THEN array_to_string(list_transform(string_split(split_part(split_part(path, '/', 4), '--', 1), '-'), lambda word: coalesce(
    list_filter(string_split(address, ' '), lambda written: translate(lower(written), '.,#', '') = word)[1],
    CASE WHEN word IN ('n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw') THEN upper(word) ELSE concat(upper(word[1]), word[2:]) END)), ' ')
  ELSE address END;
CREATE OR REPLACE MACRO coldwellbanker_homes(p_file) AS TABLE
WITH pages AS (
  SELECT fetched_at, first_text(body, '//script[@id="__NEXT_DATA__"]') AS state
  FROM read_parquet(p_file)
), listings AS (
  SELECT fetched_at, unnest(from_json(json_extract(state, '$.props.pageProps.propertiesData.properties'), '["JSON"]')) AS l
  FROM pages WHERE state <> ''
), landed AS (SELECT fetched_at, without_contacts(l) AS facts FROM listings  -- step one: everything the site says of a listing
), parsed AS (  -- step two: the columns read from it
  SELECT fetched_at, facts, facts AS l, regexp_extract(l->>'$.propertyAddress', '^(.*), ([^,]+), ([A-Z]{2}) (\d{5})',
    ['address', 'city', 'state', 'zip_code']) AS a
  FROM landed
)
SELECT concat('coldwellbanker:', l->>'$.listingMasterId') AS home_id, 'coldwellbanker' AS source,
       concat('https://www.coldwellbanker.com', l->>'$.propertyDetailsRoutePath') AS source_url, fetched_at, 'for_sale' AS status,
       'unit' AS listing_level, NULL::VARCHAR AS building_name,
       nullif(regexp_extract(a.address, '#\s*(\S+)$', 1), '') AS unit,  -- only where the site marks it with '#'
       nullif(fuller_street(a.address, l->>'$.propertyDetailsRoutePath'), '') AS address, nullif(a.city, '') AS city, nullif(a.state, '') AS state,
       nullif(a.zip_code, '') AS zip_code,
       (l->>'$.gis.latitude')::DOUBLE AS latitude, (l->>'$.gis.longitude')::DOUBLE AS longitude,
       replace(lower(l->>'$.propertyTypeValue'), ' ', '-') AS property_type,  -- single-family, condo, townhouse, multi-family, ...
       (l->>'$.beds')::DOUBLE AS bedrooms, bedrooms AS bedrooms_max,
       (l->>'$.baths')::DOUBLE AS bathrooms, bathrooms AS bathrooms_max,  -- half baths count as one here
       TRY_CAST(replace(l->>'$.squareFeet', ',', '') AS INTEGER) AS sqft, sqft AS sqft_max,
       NULL::INTEGER AS lot_sqft, NULL::INTEGER AS year_built,
       CASE WHEN NOT coalesce((l->>'$.hidePrice')::BOOLEAN, false) AND NOT is_share(a.address)
            THEN nullif(TRY_CAST(regexp_replace(l->>'$.price', '[$,]', '', 'g') AS INTEGER), 0) END AS price_usd,
       price_usd AS price_max_usd, 'list' AS price_kind, NULL::BOOLEAN AS price_includes_fees,
       l->>'$.photos[0].mediaUrl' AS photo_url, nullif([line FOR line IN [
         listed_lately(TRY_CAST(l->>'$.daysOnMarket' AS INTEGER) <= 7),
         CASE WHEN l->>'$.isNewConstruction' = 'true' THEN 'New construction' END] IF line IS NOT NULL], []) AS features, facts::VARIANT AS facts
FROM parsed WHERE l->>'$.propertyTypeValue' IS DISTINCT FROM 'Land';  -- an empty lot is not a home

CREATE OR REPLACE MACRO coldwellbanker_total(p_file) AS (
  SELECT TRY_CAST(regexp_extract(body, '"propertiesData":\{"total":(\d+)', 1) AS INTEGER) FROM read_parquet(p_file));
CREATE OR REPLACE MACRO coldwellbanker_pages(p_file) AS (ceil(coldwellbanker_total(p_file) / 32)::INTEGER);  -- 32 to a page

-- What it can be asked for: a ZIP code (instead of the city), price from and to, bedrooms or more, and type. Its own filter
-- panel makes these addresses, the page repeats what it understood, and it gave only such homes on 2026-12-21. Always asked for
-- homes that are for sale now: without a status it adds those under contract, and without a type it adds land.
CREATE OR REPLACE MACRO coldwellbanker_asks(f) AS
  [site_filters(f.zip_code, f.min_price, f.max_price, CASE WHEN f.min_bedrooms > 0 THEN least(f.min_bedrooms, 5) END, NULL,
    CASE WHEN list_has_all(['condo', 'multi-family', 'single-family', 'townhouse'], f.property_types) THEN list_sort(f.property_types) END)];
CREATE OR REPLACE MACRO coldwellbanker_url(p_town, p_state, p_kind, p_page, f) AS CASE WHEN p_kind = 'sale' THEN
  concat('https://www.coldwellbanker.com/', CASE WHEN f.zip_code IS NULL THEN concat('city/', p_state, '/', p_town)
  ELSE concat('zip/', p_state, '/', f.zip_code) END,
    query_string([concat('propertyType=', CASE WHEN f.property_types IS NULL THEN 'SFR,MFR,MFD,TOWNHOUSE,CONDO,COOP,FARM'
    ELSE array_to_string(list_transform(f.property_types,
        lambda t: CASE t WHEN 'single-family' THEN 'SFR' WHEN 'multi-family' THEN 'MFR' ELSE upper(t) END), ',') END),
      'status=ACTIVE,COMING_SOON', 'minPrice=' || f.min_price, 'maxPrice=' || f.max_price, 'minBedrooms=' || f.min_bedrooms, CASE WHEN p_page > 1
      THEN concat('page=', p_page) END])) END;

-- A home's own page. robots.txt disallows nothing. The record is in __NEXT_DATA__, as on the list pages.
CREATE OR REPLACE MACRO coldwellbanker_has_details(p_url) AS regexp_matches(p_url,
  '^https://www\.coldwellbanker\.com/[a-z]{2}/[^/?#]+/[^/?#]+/lid-[A-Za-z0-9]+$');
CREATE OR REPLACE MACRO coldwellbanker_details(p_file) AS TABLE
WITH pages AS (
  SELECT fetched_at, TRY_CAST(nullif(first_text(body, '//script[@id="__NEXT_DATA__"]'), '') AS JSON)->'$.props.pageProps' AS d FROM read_parquet(p_file)
), records AS (
  SELECT fetched_at, d, d->'$.rawPropertyDetails.property' AS p, d->'$.rawPropertyDetails.property.structure' AS s,
         d->'$.rawPropertyDetails.property.characteristics' AS c, d->'$.rawPropertyDetails.mlsDisplayRules' AS rules
  FROM pages
), landed AS (  -- step one: the facts of the home by name, never the agent, the office or the remarks
  SELECT fetched_at, without_contacts({
           'listing_id': p->>'$.listing.listingId', 'mls_number': p->>'$.listing.mlsListingId',
           'place': {'street': CASE WHEN d->>'$.rawPropertyDetails.internal.isAddressWithheld' IS DISTINCT
           FROM 'true' THEN p->>'$.location.address.unparsedAddress' END,
             'zip_code': p->>'$.location.address.postalCode', 'latitude': p->>'$.location.gis.latitude', 'longitude': p->>'$.location.gis.longitude',
             'subdivision': p->>'$.location.area.subdivisionName'},
           'type': p->>'$.propertyType', 'body': s->>'$.bodyType', 'style': s->>'$.architectureStyle', 'year_built': s->>'$.yearBuilt',
           'bedrooms': s->>'$.bedroomsTotal', 'full_baths': s->>'$.bathroomsFull', 'half_baths': s->>'$.bathroomsHalf', 'baths': s->>'$.bathroomsTotalDecimal',
           'sqft': CASE WHEN rules->>'$.globalDoNotDisplaySqFeet' IS DISTINCT FROM 'true' THEN s->>'$.livingArea' END,
           'sqft_all': CASE WHEN rules->>'$.globalDoNotDisplaySqFeet' IS DISTINCT FROM 'true' THEN coalesce(s->>'$.buildingAreaTotal', s->>'$.buildingArea')
           END,
           'lot_sqft': c->>'$.lotSizeSquareFeet', 'lot_acres': c->>'$.lotSizeAcres', 'stories': s->>'$.totalFloorsInBuilding', 'levels': s->>'$.levels',
           'garage_spaces': s->>'$.garageSpaces', 'has_garage': s->>'$.hasGarage', 'parking_spaces': s->>'$.parkingTotal',
           'parking': s->>'$.otherParkingSpaces',
           'basement': s->>'$.basement', 'heating': s->>'$.heating', 'cooling': s->>'$.cooling', 'has_air_conditioning': s->>'$.hasCoolingSystemAc',
           'has_fireplace': s->>'$.hasFireplace', 'fireplace': s->>'$.fireplaceFeatures', 'has_patio': s->>'$.hasPatio', 'has_deck': s->>'$.hasDeck',
           'has_view': c->>'$.hasView', 'has_spa': c->>'$.hasSpa', 'new_construction': s->>'$.propertyCondition.isNewConstruction',
           'more': [{'what': 'Exterior', 'said': s->>'$.exteriorFeatures'}, {'what': 'Lot', 'said': c->>'$.lotFeatures'},
             {'what': 'Kitchen', 'said': s->>'$.rooms.kitchenDesc'}, {'what': 'Bedrooms', 'said': s->>'$.rooms.bedroomDesc'},
             {'what': 'Bathroom', 'said': s->>'$.rooms.bathroomDesc'}, {'what': 'Appliances', 'said': p->>'$.equipment.appliances'},
             {'what': 'Laundry', 'said': c->>'$.laundryFeatures'}, {'what': 'Flooring', 'said': s->>'$.flooring'},
             {'what': 'Amenities', 'said': p->>'$.amenities'},
             {'what': 'Accessibility', 'said': s->>'$.accessibilityFeatures'}, {'what': 'Built of', 'said': s->>'$.constructionMaterials'},
             {'what': 'Roof', 'said': s->>'$.roof'}, {'what': 'Foundation', 'said': s->>'$.foundationDetails'},
             {'what': 'Water', 'said': p->>'$.utilities.waterSource'},
             {'what': 'Sewer', 'said': p->>'$.utilities.sewer'}, {'what': 'Zoning', 'said': p->>'$.tax.zoning'}],
           'hoa': {'fee_usd': p->>'$.hoa.associationFee', 'every': p->>'$.hoa.associationFeeFrequency', 'usd_month': p->>'$.hoa.averageMonthlyPayment'},
           'tax': {'usd': p->>'$.tax.taxAnnualAmount', 'year': p->>'$.tax.taxYear', 'assessed_usd': p->>'$.tax.taxOtherAnnualAssessmentAmount'},
           'schools': {'district': p->>'$.location.school.highSchoolDistrict', 'elementary': p->>'$.location.school.elementarySchool',
             'high': p->>'$.location.school.highSchool',
             'near': list_transform(coalesce(from_json(p->'$.schools[*].school', '["JSON"]'), []), lambda school: {'name': school->>'$.displayName',
               'level': school->>'$.level', 'rating': school->>'$.rating'})},
           'price_usd': p->>'$.listing.price.listPrice', 'price_per_sqft': d->>'$.propertyDetails.about.priceSummary.pricePerSqFt',
           'price_first_usd': CASE WHEN rules->>'$.globalDoNotDisplayPriceHistory' IS DISTINCT FROM 'true'
             AND p->>'$.listing.marketing.internetListingDoNotDisplayHistoricalPrices' IS DISTINCT FROM 'true' THEN p->>'$.listing.price.originalListPrice' END,
           'status': p->>'$.listing.standardStatus', 'foreclosure': p->>'$.listing.contract.specialListingConditions.isForeclosure',
           'short_sale': p->>'$.listing.contract.specialListingConditions.isShortSale',
           -- the page has the date in its data even where the listing service does not let it be shown: then it is not kept
           'listed_at': CASE WHEN rules->>'$.globalDoNotDisplayListingDate' IS DISTINCT FROM 'true' THEN p->>'$.listing.dates.listingContractDate' END,
           'photos': coalesce(from_json(d->'$.propertyDetails.media.images[*].mediaUrl', '["VARCHAR"]'), [])}::JSON) AS facts
  FROM records
), parsed AS (  -- step two: the columns read from it
  SELECT fetched_at, facts, TRY_CAST(facts->>'$.hoa.fee_usd' AS DOUBLE) AS hoa_usd, nullif(lower(facts->>'$.hoa.every'), '') AS hoa_every,
         TRY_CAST(facts->>'$.tax.usd' AS DOUBLE) AS tax_usd, TRY_CAST(facts->>'$.price_usd' AS DOUBLE) AS price_usd,
         TRY_CAST(facts->>'$.price_first_usd' AS DOUBLE) AS price_first_usd, what_each_has([{'what': 'parking', 'said': facts->>'$.parking'},
           {'what': 'fireplace', 'said': facts->>'$.fireplace'}, {'what': 'basement', 'said': facts->>'$.basement'},
           {'what': 'cooling', 'said': facts->>'$.cooling'}, {'what': 'heating', 'said': facts->>'$.heating'},
           {'what': 'style', 'said': facts->>'$.style'}]) AS has, has['cooling'] AS cooling,
         TRY_CAST(facts->>'$.listed_at' AS TIMESTAMPTZ)::DATE AS listed_on, replace(lower(facts->>'$.status'), '_', ' ') AS status
  FROM landed
)
SELECT 'coldwellbanker' AS source, fetched_at AS read_at,
       numbered_street(facts->>'$.place.street') AS address,
       zip5(facts->>'$.place.zip_code') AS zip_code, nullif(TRY_CAST(facts->>'$.place.latitude' AS DOUBLE), 0) AS latitude,
       nullif(TRY_CAST(facts->>'$.place.longitude' AS DOUBLE), 0) AS longitude, nullif(TRY_CAST(facts->>'$.year_built' AS INTEGER), 0) AS year_built,
       nullif(fact_lines(list_concat([
         {'what': 'Garage', 'said': coalesce(spaces(facts->>'$.garage_spaces'), CASE WHEN facts->>'$.has_garage' = 'true' THEN 'Yes' END)},
         {'what': 'Parking', 'said': concat_ws(', ', spaces(facts->>'$.parking_spaces'), has['parking'])},
         {'what': 'Fireplace', 'said': coalesce(has['fireplace'], CASE WHEN facts->>'$.has_fireplace' = 'true' THEN 'Yes' END)},
         {'what': 'Basement', 'said': basement_of(has['basement'])},
         {'what': 'Cooling', 'said': CASE WHEN facts->>'$.has_air_conditioning' = 'true'
         AND NOT coalesce(regexp_matches(cooling, 'air condition|central air', 'i'), false)
           THEN concat_ws(', ', cooling, 'Air conditioning') ELSE cooling END},
         {'what': 'Heating', 'said': has['heating']},
         {'what': 'Outside', 'said': concat_ws(', ', CASE WHEN facts->>'$.has_patio' = 'true' THEN 'Patio' END, CASE WHEN facts->>'$.has_deck' = 'true'
         THEN 'Deck' END,
           CASE WHEN facts->>'$.has_view' = 'true' THEN 'View' END, CASE WHEN facts->>'$.has_spa' = 'true' THEN 'Spa' END)},
         {'what': 'Condition', 'said': CASE WHEN facts->>'$.new_construction' = 'true' THEN 'New construction' END},
         {'what': 'Sale', 'said': concat_ws(', ', CASE WHEN facts->>'$.foreclosure' = 'true' THEN 'Foreclosure' END, CASE WHEN facts->>'$.short_sale' = 'true'
         THEN 'Short sale' END)},
         {'what': 'HOA Fee', 'said': dollars(hoa_usd) || coalesce(' ' || hoa_every, ' (the page does not say how often)')},
         {'what': 'Property Tax', 'said': dollars(tax_usd) || coalesce(' in ' || (facts->>'$.tax.year'), '')},
         {'what': 'Price Reduced', 'said': CASE WHEN price_first_usd > price_usd THEN 'from ' || dollars(price_first_usd) END},
         {'what': 'Style', 'said': has['style']}],
         list_transform(from_json(facts->'$.more', '[{"what":"VARCHAR","said":"VARCHAR"}]'), lambda f: {'what': f.what, 'said': what_it_has(f.said)}))),
         []) AS features,
       -- a studio, or not said
       {'bedrooms': CASE WHEN facts->>'$.type' = 'CONDO' THEN TRY_CAST(facts->>'$.bedrooms' AS DOUBLE) ELSE nullif(TRY_CAST(facts->>'$.bedrooms' AS DOUBLE), 0)
       END,
        'bathrooms': coalesce(TRY_CAST(facts->>'$.full_baths' AS DOUBLE) + coalesce(TRY_CAST(facts->>'$.half_baths' AS DOUBLE), 0) / 2,
          nullif(TRY_CAST(facts->>'$.baths' AS DOUBLE), 0)),
        'sqft': coalesce(nullif(TRY_CAST(facts->>'$.sqft' AS DOUBLE), 0), nullif(TRY_CAST(facts->>'$.sqft_all' AS DOUBLE), 0))::INTEGER,
        'lot_sqft': nullif(round(coalesce(TRY_CAST(facts->>'$.lot_sqft' AS DOUBLE), TRY_CAST(facts->>'$.lot_acres' AS DOUBLE) * 43560)), 0)::INTEGER,
        'property_type': CASE facts->>'$.type' WHEN 'SFR' THEN 'single-family' WHEN 'CONDO' THEN 'condo' WHEN 'TOWNHOUSE' THEN 'townhouse'
          WHEN 'MFR' THEN 'multi-family' WHEN 'MFD' THEN 'manufactured' WHEN 'LAND' THEN 'land' END::VARCHAR,
        'stories': nullif(TRY_CAST(facts->>'$.stories' AS DOUBLE), 0)::INTEGER,
        'garage_spaces': nullif(TRY_CAST(facts->>'$.garage_spaces' AS DOUBLE), 0)::INTEGER,
        'hoa_usd_month': nullif(round(TRY_CAST(facts->>'$.hoa.usd_month' AS DOUBLE)), 0)::INTEGER, 'tax_usd_year': nullif(round(tax_usd), 0)::INTEGER,
        'days_on_market': CASE WHEN status = 'active' THEN fetched_at::DATE - listed_on END::INTEGER, 'listed_on': listed_on,
        'sale_status': CASE WHEN status = 'active' AND facts->>'$.foreclosure' = 'true' THEN 'foreclosure' ELSE status END} AS home,
       facts::VARIANT AS facts
FROM parsed;
