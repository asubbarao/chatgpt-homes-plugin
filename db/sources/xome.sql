-- Xome city page -> homes columns. One row per listing, 48 on the first page.
-- Data: the page's own data stream. It also carries agent names and phones; they are never landed.
-- Its long remarks are read for whether they speak of a share and for a few plain lines (xome_told); the remarks themselves are not kept.
-- What people ask for and no field of the page tells, out of the seller's own words, one sentence at a time. Only what the home has: 'potential
-- ADU', 'could be an in-law suite' and 'room for a guest house' are not one. A 'mother-in-law floor plan' (Florida) is bedrooms on both sides of the
-- house. 'Sold as-is' is a condition of the sale and says nothing of the work a home needs: 55 of 851 say it (2026-12-30), renovated ones among them.
-- the patterns stay constants: out of a list they are built for every sentence, 60 times slower
CREATE OR REPLACE MACRO xome_told(words) AS list_transform([string_split_regex(words, '[.!?;•\n]+')], lambda sentences: [line FOR line IN [
  CASE WHEN len([s FOR s IN sentences IF regexp_matches(s, '(?i)\bin[- ]?law (suite|apartment|quarters|unit|home|accommodation|cottage)|'
      '\bguest ?(house|cottage)s?\b|\bcasitas?\b|\bgranny (flat|unit)|\baccessory dwelling|\badu\b')
    AND NOT regexp_matches(s,
      '(?i)\b(potential|possib\w*|could|can|may|might|would|(ideal|perfect|great) (for|as)|serve as|add|adding|build|allow\w*|convert\w*|'
      '(room|space|permits?|approved|option\w*) (for|to))\b.*\b(in[- ]?law|guest ?(house|cottage)|casita|granny|accessory dwelling|adu)|'
      '\bor (an? )?(in[- ]?law|adu)\b|/adu\b|\b(suite|house|dwelling|adu)s?\b.{0,40}\b(possib\w*|potential|conversion|fit|verify|upside|allowed|permitted)\b|'
      '\b(no|without|future|zon\w+|plumbed|enough|setup|opportunity|community|hoa|amenit\w+|restaurant|verify)\b|\b(near|close to|\w*plans? for) (the |an? '
      ')?(\w+ )?(in[- ]?law|guest|casita|adu)|'
      '\b(adu|suite|house|casita)s?[- ](ready|eligible|friendly|plans)\b')]) > 0
    THEN 'In-law suite' END,
  CASE WHEN len([s FOR s IN sentences IF regexp_matches(s,
    '(?i)\b(main|first|ground|1st)[ -](floor|level|flr) (primary|master|owner.?s)( (and|bed|suite|retreat|fea\w+)|\W*$)|'
      '\b(main|first|ground|1st)[ -](floor|level|flr),? ((also )?(has|offers|includes|features) )?((the|a|an|your) )?(\w+ )?(primary|master|owner.?s) '
      '(bed|suite|retreat)|'
      '\b(primary|master|owner.?s) ((bed(room)?|suite|retreat|br)s?( (is|are|and guest suites?|\w+ly|located|situated|sits)){0,4} )?on (the )?main\b|'
      '\b(primary|master|owner.?s)( and guest)? (bed(room)?|suite|retreat|br)s?( and [\w ]{1,30}| (is|are|\w+ly|located|situated|sits)){0,4} (on the |on '
      '|\()(main|first|ground|1st)[ -](floor|level|flr)')
    AND NOT regexp_matches(s,
      '(?i)potential|possib|\b(could|can be)\b|\b(no|without an?) (primary|master)|\bprimary living|\b(upstairs|second|upper|2nd)([- ](floor|level|story))? '
      '(primary|master)|'
      '\b(primary|master|owner.?s) (bed(room)?|suite|retreat|br)s?( \w+){0,3} (upstairs|on the (second|upper|2nd|third))')]) > 0
    THEN 'Primary bedroom on the main floor' END,
  CASE WHEN len([s FOR s IN sentences IF regexp_matches(s, '(?i)\bfixer|\bhandyman.?s? (special|dream)|\binvestor.?s? special|\bneeds (some )?work\b|'
      '\btlc (is )?needed|\bwith (some|a little|a bit of) tlc|'
      '\b(needs|needing|in need of|ready for) (\w+ ){0,3}(tlc|rehab|renovations?|repairs?|updating)\b')
    AND NOT regexp_matches(s,
      '(?i)\b(no|not an?|never an?|was an?|(former|once)(ly)?( an?)?) fixer|\bno (more )?tlc|\b(not|never) (needing|in need)|\bneeds (\w+ '
      ')?(no|nothing)\b|\b(garage|shed) (needs|needing|in need|ready)')]) > 0
    THEN 'Fixer-upper' END] IF line IS NOT NULL])[1];

