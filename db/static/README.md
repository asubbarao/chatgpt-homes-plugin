# The static layer

What is around a home does not change between searches: a home next to a school stays next to it. So this is built once,
from public data, and shipped with the plugin. No listing site is ever asked what is nearby.

## How it is made

Many sources, one dataset, one transformation. `4_build.sql` puts every source into the same columns, unions them, finds
the state and ZIP code of each row, measures what each area is like, and writes one table.

```mermaid
flowchart LR
  A["Census: ZIP codes, cities, neighborhoods, districts,<br/>homes, income, rent, commute"] --> B
  C["Dept. of Education: schools, students, colleges"] --> B
  D["US DOT, FAA: transit, Amtrak, airports"] --> B
  E["USDA: groceries. HIFLD: hospitals"] --> B
  F["FEMA, EPA, NOAA, FBI: flood zones, hazards,<br/>walkability, Superfund, weather, crime"] --> B
  H["FHFA, Treasury, OpenEI, DOE, NPS, NHTSA: price trends,<br/>insurance, power, chargers, historic places, crashes"] --> B
  G["Overture Maps: parks, restaurants, shops,<br/>highways, railways, lakes, beaches, addresses"] --> B
  B["4_build.sql<br/>same columns, UNION ALL BY NAME,<br/>drop duplicates, locate, measure"] --> U["static_us<br/>one table"]
  U --> P["ask/places<br/>every place with a pin"]
  U --> O["us/outlines, us/areas<br/>what else a search asks"]
  U --> W["build/areas<br/>all that is known of areas; not on the server"]
```

What an area is like is measured on small dots, one for each Census block group, and averaged by how many people live at
each, so empty land counts for nothing. Distances of an area are from where its people live.

## What it can answer

`questions.sql` asks it 92 things people want to know about a place, with no home and no listing site involved, and
compares each answer with something known to be true. It answers 86:

| About | For example |
|---|---|
| Schools | Which ZIP codes around Austin are within a mile of a public high school with 1,000 or more students? |
| Getting around | Which Chicago neighborhoods are a 15 minute walk from both a train and a supermarket? |
| Risk and quiet | Which Houston ZIP codes have under 2 percent of their buildings in a flood zone? |
| Money | Where is rent under 1,300 dollars in a place where one can walk to most things? |
| Safety | Which cities of 100,000 or more report the least violent crime? |
| Close by | Which Denver neighborhoods have a dog park, a park and a vet within a mile? |
| Outdoors and weather | Where are winters mild and summers not hot? |
| What it costs | Where did home prices rise by half in five years, with a middle home still under 250,000 dollars? |
| Everything at once | No state income tax, good schools, homes under 400,000, little flood risk, a hospital within 5 miles? |

