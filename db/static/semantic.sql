-- The semantic layer: names for what can be asked, so that a question becomes a choice of names and not SQL over structs.
-- Two views: areas (what a place is like) and places (what is there, joined to the ZIP code it is in). Needs the community
-- extension semantic_views; the plugin runs without it. Run after read.sql and whole.sql, for example:
--   FROM semantic_view('areas', dimensions := ['name', 'state'], metrics := ['typical_rent', 'typical_walkability'],
--                      where_clause := 'kind = ''city'' AND people_here > 200000') ORDER BY typical_walkability DESC LIMIT 10;
--   FROM semantic_view('places', dimensions := ['zip_city', 'place_kind'], metrics := ['how_many'], where_clause := 'zip_state = ''VT''');
-- SHOW COLUMNS IN SEMANTIC VIEW areas; lists all that can be asked of it. places counts pins, not the edges of parks and lakes.
-- A typical_ metric over several areas is their average, weighted by people. Always name one kind of area: they overlap.
INSTALL semantic_views FROM community; LOAD semantic_views;
CREATE OR REPLACE VIEW semantic_areas AS SELECT *, people AS people_here, miles_to.park::DOUBLE AS miles_to_park, miles_to.grocery::DOUBLE AS miles_to_grocery,
  miles_to.school::DOUBLE AS miles_to_school, miles_to.bus_stop::DOUBLE AS miles_to_bus_stop, miles_to.coffee_shop::DOUBLE AS miles_to_coffee_shop,
  miles_to.restaurant::DOUBLE AS miles_to_restaurant, miles_to.daycare::DOUBLE AS miles_to_daycare, miles_to.library::DOUBLE AS miles_to_library,
  miles_to.gym::DOUBLE AS miles_to_gym FROM static_areas;
CREATE OR REPLACE VIEW semantic_places AS SELECT kind AS place_kind, name AS place_name, detail, state AS place_state, zip_code, level AS school_level,
  students, students_per_teacher FROM static_points WHERE NOT outline;
CREATE OR REPLACE VIEW semantic_zips AS SELECT name AS zip_code, city AS zip_city, county AS zip_county, state AS zip_state, people AS zip_people,
  household_income, rent, home_value FROM static_areas WHERE kind = 'zip';