CREATE OR REPLACE MACRO xome_homes(p_file) AS TABLE
WITH pages AS (
  SELECT fetched_at, next_stream(body) AS stream FROM read_parquet(p_file)
), marks AS (  -- a longer text stands apart as '12f:T5a3,' and 0x5a3 bytes of it, and the listing says only "$12f"
  SELECT fetched_at, stream, [string_split(mark, ':T') FOR mark IN regexp_extract_all(stream, '([0-9a-f]+:T[0-9a-f]+),', 1)] AS found,
         [f[1] FOR f IN found] AS names, [TRY_CAST(concat('0x', f[2]) AS INTEGER) FOR f IN found] AS sizes,
         string_split_regex(stream, '[0-9a-f]+:T[0-9a-f]+,')[2:] AS texts
  FROM pages
), long_texts AS (  -- nothing stands between a text and the next name, so 'a 1/8th share12f:T5a3,' gives 'e12f' as the name: the size says whose the e is
  SELECT fetched_at, stream, [{'name': t[1][greatest(coalesce(t[4] - strlen(t[5]), 0), 0) + 1:], 'text': decode(encode(concat(t[3], t[6]))[:t[2]], 'ignore')}
    FOR t IN list_zip(names, sizes, texts, list_prepend(0, sizes), list_prepend('', texts), names[2:])] AS texts
  FROM marks
), listings AS (
  SELECT fetched_at, texts, unnest(from_json(regexp_extract(stream,
    '(?s)"prefetchedTraditionalListings":\{"data":\{[^\[]*"items":(\[.*?\]),"hasPreviousPage"', 1), '["JSON"]')) AS l
  FROM long_texts
), told AS (  -- what the seller writes
  SELECT fetched_at, l, l->>'$.publicRemarks' AS remarks,
         CASE WHEN regexp_full_match(remarks, '\$[0-9a-f]+') THEN list_filter(texts, lambda t: t.name = remarks[2:])[1].text ELSE remarks END AS words
  FROM listings
), landed AS (  -- step one: everything the site says of a listing
  SELECT fetched_at, without_contacts(l) AS facts, is_share(concat_ws(' ', l->>'$.unstructuredAddress', words)) AS share, xome_told(words) AS told
  FROM told
), parsed AS (  -- step two: the columns read from it
  SELECT fetched_at, share, told, facts, facts AS l, regexp_extract(l->>'$.bathroomsText', '(\d+) Full', 1) AS full_baths,
         regexp_extract(l->>'$.bathroomsText', '(\d+) Half', 1) AS half_baths
  FROM landed WHERE l->>'$.mlsStatusName' = 'Active'
    -- The page gives a type only as a number. Compared with Coldwell Banker's words for the same addresses: 1 is any one home,
    -- 2 a business, 3 land, 4 multi-family.
    AND coalesce(l->>'$.listingTypeID', '') NOT IN ('2', '3')
)
SELECT concat('xome:', l->>'$.listingID') AS home_id, 'xome' AS source,
       concat('https://www.xome.com', l->>'$.listingURL') AS source_url, fetched_at, 'for_sale' AS status,
       'unit' AS listing_level, NULL::VARCHAR AS building_name,
       nullif(regexp_extract(l->>'$.unstructuredAddress', '(?i) unit (\S+)$', 1), '') AS unit,
       l->>'$.unstructuredAddress' AS address, l->>'$.city' AS city, l->>'$.stateOrProvinceCode' AS state, l->>'$.zipCode' AS zip_code,
       (l->>'$.latitude')::DOUBLE AS latitude, (l->>'$.longitude')::DOUBLE AS longitude,
       CASE WHEN l->>'$.listingTypeID' = '4' THEN 'multi-family' END AS property_type,
       (l->>'$.numberBedrooms')::DOUBLE AS bedrooms, bedrooms AS bedrooms_max,
       CASE WHEN full_baths <> '' THEN full_baths::DOUBLE + coalesce(TRY_CAST(half_baths AS DOUBLE), 0) / 2 END AS bathrooms, bathrooms AS bathrooms_max,
       nullif((l->>'$.totalAreaLow')::DOUBLE::INTEGER, 0) AS sqft, nullif((l->>'$.totalAreaHigh')::DOUBLE::INTEGER, 0) AS sqft_max,
       NULL::INTEGER AS lot_sqft, NULL::INTEGER AS year_built,
       CASE WHEN NOT share THEN nullif((l->>'$.listPriceHigh')::DOUBLE::INTEGER, 0) END AS price_usd, price_usd AS price_max_usd,
       'list' AS price_kind, NULL::BOOLEAN AS price_includes_fees,
       l->>'$.listingImages[0].filePath' AS photo_url, nullif(list_concat(
         CASE WHEN share THEN ['Price is for a share of the home'] END,
         CASE WHEN l->>'$.changeIndicatorTimeframe' = '7' THEN [listed_lately((l->>'$.isNew')::BOOLEAN)] END, told), []) AS features, facts::VARIANT AS facts