It cannot answer six, and they stay in the file so that nobody claims it can: this year's school test results (the open ones
are of 2018-19; newer collections, Stanford's and Zelma's, may not be used in a product), which school an address is assigned to (there is no current
national file), how long the drive is at rush hour, how loud it is in decibels (the government's noise map refuses scripts), how much crime one street has
(police report by city or county), and what an owners' association charges.

It says nothing about who lives in an area by race, religion, age or family, and has no places of worship. Homes are not
to be chosen by that.

## Ask it

ChatGPT writes its own SQL over the map with the tool `query_places`. For that, `5_derive.sql` turns the one dataset into a few
flat tables with the work already done, and `ask.sql` opens them:

| Table | One row per | For |
|---|---|---|
| `neighborhoods` | neighborhood with an everyday name, such as Capitol Hill | its city, the ZIP codes it stands in, whether its outline is known, and `area_id`: its row in `areas` |
| `areas` | neighborhood (Census tract), neighborhood by name, ZIP code, city, county, metro area, school district, state | what a place is like, added up at each level: every fact, distance and count in a column; `tags` such as `walkable`, `near_beach`, `good_schools`; and lists of what is around: `within_half_mile`, `within_1_mile`, `within_3_miles`, `within_5_miles`, `chains_within_5_miles`, `kitchens_within_3_miles` |
| `nearby` | ZIP code and kind of place | the nearest five by name, and how many within 1, 3, 5 and 10 miles |
| `places` | place | every school, station, restaurant, park and so on, with `tags` such as `top_results`, `subway`, `emergency_room`, `thai` |
| `ranks` | area and number | its place in the state and in the country, 0 to 100 |
| `ranges` | number, kind of area and state | lowest, middle and highest, to know what is cheap or cold there |
| `drive_times` | pair of ZIP codes up to 90 minutes apart | minutes by car, without traffic; from a ZIP code to itself an estimate, half of the mean time to its three nearest others |
| `alike` | ZIP code and one like it | "a place like this, but cheaper" |
| `tags`, `dictionary` | tag; column | what each means |

Several wishes at once are lists, and never an `OR`: `list_has_all(within_1_mile, ['park', 'library'])` for both,
`list_has_any(tags, ['near_beach', 'near_lake'])` for either, `NOT list_has_any(within_half_mile, ['highway', 'railway'])` for neither.

The tool runs one `SELECT` at a time in a database of its own that can open nothing but `data/ask`: no homes, no files, no
network. Household income and college share are not in these tables: homes are not to be chosen by who lives around them.

## Read it

`.read db/addresses.sql`, then `.read db/static/read.sql`, which is what the running plugin reads: `static_points`, `static_zips`, `static_city_zips`
and `static_named_neighborhoods`. `.read db/static/whole.sql` after it opens the rest of the table below, shapes and distances too. Neither needs an
extension or the network. How the files are laid out and why: [map-size.md](../../docs/evaluation/map-size.md). `static_us` is the
dataset. Its `kind` says what a row is, and columns that don't apply to a kind are `NULL`. The rest are views on it:

| View | One row per | Columns |
|---|---|---|
| `static_us` | anything below | all of them |
| `static_points` | place to be near | `state`, `x`, `y` (the map tile, as `tile_x` and `tile_y` in `db/4_map.sql`), `kind`, `name`, `detail`, `latitude`, `longitude`, `outline`, `zip_code`, `source`, and for schools the columns of the next row |
| `static_schools` | school | `name`, `level`, `low_grade`, `high_grade`, `students`, `students_per_teacher`, `run_by` (its district), `test_rank`, `reading_percent`, `math_percent` (2018-19), `graduation_percent` (2019-20), `public`, `charter`, and where it is |
| `static_areas` | neighborhood (Census tract), ZIP code, city, town, county, metro area, school district, state, the country | every fact about what it is like, one column each; see below |
| `static_named_neighborhoods`, `neighborhoods_called('Capitol Hill', 'WA', NULL)` | neighborhood with an everyday name | `name`, `also_called`, `city`, `parts` (New York, Queens), `zip_codes` (most of it first), `outline` (false: only its middle is known, so a circle of half a mile, or a mile for a big part of a city), `shape` |
| `static_zips` | ZIP code | `zip_code`, `state`, `post_city` (on an envelope), `place` (on the map), `county`, `latitude`, `longitude` (where its people live, not the middle of its land), `land_sq_miles`, `addresses`, `homes`, how many schools, parks, groceries and so on it has, the nearest station, hospital and airport, and the facts of `static_areas` in groups: `living`, `crime`, `risk`, `climate`, `market`, `school_rank`, `getting_around`, `miles_to`, `within_mile` |
| `static_city_zips` | ZIP code of a city | `state`, `city` (as `city_key` spells it), `rank`, `zip_code`, `turn` |
| `static_zip_shapes` | ZIP code | `zip_code`, `state`, `shape` |
| `static_places` | city, town or CDP | `place_id`, `city`, `city_key`, `state`, `latitude`, `longitude`, `homes`, `shape` |

What `static_areas` knows. `NULL` always means not known, never none.

| Columns | Meaning |
|---|---|
| `people`, `homes`, `owned_share`, `homes_for_rent`, `homes_for_sale` | counts; shares go from 0 to 1 |
| `household_income`, `home_value`, `rent`, `property_tax` | medians in dollars; income and tax a year, rent a month with utilities. The survey stops counting at 250,001, 2,000,001, 3,501 and 10,001 |
| `tax_rate`, `rent_to_price` | property tax, and a year of rent, as a share of the home's worth |
| `college_share`, `commute_minutes`, `transit_share`, `walk_share`, `home_office_share` | adults with a bachelor's degree; the average way to work, and how it is made |
| `year_built`, `detached_share`, `townhouse_share`, `apartment_share` | the middle home's year; apartments are in buildings of five or more |
| `violent_crime`, `property_crime`, `crime_reported_by` | reported to the police in a year for 1,000 people, and by which police |
| `walkability` | 1 to 20, the EPA's index; above 15.25 is most walkable |
| `jobs_by_car`, `jobs_by_transit` | jobs within 45 minutes |
| `in_flood_zone` | share of buildings in a zone with a chance of flood of one in a hundred a year |
| `flood_risk`, `coastal_flood_risk`, `wildfire_risk`, `hurricane_risk`, `tornado_risk`, `earthquake_risk`, `heat_risk`, `winter_storm_risk`, `hail_risk` | 90 means a worse expected loss than in 90 of 100 neighborhoods |
| `rent_1_bedroom` to `rent_3_bedrooms`, `three_bedroom_share`, `wired_internet_share` | middle rents by size; shares of homes |
| `home_insurance`, `electricity_bill` | what the middle home pays, a year and a month, worked out from bands; counted up to 4,000 and 250 |
| `insurance_not_renewed`, `power_price` | share of policies insurers dropped in a year (2020 to 2022); cents a kilowatt hour |
| `price_change_1_year`, `_5_years`, `_10_years` | how prices of the same homes, sold again, went; 0.05 is five percent |
| `new_homes_per_1000` | homes the county allowed to be built in 2025, for each 1,000 it has |
| `income_tax_per_person`, `sales_tax_per_person` | what the state collects in a year; 0 is no such tax. Not rates |
| `school_rank` | how the five nearest public schools did in the state tests of 2018-19, 0 to 100 within the state |
| `fine_particles`, `radon_zone`, `disasters` | PM2.5 in 2022; the EPA's zone, 1 the highest; disasters declared for the county in ten years |
| `days_above_90`, `nights_below_32`, `snowy_days`, `heating_degree_days`, `cooling_degree_days`, `summer_dew_point`, `clear_sky_percent` | a usual year |
| `winter_low`, `summer_high`, `rain_inches`, `snow_inches` | an average winter night, summer day and year |
| `school_district`, `students`, `students_per_teacher` | the district most of its people live in; the last two for school districts |
| `miles_to.<kind>`, `within_mile.<kind>` | miles to the nearest, and how many within a mile, from where the people of a neighborhood or ZIP code live; for a city or anything larger the middle of its neighborhoods |

`.read db/static/at.sql` adds `area_at(30.2649, -97.7475)`: the neighborhood, ZIP code, city, school district and county a
spot is in, each with all of the above. It needs the `spatial` extension. `FROM flood_zone_at(25.7805, -80.1310)` needs none.

`.read db/static/semantic.sql` adds the semantic layer: named dimensions and metrics over areas and places, so a question
becomes a choice of names (`typical_rent` by `name` where `kind = 'city'`) and not SQL over nested columns. It needs the
community extension `semantic_views`; the plugin runs without it.

`FROM expected_homes('Austin', 'TX', NULL)` says how many homes there should be: `total`, `owned`, `rented`, and the empty
ones that were `for_rent` or `for_sale`. It takes a city, a ZIP code, a state, or nothing for the whole country. A search
can hold its result against it: 37 homes for a city of 480,000 means something went wrong.

`FROM nearest_places(30.2672, -97.7431, ['park', 'school'], 2)` gives the nearest of each kind within two miles. For many
homes, join `static_points` on `x` and `y` for a home's tile and the eight around it. Do not filter by `state`: the
nearest school may be across the line.

Kinds of places: `school`, `college`, `daycare`, `library`, `grocery`, `small_grocery`, `farmers_market`, `pharmacy`,
`hospital`, `emergency_room`, `urgent_care`, `veterinarian`, `restaurant` (`detail` is the kitchen: `ethiopian`), `coffee_shop`,
`bar`, `movie_theater`, `museum`, `live_venue`, `gym`, `swimming_pool`, `community_center`, `golf_course`, `ski_resort`,
`marina`, `hiking_trail`, `hardware_store`, `post_office`, `fire_station`, `police_station`, `park`, `nature_reserve`,
`playground`, `dog_park`, `train_station`, `bus_stop`, `ferry_terminal`, `airport` (only those with airline flights),
`superfund_site`, `ev_charger`, `historic_place`, `historic_district`, `fatal_crash` (2022 to 2024).

Set apart, so that they are not taken for what they are not: `special_school` (juvenile detention, special education and
alternative schools; `school` is the ordinary ones) and `lake_beach` (a beach with no sea within about a mile; `beach` is on the sea).

Lines and edges have `outline = true` and no pin: `highway`, `main_road`, `railway`, `lake`, `ocean`, `beach`, `lake_beach`, `flood_zone`
(one row for each 100 metre square with buildings), and the edges of parks and nature reserves. The nearest row is then the
distance to the park and not to its middle. Leave them in to measure, take them out to count or to draw pins. They are
most of the rows, so always filter `static_points` by `kind`.

## Rebuild it

`python3 deploy/refresh_map.py` runs all of this and stops at the first thing that is off; GitHub does so once a month
(`.github/workflows/map.yml`). By hand, from the repo folder. It starts from nothing: every file it reads is downloaded by step 1 or read over the network. Step 3
takes Overture's newest release, and the crimes are of the year in the FBI's title. The other years stand in step 1.

```bash
bash db/static/1_download.sh                      # about 6 GB into data/static/raw
duckdb -bail -c ".read db/static/2_land.sql"      # what step 4 reads of every file, as Parquet, into data/static/landed
duckdb -bail -c ".read db/static/3_overture.sql"  # the US part of Overture Maps, the same way
duckdb -bail -c ".read db/static/4_build.sql"     # the transformation: all of it into one dataset
duckdb -bail -c ".read db/static/5_derive.sql"    # the tables ChatGPT asks
duckdb -bail -c ".read db/static/check.sql"       # stops if anything is off
```

The first three steps take a while on a home connection (Overture is read over the network); the transformation takes
about eight minutes and 6 GB or more. Then run `duckdb < db/static/questions.sql` to see which questions pass. Keys such as `city_key` are
stored, so a change to that macro in `db/addresses.sql` needs step 4 again.

## What the build takes

Measured on 2026-12-23 with every statement profiled, on a machine with 4 cores and 15 GB. Step 3 read the real Overture
release in 7 minutes within 6 GB and gave the eight landed files again, row for row. Step 4:

| | before | after |
|---|---|---|
| rows that pass through its plans | 7.3 billion | 4.3 billion |
| temp files at the worst moment | 44 GB, and the last write failed | 10 GB, only while the output is sorted for writing |
| smallest memory it was run in | 11 GB (failed) | 6 GB |
| seconds | 645 | 462 |

The statements that changed most (before the later mends to weather and the medians):

| table | rows inside, before | after | memory used MB, before | after | temp files on disk MB, before | after | seconds, before | after |
|---|---|---|---|---|---|---|---|---|
| found_3 (third round of the nearest search) | 1,928,760,771 | 217,374,085 | 11,001 | 6,327 | 42,033 | 0 | 107 | 27 |
| weather | 1,216,219,271 | 86,465,976 | 11,024 | 6,124 | 25,151 | 0 | 133 | 13 |
| dot_areas | 535,244,962 | 535,244,965 | 11,000 | 7,252 | 1,489 | 0 | 99 | 110 |
| measured (one row per dot and area, 47 columns) | 434,387,030 | gone | 11,001 | gone | 37,825 | gone | 32 | gone |
| the last write, now sorted and straight from the query | 0 | 404,656,511 | 0 (failed) | 11,015 | 0 | 9,634 | 2 | 80 |
| us (the output, stored before it was written) | 361,341,990 | gone | 11,004 | gone | 44,210 | gone | 30 | gone |
| likeness | 325,928,461 | 157,159,547 | 11,001 | 6,947 | 42,085 | 0 | 42 | 4 |
| found_4 (a fourth round took its far cases) | gone | 227,666,478 | gone | 6,122 | gone | 0 | gone | 42 |
| each_near, added up over areas | 105,405,155 | 108,956,335 | 11,033 | 11,033 | 42,796 | 260 | 9 | 7 |

What was wrong: a table with one row per dot and area and 47 columns (108 million rows) where a sum per area was wanted;
weather unnested to nine rows per place and station; a nearest search whose third round looked 60 miles for what a 20 mile
round finds; `median()` over 2.4 million groups, which keeps every value in memory and cannot go to disk; temp tables
kept to the end; and the output stored as a table before it was written.

Two builds, one with 11 GB and 4 threads and one with 6 GB and 8 threads, give the same 10,833,168 rows for every place.
Of 167,000 areas about a hundred differ by one in the last digit of a rounded number, because sums of decimals added in
another order differ in the last bit. Where two rows were equally good the first one met used to win; now a fixed one does.

## Which DuckDB extensions, and why

The whole list of community extensions was read on 2026-12-22. The plugin needs none of these to read the dataset.

| Extension | From | What it does here |
|---|---|---|
| `spatial` | core | Reads the shapefiles and GeoPackages, finds the ZIP code, neighborhood, city and school district of each point, draws the edges of parks, lakes and highways, simplifies outlines |
| `httpfs` | core | Reads only the US part of Overture's files, over the network |
| `excel` | core | Reads the FBI's and the FAA's spreadsheets |
| `opendata` | community | Hospitals, Amtrak stations and airports, ready-made from US government services |
| `rapidfuzz` | query.farm | Finds one library or pharmacy listed under two names |
| `us_address_standardizer` | community | `standard_address(...)` in `standardize.sql`: '304 W 92nd St UNIT 6R' and '304 West 92nd Street #6R' come out the same |
| `semantic_views` | community | The semantic layer in `semantic.sql` |

Tried and left out: `gridpin_ext` finds the location of an address without a network (6 of 10 test addresses to the exact
house, one wrong road that it flagged as weak), but needs a 1.45 GB file next to the plugin. Looked at and not needed: `h3` and `a5` (the map tiles
do that job), `overture` and `osmium` (`httpfs` reads the same data), `gtfs` (the National Transit Map has the feeds already
joined), `geosilo` (smaller outlines, but then the plugin would need it to read them), `splink_udfs` (`rapidfuzz` covers it).
`raster` would read the
government's noise map if it could be downloaded.

## Where it comes from

| Source | Gives | Terms |
|---|---|---|
| US Census Bureau, American Community Survey 2020-2024 | how many homes, rented, owned, for rent, for sale; income, home value, rent, property tax, commute, age and type of homes | Public domain |
| US Census Bureau, 2020 centres of population, 2024 tracts, 2025 school districts | where people live, neighborhoods, districts | Public domain |
| FEMA, National Risk Index 1.20 and National Flood Hazard Layer (as one file by the Boettiger lab, UC Berkeley) | hazards, flood zones | Public domain |
| EPA, Smart Location Database 3 (2021) and Superfund National Priorities List | walkability, jobs in reach, Superfund sites | Public domain |
| FBI, Crime in the Nation, tables 8 and 10 | crimes reported by city and county police | Public domain |
| NOAA, climate normals 1991-2020 | weather | Public domain |
| FAA, passengers by airport 2025; US DOT airports | airports with airline flights | Public domain |
| HIFLD Open, August 2025 | hospitals | Public domain |
| US Census Bureau, 2020 ZCTAs, 2025 places and counties, 2026 Gazetteer | ZIP code areas, places, counties | Public domain |
| National Center for Education Statistics, 2025-26 (private schools 2023-24) | schools, grades, students, teachers, colleges | Public domain |
| US DOT National Transit Map, September 2026 | stops, stations, train and ferry lines; Amtrak stations | Public domain |
| USDA SNAP Retailer Locator, December 2026 | groceries | Public domain |
| Federal Housing Finance Agency, house price indexes by ZIP code and tract | price changes | Public domain |
| US Treasury, homeowners insurance 2018-2022 | policies not renewed | Public domain |
| OpenEI, utility rates by ZIP code 2024 | price of power | CC BY 4.0. Credit: OpenEI, National Laboratory of the Rockies |
| CDC, modelled fine particles 2022; EPA, radon zones (1993) | air, radon | Public domain |
| Department of Energy, alternative fuel stations | public car chargers | Public domain |
| National Park Service, National Register of Historic Places | historic places and districts | Public domain |
| NHTSA, FARS 2022-2024 | fatal crashes | Public domain |
| OpenFEMA, disaster declarations | disasters by county | Public domain. This product uses the Federal Emergency Management Agency's OpenFEMA API, but is not endorsed by FEMA |
| US Census Bureau, metro areas 2023, building permits 2025 and state tax collections 2025 | new homes, state taxes | Public domain |
| US Department of Education, EDFacts 2018-19 and 2019-20, through the Urban Institute's Education Data Portal | school test results, graduation | ODC-By 1.0. Credit: Education Data Portal, Urban Institute |
| HUD, small area fair market rents, fiscal 2026 | fair rents by bedrooms | Public domain |
| Federal Housing Finance Agency, conforming loan limits 2027 | largest ordinary mortgage | Public domain |
| Federal Railroad Administration, crossing inventory | railway crossings, trains a day, quiet zones | Public domain |
| USDA Rural Development, ineligible areas | where its no-down-payment loans are given | Public domain |
| Centers for Medicare & Medicaid Services, hospital ratings | stars in a hospital's `detail` | Public domain |
| OpenTimes 2024 (Dan Snow, from OpenStreetMap; credit required) | drive times between ZIP codes | MIT; roads ODbL |
| Overture Maps, newest release (2026-12-16 here), places and addresses | restaurants, shops, gyms, daycare and the other places not named above; addresses per ZIP code | CDLA Permissive 2.0 and the address sources' own terms. Credit: Overture Maps Foundation |
| Overture Maps, newest release (2026-12-16 here), base (OpenStreetMap) | parks, playgrounds, highways, railways, lakes, beaches, buildings, stops the feeds miss | ODbL. Credit: © OpenStreetMap contributors, Overture Maps Foundation |

Show both credits where the map or nearby places are shown. The OpenStreetMap rows (parks, playgrounds,
roads, railways, water, some stops) stay under the ODbL.

## Know its limits

- `expected_homes` is a survey estimate over 2020 to 2024. `for_rent` and `for_sale` count empty homes only, so homes that are
  lived in while they are listed come on top. It tells the size of a market, not today's number of listings.
- `expected_homes` has no answer for 108 of the 33,748 ZIP codes: 106 made since 2020, and 11717 and 11798 in New York. It
  also has none for 41 of the 32,058 cities, all small or renamed since the survey. No row means unknown, not zero homes.
- Use `expected_homes` and not `static_zips.addresses` to judge whether a search is complete. `addresses` comes from the open
  address lists that counties publish; where they hold under half of an area's homes it is
  the Census Bureau's count of homes instead.
- Hospitals leave out psychiatric, rehabilitation and long-term care. `detail` says which kind each is: general, critical
  access (small and rural), children, women, or military or veterans, and its trauma level or emergency room where known.
- Distances are straight lines, not walks or drives. `drive_times` are drives on empty roads, too short for a city at rush hour.
- School ranks are of 2018-19 (Vermont: 2020-21) and only compare schools of one state, as each state has its own test. A school's results also follow
  how well off its families are. A rank says nothing about schools opened since.
- `new_homes_per_1000`, `disasters` and `radon_zone` are figures of the county, `income_tax_per_person` and `sales_tax_per_person` of the state.
  A few historic places (sites kept secret) are not on the map.
- Census ZIP code areas are close to, but not the same as, the Postal Service's routes. ZIP codes made since 2020 have no
  outline, and their counts are `NULL` (unknown), not 0.
- Some transit agencies publish no feed. Their stops are here only if OpenStreetMap has them, so no bus stop nearby is
  weaker evidence than a bus stop nearby. Amtrak has stations here but no lines.
- `school` says where schools are, not which one a home is assigned to.
- Playgrounds and small parks are often unnamed (`name` is `NULL`).
- Neighborhoods are Census tracts of about 4,000 people. Their names are numbers; `known_as` has the everyday ones.
- Neighborhood names come from Overture Maps (mostly OpenStreetMap). About four in ten have an outline; for the others `outline`
  is false and the ZIP codes are those around their middle. Many places have no named neighborhoods there, so a name that is
  not found is unknown, not empty. What a named neighborhood is like is averaged from its Census tracts, so one smaller than a
  tract has the numbers of the ground around it too.
- A few names of towns are the nearest hamlet's: ZIP codes in no city, whose addresses do not give one.
- Crime is what the police reported to the FBI for a whole city or county, not for a neighborhood. Cities count differently and
  some do not report, so it compares badly and says little about one street.
- Walkability and jobs in reach are of 2021 or older. Flood zones are FEMA's, true to about 100 metres and only where there
  are buildings; FEMA's own map decides for a home near the line.
- `students` is `NULL` where a state did not report it (729 public schools) and for private schools. It is 0 for 2,711 that
  report no students of their own, such as career centers that students of other schools attend.