CREATE OR REPLACE SEMANTIC VIEW areas AS
  TABLES (a AS semantic_areas PRIMARY KEY (geo_id))
  DIMENSIONS (
    a.kind AS a.kind,
    a.name AS a.name,
    a.city AS a.city,
    a.county AS a.county,
    a.state AS a.state,
    a.geo_id AS a.geo_id,
    a.school_district AS a.school_district,
    a.crime_reported_by AS a.crime_reported_by,
    a.people_here AS a.people_here,
    a.miles_to_park AS a.miles_to_park,
    a.miles_to_grocery AS a.miles_to_grocery,
    a.miles_to_school AS a.miles_to_school,
    a.miles_to_train_station AS a.miles_to_train_station,
    a.miles_to_bus_stop AS a.miles_to_bus_stop,
    a.miles_to_highway AS a.miles_to_highway,
    a.miles_to_railway AS a.miles_to_railway,
    a.miles_to_airport AS a.miles_to_airport,
    a.miles_to_hospital AS a.miles_to_hospital,
    a.miles_to_beach AS a.miles_to_beach,
    a.miles_to_ocean AS a.miles_to_ocean,
    a.miles_to_lake AS a.miles_to_lake,
    a.miles_to_ski_resort AS a.miles_to_ski_resort,
    a.miles_to_coffee_shop AS a.miles_to_coffee_shop,
    a.miles_to_restaurant AS a.miles_to_restaurant,
    a.miles_to_daycare AS a.miles_to_daycare,
    a.miles_to_library AS a.miles_to_library,
    a.miles_to_gym AS a.miles_to_gym
  )
  METRICS (
    a.areas_count AS count(a.geo_id),
    a.total_people AS sum(a.people),
    a.total_homes AS sum(a.homes),
    a.total_homes_for_rent AS sum(a.homes_for_rent),
    a.total_homes_for_sale AS sum(a.homes_for_sale),
    a.typical_household_income AS sum(a.household_income * a.people) / nullif(sum(a.people) FILTER (a.household_income IS NOT NULL), 0),
    a.typical_home_value AS sum(a.home_value * a.people) / nullif(sum(a.people) FILTER (a.home_value IS NOT NULL), 0),
    a.typical_rent AS sum(a.rent * a.people) / nullif(sum(a.people) FILTER (a.rent IS NOT NULL), 0),
    a.typical_property_tax AS sum(a.property_tax * a.people) / nullif(sum(a.people) FILTER (a.property_tax IS NOT NULL), 0),
    a.typical_rent_1_bedroom AS sum(a.rent_1_bedroom * a.people) / nullif(sum(a.people) FILTER (a.rent_1_bedroom IS NOT NULL), 0),
    a.typical_rent_2_bedrooms AS sum(a.rent_2_bedrooms * a.people) / nullif(sum(a.people) FILTER (a.rent_2_bedrooms IS NOT NULL), 0),
    a.typical_rent_3_bedrooms AS sum(a.rent_3_bedrooms * a.people) / nullif(sum(a.people) FILTER (a.rent_3_bedrooms IS NOT NULL), 0),
    a.typical_home_insurance AS sum(a.home_insurance * a.people) / nullif(sum(a.people) FILTER (a.home_insurance IS NOT NULL), 0),
    a.typical_electricity_bill AS sum(a.electricity_bill * a.people) / nullif(sum(a.people) FILTER (a.electricity_bill IS NOT NULL), 0),
    a.typical_three_bedroom_share AS sum(a.three_bedroom_share * a.people) / nullif(sum(a.people) FILTER (a.three_bedroom_share IS NOT NULL), 0),
    a.typical_wired_internet_share AS sum(a.wired_internet_share * a.people) / nullif(sum(a.people) FILTER (a.wired_internet_share IS NOT NULL), 0),
    a.typical_price_change_1_year AS sum(a.price_change_1_year * a.people) / nullif(sum(a.people) FILTER (a.price_change_1_year IS NOT NULL), 0),
    a.typical_price_change_5_years AS sum(a.price_change_5_years * a.people) / nullif(sum(a.people) FILTER (a.price_change_5_years IS NOT NULL), 0),
    a.typical_price_change_10_years AS sum(a.price_change_10_years * a.people) / nullif(sum(a.people) FILTER (a.price_change_10_years IS NOT NULL), 0),
    a.typical_new_homes_per_1000 AS sum(a.new_homes_per_1000 * a.people) / nullif(sum(a.people) FILTER (a.new_homes_per_1000 IS NOT NULL), 0),
    a.typical_power_price AS sum(a.power_price * a.people) / nullif(sum(a.people) FILTER (a.power_price IS NOT NULL), 0),
    a.typical_insurance_not_renewed AS sum(a.insurance_not_renewed * a.people) / nullif(sum(a.people) FILTER (a.insurance_not_renewed IS NOT NULL), 0),
    a.typical_school_rank AS sum(a.school_rank * a.people) / nullif(sum(a.people) FILTER (a.school_rank IS NOT NULL), 0),
    a.typical_fine_particles AS sum(a.fine_particles * a.people) / nullif(sum(a.people) FILTER (a.fine_particles IS NOT NULL), 0),
    a.typical_disasters AS sum(a.disasters * a.people) / nullif(sum(a.people) FILTER (a.disasters IS NOT NULL), 0),
    a.typical_days_above_90 AS sum(a.days_above_90 * a.people) / nullif(sum(a.people) FILTER (a.days_above_90 IS NOT NULL), 0),
    a.typical_nights_below_32 AS sum(a.nights_below_32 * a.people) / nullif(sum(a.people) FILTER (a.nights_below_32 IS NOT NULL), 0),
    a.typical_clear_sky_percent AS sum(a.clear_sky_percent * a.people) / nullif(sum(a.people) FILTER (a.clear_sky_percent IS NOT NULL), 0),
    a.typical_summer_dew_point AS sum(a.summer_dew_point * a.people) / nullif(sum(a.people) FILTER (a.summer_dew_point IS NOT NULL), 0),
    a.typical_tax_rate AS sum(a.tax_rate * a.people) / nullif(sum(a.people) FILTER (a.tax_rate IS NOT NULL), 0),
    a.typical_college_share AS sum(a.college_share * a.people) / nullif(sum(a.people) FILTER (a.college_share IS NOT NULL), 0),
    a.typical_commute_minutes AS sum(a.commute_minutes * a.people) / nullif(sum(a.people) FILTER (a.commute_minutes IS NOT NULL), 0),
    a.typical_transit_share AS sum(a.transit_share * a.people) / nullif(sum(a.people) FILTER (a.transit_share IS NOT NULL), 0),
    a.typical_walk_share AS sum(a.walk_share * a.people) / nullif(sum(a.people) FILTER (a.walk_share IS NOT NULL), 0),
    a.typical_home_office_share AS sum(a.home_office_share * a.people) / nullif(sum(a.people) FILTER (a.home_office_share IS NOT NULL), 0),
    a.typical_year_built AS sum(a.year_built * a.people) / nullif(sum(a.people) FILTER (a.year_built IS NOT NULL), 0),
    a.typical_detached_share AS sum(a.detached_share * a.people) / nullif(sum(a.people) FILTER (a.detached_share IS NOT NULL), 0),
    a.typical_apartment_share AS sum(a.apartment_share * a.people) / nullif(sum(a.people) FILTER (a.apartment_share IS NOT NULL), 0),
    a.typical_owned_share AS sum(a.owned_share * a.people) / nullif(sum(a.people) FILTER (a.owned_share IS NOT NULL), 0),
    a.typical_walkability AS sum(a.walkability * a.people) / nullif(sum(a.people) FILTER (a.walkability IS NOT NULL), 0),
    a.typical_jobs_by_car AS sum(a.jobs_by_car * a.people) / nullif(sum(a.people) FILTER (a.jobs_by_car IS NOT NULL), 0),
    a.typical_jobs_by_transit AS sum(a.jobs_by_transit * a.people) / nullif(sum(a.people) FILTER (a.jobs_by_transit IS NOT NULL), 0),
    a.typical_violent_crime AS sum(a.violent_crime * a.people) / nullif(sum(a.people) FILTER (a.violent_crime IS NOT NULL), 0),
    a.typical_property_crime AS sum(a.property_crime * a.people) / nullif(sum(a.people) FILTER (a.property_crime IS NOT NULL), 0),
    a.typical_in_flood_zone AS sum(a.in_flood_zone * a.people) / nullif(sum(a.people) FILTER (a.in_flood_zone IS NOT NULL), 0),
    a.typical_flood_risk AS sum(a.flood_risk * a.people) / nullif(sum(a.people) FILTER (a.flood_risk IS NOT NULL), 0),
    a.typical_coastal_flood_risk AS sum(a.coastal_flood_risk * a.people) / nullif(sum(a.people) FILTER (a.coastal_flood_risk IS NOT NULL), 0),
    a.typical_wildfire_risk AS sum(a.wildfire_risk * a.people) / nullif(sum(a.people) FILTER (a.wildfire_risk IS NOT NULL), 0),
    a.typical_hurricane_risk AS sum(a.hurricane_risk * a.people) / nullif(sum(a.people) FILTER (a.hurricane_risk IS NOT NULL), 0),
    a.typical_tornado_risk AS sum(a.tornado_risk * a.people) / nullif(sum(a.people) FILTER (a.tornado_risk IS NOT NULL), 0),
    a.typical_earthquake_risk AS sum(a.earthquake_risk * a.people) / nullif(sum(a.people) FILTER (a.earthquake_risk IS NOT NULL), 0),
    a.typical_heat_risk AS sum(a.heat_risk * a.people) / nullif(sum(a.people) FILTER (a.heat_risk IS NOT NULL), 0),
    a.typical_winter_storm_risk AS sum(a.winter_storm_risk * a.people) / nullif(sum(a.people) FILTER (a.winter_storm_risk IS NOT NULL), 0),
    a.typical_hail_risk AS sum(a.hail_risk * a.people) / nullif(sum(a.people) FILTER (a.hail_risk IS NOT NULL), 0),
    a.typical_winter_low AS sum(a.winter_low * a.people) / nullif(sum(a.people) FILTER (a.winter_low IS NOT NULL), 0),
    a.typical_summer_high AS sum(a.summer_high * a.people) / nullif(sum(a.people) FILTER (a.summer_high IS NOT NULL), 0),
    a.typical_rain_inches AS sum(a.rain_inches * a.people) / nullif(sum(a.people) FILTER (a.rain_inches IS NOT NULL), 0),
    a.typical_snow_inches AS sum(a.snow_inches * a.people) / nullif(sum(a.people) FILTER (a.snow_inches IS NOT NULL), 0)
  );

CREATE OR REPLACE SEMANTIC VIEW places AS
  TABLES (p AS semantic_places, z AS semantic_zips PRIMARY KEY (zip_code))
  RELATIONSHIPS (in_zip AS p(zip_code) REFERENCES z)
  DIMENSIONS (
    p.place_kind AS p.place_kind, p.detail AS p.detail, p.place_name AS p.place_name, p.place_state AS p.place_state, p.school_level AS p.school_level,
    z.zip AS z.zip_code, z.zip_city AS z.zip_city, z.zip_county AS z.zip_county, z.zip_state AS z.zip_state, z.zip_income AS z.household_income,
    z.zip_rent AS z.rent, z.zip_home_value AS z.home_value
  )
  METRICS (
    p.how_many AS count(p.place_kind),
    p.students AS sum(p.students),
    p.students_per_teacher AS avg(p.students_per_teacher)
  );