FROM parsed;

CREATE OR REPLACE MACRO xome_total(p_file) AS (
  SELECT TRY_CAST(regexp_extract(body, '\\"totalItems\\":(\d+)', 1) AS INTEGER) FROM read_parquet(p_file));
CREATE OR REPLACE MACRO xome_pages(p_file) AS (
  SELECT TRY_CAST(regexp_extract(body, '\\"totalPages\\":(\d+)', 1) AS INTEGER) FROM read_parquet(p_file));

-- What it can be asked for: a ZIP code, price from and to, bedrooms or more, and type. Its own filter panel makes these
-- addresses, and they gave only such homes on 2026-12-21. Condos and townhouses are one type there. Always asked for homes
-- that are for sale now, so its total counts neither land nor homes under contract.
CREATE OR REPLACE MACRO xome_asks(f) AS
  [site_filters(f.zip_code, f.min_price, f.max_price, CASE WHEN f.min_bedrooms > 0 THEN least(f.min_bedrooms, 5) END, NULL,
    CASE WHEN list_has_all(['condo', 'multi-family', 'single-family', 'townhouse'], f.property_types)
      THEN list_sort(list_distinct(list_concat(f.property_types, CASE WHEN list_has_any(f.property_types, ['condo', 'townhouse']) THEN ['condo', 'townhouse']
        ELSE [] END))) END)];
CREATE OR REPLACE MACRO xome_url(p_town, p_state, p_kind, p_page, f) AS CASE WHEN p_kind = 'sale' THEN
  concat('https://www.xome.com/realestate/', p_state, '/', p_town, '/' || f.zip_code,
    query_string([CASE WHEN f.property_types IS NULL THEN 'homes,multifamily' ELSE array_to_string(list_filter([
        CASE WHEN list_contains(f.property_types, 'single-family') THEN 'house' END, CASE WHEN list_contains(f.property_types, 'condo') THEN 'condo' END,
        CASE WHEN list_contains(f.property_types, 'multi-family') THEN 'multifamily' END], lambda t: t IS NOT NULL), ',') END,
      'status=for-sale', 'price_min=' || f.min_price, 'price_max=' || f.max_price, 'beds=' || f.min_bedrooms, CASE WHEN p_page > 1 THEN concat('page=', p_page)
      END])) END;

-- A home's own page: a home for sale at /realestate/<address>-L<number>, or an auction at /auctions/<address>-<number>. robots.txt
-- allows both. The record is in the page's own Next.js stream, as the answer its script had already fetched.
CREATE OR REPLACE MACRO xome_has_details(p_url) AS
  regexp_matches(p_url, '^https://www\.xome\.com/(realestate/[A-Za-z0-9-]+-L\d+|auctions/[A-Za-z0-9-]+-\d+)$');
-- What the page says under each label, as a map: its facts are [{label, value}], and of two under one label the first counts
CREATE OR REPLACE MACRO xome_said(rows) AS map_from_entries(list_transform(list_filter(list_distinct(list_transform(rows, lambda r: r.label)),
  lambda name: name IS NOT NULL), lambda name: {'k': name, 'v': list_filter(rows, lambda r: r.label = name)[1].value}));
CREATE OR REPLACE MACRO xome_details(p_file) AS TABLE
WITH pages AS (
  SELECT fetched_at, TRY_CAST(nullif(regexp_extract(next_stream(body), '"state":\{"data":(\{"(?:raw|data)":\{.*?),"dataUpdateCount":', 1), '') AS JSON) AS d
  FROM read_parquet(p_file)
), records AS (  -- a home for sale has `raw`, an auction `data`
  SELECT fetched_at, d->'$.raw' AS r, d->'$.data' AS a, xome_said(told) AS l
  FROM (SELECT *, list_concat(
      coalesce(from_json(d->'$.raw.essessentialsFacts', '[{"label":"VARCHAR","value":"VARCHAR"}]'), []),
      coalesce(from_json(d->'$.raw.interior', '[{"label":"VARCHAR","value":"VARCHAR"}]'), []),
      coalesce(from_json(d->'$.raw.exterior', '[{"label":"VARCHAR","value":"VARCHAR"}]'), []),
      coalesce(from_json(d->'$.raw.detailedRoomInformation', '[{"label":"VARCHAR","value":"VARCHAR"}]'), []),
      coalesce(from_json(d->'$.raw.schoolInformation', '[{"label":"VARCHAR","value":"VARCHAR"}]'), []),
      coalesce(from_json(d->'$.raw.financialConsiderations', '[{"label":"VARCHAR","value":"VARCHAR"}]'), []),
      coalesce(from_json(d->'$.data.propertyDetailWidgetInfo.basicDetails', '[{"label":"VARCHAR","value":"VARCHAR"}]'), []),
      coalesce(from_json(d->'$.data.propertyDetailWidgetInfo.interiorFeatures', '[{"label":"VARCHAR","value":"VARCHAR"}]'), []),
      coalesce(from_json(d->'$.data.propertyDetailWidgetInfo.exteriorLotFeatures', '[{"label":"VARCHAR","value":"VARCHAR"}]'), [])) AS told FROM pages)
), landed AS (  -- step one: the facts of the home by name, never the agent, the trustee of a foreclosure or the description
  SELECT fetched_at, without_contacts({
           'listing_id': coalesce(r->>'$.listingID', a->>'$.listingKey'), 'mls_number': l['MLS #'],
           'place': {'street': coalesce(r->>'$.unstructuredAddress', a->>'$.unstructuredAddress'), 'unit': l['Units #'],
             'zip_code': coalesce(r->>'$.postalCode', a->>'$.postalCode'), 'latitude': coalesce(r->>'$.latitude', a->>'$.latitude'),
             'longitude': coalesce(r->>'$.longitude', a->>'$.longitude'), 'subdivision': l['Subdivision'], 'county': l['County']},
           'type': coalesce(l['Residence'], l['Property Type']), 'year_built': coalesce(l['Year Built'], a->>'$.yearBuilt'),
           'bedrooms': coalesce(r->>'$.numberBedrooms', a->>'$.bedroomsTotal'),
           'baths': coalesce(l['Bathrooms'], a->>'$.bathroomsTotal'),  -- '1 Full/1 Half', '2 Full/ Half', ' Full/ Half'
           'sqft': CASE WHEN r IS NULL THEN a->>'$.buildingAreaTotal' WHEN r->>'$.showTotalArea' = 'true' THEN r->>'$.totalAreaLow' END,
           'sqft_levels': l['Square Footage'], 'lot_acres': l['Lot'], 'lot_dimensions': l['Lot Dimensions'],
           'stories': l['Stories'], 'garage_spaces': coalesce(l['Garage'], a->>'$.garageSpaces'),
           'pool': {'said': l['Pool'], 'kind': l['Pool Description']}, 'fireplace': l['Fireplaces'],
           'basement': l['Basement'], 'heating': l['Heating'], 'cooling': l['Cooling'],
           'waterfront': l['Water Front Type'], 'parking': l['Parking'], 'grounds': l['General'],
           'more': list_transform([{'what': 'Interior', 'label': 'Additional Interior Features'}, {'what': 'Appliances', 'label': 'Appliances'},
             {'what': 'Flooring', 'label': 'Flooring'}, {'what': 'Kitchen', 'label': 'Kitchen'}, {'what': 'Bathroom', 'label': 'Bath Description'},
             {'what': 'Rooms', 'label': 'Rooms'}, {'what': 'Laundry', 'label': 'Laundry'}, {'what': 'Windows and Doors', 'label': 'Doors/Windows'},
             {'what': 'Security', 'label': 'Security'}, {'what': 'Patio or Porch', 'label': 'Patio'}, {'what': 'Fence', 'label': 'Fence'},
             {'what': 'Exterior', 'label': 'Additional Exterior/Lot Features'}, {'what': 'View', 'label': 'Lot View'},
             {'what': 'Sprinklers', 'label': 'Sprinkler'}, {'what': 'Built of', 'label': 'Exterior'}, {'what': 'Roof', 'label': 'Roof'},
             {'what': 'Sewer', 'label': 'Sewer'}, {'what': 'Zoning', 'label': 'Zoning'}, {'what': 'Occupancy', 'label': 'Occupancy Status'}],
             lambda f: {'what': f.what, 'said': l[f.label]}),
           'hoa': {'fee_usd': l['HOA'], 'every': r->>'$.associationFeeFrequency'},
           'tax': {'usd': l['Tax Amount'], 'year': l['Tax Year']},
           'schools': {'district': l['District'], 'elementary': l['Elementary'], 'middle': l['Middle'],
             'high': l['High']},
           'price_usd': r->>'$.listPriceLow', 'price_before_usd': CASE WHEN r->>'$.showPriceChanges' = 'true' THEN r->>'$.previousPrice' END,
           'status': coalesce(r->>'$.mlsStatusName2', a->>'$.auctionListingStatus'),
           -- the page has the date in its data even where the listing service does not let it be shown: then it is not kept
           'listed_at': CASE WHEN r->>'$.showDaysOnMarket' = 'true' THEN r->>'$.listDateDtm' END,
           'days_on_market': CASE WHEN r->>'$.showDaysOnMarket' = 'true' THEN r->>'$.daysOnMarket' END,
           'open_house': CASE WHEN r->>'$.openHouseStartDtmUtc' > '2000' THEN {'from_utc': r->>'$.openHouseStartDtmUtc', 'to_utc': r->>'$.openHouseStopDtmUtc'}
           END,
           'auction': CASE WHEN a IS NOT NULL THEN {'kind': a->>'$.auctionSaleTransactionTypeDisplayString', 'event': a->>'$.auctionInfo.eventName',
             'starts_at': a->>'$.auctionInfo.auctionStartDate', 'ends_at': a->>'$.auctionInfo.auctionEndDate',
             'place': a->>'$.auctionInfo.liveAuctionLocationName', 'bid': a->>'$.auctionInfo.bidAmount', 'bid_kind': trim(a->>'$.auctionInfo.bidType'),
             'reserve': a->>'$.auctionInfo.reserve', 'cash_only': a->>'$.isCashPurchase'} END,
           'photos': coalesce(from_json(r->'$.listingImages[*].filePath', '["VARCHAR"]'), from_json(a->'$.photos', '["VARCHAR"]'), [])}::JSON) AS facts
  FROM records
), parsed AS (  -- step two: the columns read from it
  SELECT fetched_at, facts, regexp_extract(facts->>'$.baths', '^\s*(\d+)', 1) AS full_baths, regexp_extract(facts->>'$.baths', '(\d+) Half', 1) AS half_baths,
         TRY_CAST(facts->>'$.hoa.fee_usd' AS DOUBLE) AS hoa_usd, lower(facts->>'$.hoa.every') AS hoa_every,
         TRY_CAST(regexp_replace(facts->>'$.tax.usd', '[^0-9.]', '', 'g') AS DOUBLE)::INTEGER AS tax_usd,
         TRY_CAST(facts->>'$.price_usd' AS DOUBLE) AS price_usd, TRY_CAST(facts->>'$.price_before_usd' AS DOUBLE) AS price_before_usd,
         TRY_CAST(facts->>'$.auction.starts_at' AS TIMESTAMPTZ) AS auction_at, facts->>'$.auction.kind' AS auction_kind,
         concat_ws(', ', facts->>'$.pool.said', facts->>'$.pool.kind') AS pool, lower(facts->>'$.type') AS type,
         what_each_has([{'what': 'parking', 'said': facts->>'$.parking'}, {'what': 'pool', 'said': pool}, {'what': 'fireplace', 'said': facts->>'$.fireplace'},
           {'what': 'basement', 'said': facts->>'$.basement'}, {'what': 'waterfront', 'said': facts->>'$.waterfront'},
           {'what': 'cooling', 'said': facts->>'$.cooling'}, {'what': 'heating', 'said': facts->>'$.heating'},
           {'what': 'grounds', 'said': facts->>'$.grounds'}]) AS has
  FROM landed
)
SELECT 'xome' AS source, fetched_at AS read_at, numbered_street(facts->>'$.place.street') AS address,
       zip5(facts->>'$.place.zip_code') AS zip_code, nullif(TRY_CAST(facts->>'$.place.latitude' AS DOUBLE), 0) AS latitude,
       nullif(TRY_CAST(facts->>'$.place.longitude' AS DOUBLE), 0) AS longitude, nullif(TRY_CAST(facts->>'$.year_built' AS INTEGER), 0) AS year_built,
       nullif(fact_lines(list_concat([
         {'what': 'Garage', 'said': spaces(facts->>'$.garage_spaces')}, {'what': 'Parking', 'said': has['parking']},
         -- 'Pool, Private, No Pool' says both: then it is not known
         {'what': 'Pool', 'said': CASE WHEN NOT regexp_matches(pool, '\bno\b|\bnone\b', 'i') THEN has['pool'] END},
         {'what': 'Fireplace', 'said': CASE WHEN NOT contains(lower(facts->>'$.fireplace'), 'no fireplace') THEN has['fireplace'] END},
         {'what': 'Basement', 'said': basement_of(has['basement'])}, {'what': 'Waterfront', 'said': has['waterfront']},
         {'what': 'Cooling', 'said': has['cooling']}, {'what': 'Heating', 'said': has['heating']},
         {'what': 'Outside', 'said': has['grounds']},
         {'what': 'HOA Fee', 'said': dollars(hoa_usd) || coalesce(' ' || hoa_every, ' (the page does not say how often)')},
         {'what': 'Property Tax', 'said': dollars(tax_usd) || coalesce(' in ' || (facts->>'$.tax.year'), '')},
         {'what': 'Price Reduced', 'said': CASE WHEN price_before_usd > price_usd THEN 'from ' || dollars(price_before_usd) END},
         {'what': 'Auction', 'said': concat_ws(', ', auction_kind, strftime(auction_at AT TIME ZONE 'UTC', '%-d %B %Y'))},
         {'what': 'Open House', 'said': strftime(TRY_CAST(facts->>'$.open_house.from_utc' AS TIMESTAMP), '%-d %B %Y')}],
         list_transform(from_json(facts->'$.more', '[{"what":"VARCHAR","said":"VARCHAR"}]'), lambda f: {'what': f.what, 'said': what_it_has(f.said)}))),
         []) AS features,
       {'bedrooms': nullif(TRY_CAST(facts->>'$.bedrooms' AS DOUBLE), 0),  -- 0 is what an auction or a duplex has when nobody filled it in
        'bathrooms': CASE WHEN full_baths <> '' THEN full_baths::DOUBLE + coalesce(TRY_CAST(half_baths AS DOUBLE), 0) / 2 END,
        'sqft': nullif(TRY_CAST(replace(facts->>'$.sqft', ',', '') AS DOUBLE), 0)::INTEGER,
        'lot_sqft': nullif(round(TRY_CAST(facts->>'$.lot_acres' AS DOUBLE) * 43560), 0)::INTEGER,
        -- Xome calls some condos single family: a numbered unit is not one, and the page does not say what it is
        'property_type': CASE WHEN type = 'land' THEN 'land' WHEN contains(type, 'condo') THEN 'condo' WHEN contains(type, 'town') THEN 'townhouse'
          WHEN contains(type, 'plex') THEN 'multi-family' WHEN contains(type, 'multi') THEN 'multi-family'
          WHEN contains(type, 'manufactured') THEN 'manufactured' WHEN contains(type, 'mobile') THEN 'manufactured'
          WHEN type = 'single family' AND facts->>'$.place.unit' IS NULL THEN 'single-family' END::VARCHAR,
        'stories': nullif(TRY_CAST(facts->>'$.stories' AS DOUBLE), 0)::INTEGER,
        'garage_spaces': nullif(TRY_CAST(facts->>'$.garage_spaces' AS DOUBLE), 0)::INTEGER,
        'hoa_usd_month': round(hoa_usd / CASE WHEN starts_with(hoa_every, 'month') THEN 1 WHEN starts_with(hoa_every, 'quarter') THEN 3
          WHEN starts_with(hoa_every, 'semi') THEN 6 WHEN left(hoa_every, 4) IN ('annu', 'year') THEN 12 END)::INTEGER,
        'tax_usd_year': nullif(tax_usd, 0), 'days_on_market': TRY_CAST(facts->>'$.days_on_market' AS INTEGER),
        'listed_on': TRY_CAST(facts->>'$.listed_at' AS TIMESTAMP)::DATE,
        'sale_status': CASE WHEN coalesce(facts->>'$.auction.kind', auction_at::VARCHAR) IS NOT NULL THEN 'auction' ELSE lower(facts->>'$.status') END} AS home,
       facts::VARIANT AS facts
FROM parsed;
