#!/bin/bash
# Step 1 of the static layer: download the public source files into data/static/raw (about 6 GB). Files already there are
# skipped, so it can be run again after a failure. Run from the repo folder; needs curl, unzip and duckdb.
set -u
mkdir -p data/static/raw data/static/landed && cd data/static/raw || exit 1

get() {  # get <file> <url>; the transit and store hubs answer 202 while they prepare a file
  [ -s "$1" ] && return 0
  local try code
  for try in $(seq 1 40); do
    code=$(curl -sSL --retry 3 --max-time 900 -o "$1.part" -w '%{http_code}' "$2")
    if [ "$code" = 200 ] && [ "$(head -c 1 "$1.part")" != "{" ]; then mv "$1.part" "$1"; echo "$1"; return 0; fi
    [ "$code" = 202 ] || [ "$code" = 200 ] || break
    sleep 15
  done
  echo "FAILED $1: HTTP $code from $2" >&2; return 1
}

CENSUS=https://www2.census.gov/geo
NCES=https://nces.ed.gov
TRANSIT=https://ngda-transportation-geoplatform.hub.arcgis.com/api/download/v1/items
newest() {  # newest <file> <url with YYYY or YY in it>...: the newest year that is there, up to next year; the first address that works
  [ -s "$1" ] && return 0
  local file=$1 year url; shift
  for year in $(seq $(($(date +%Y) + 1)) -1 $(($(date +%Y) - 3))); do
    for url in "$@"; do
      url=${url//YYYY/$year}; url=${url//YY/${year:2}}
      if curl -sSfL --retry 2 --max-time 900 -o "$file.part" "$url" 2>/dev/null; then mv "$file.part" "$file"; echo "$file ($year)"; return 0; fi
    done
  done
  echo "FAILED $file: no year of it found" >&2; return 1
}
layer() {  # layer <file> <address of an ArcGIS layer> <fields> [json] [key]: all of a map layer or table, a page of 1,000 at a time. Each
  # page becomes <file>_<n>.ndjson, one feature on each line, so that 2_land.sql streams it and never holds a page whole.
  [ -e "$1.all" ] && return 0
  local n=0 page kept
  while :; do
    page=$1_$n.part
    curl -sSfG --retry 5 --retry-all-errors --max-time 600 -o "$page" "$2/query" --data-urlencode "where=1=1" -d "outFields=$3" -d "outSR=4326&geometryPrecision=5&maxAllowableOffset=0.0002&orderByFields=${5:-OBJECTID}&resultOffset=$((n * 1000))&resultRecordCount=1000&f=${4:-geojson}" || { echo "FAILED $page" >&2; return 1; }
    grep -q '"error"' "$page" && { echo "FAILED $page: $(head -c 200 "$page")" >&2; return 1; }
    grep -q '"Feature"\|"attributes"' "$page" || { rm -f "$page"; break; }
    kept=$1_$n.ndjson
    duckdb -bail -c "SET threads = 1; COPY (SELECT unnest(features) AS feature FROM read_json('$page', format = 'unstructured', columns = {'features': 'JSON[]'}, maximum_object_size = 100000000)) TO '$kept' (FORMAT json)" > /dev/null || { echo "FAILED $kept" >&2; return 1; }
    rm -f "$page"
    n=$((n + 1))
  done
  [ $n -gt 0 ] && touch "$1.all" && echo "$1, $n pages"
}
pids=()
fetch() { get "$@" & pids+=($!); }
# US Census Bureau: ZIP code areas (redrawn every ten years), places, counties and how they overlap
fetch zcta_shapes.zip      $CENSUS/tiger/GENZ2020/shp/cb_2020_us_zcta520_500k.zip
fetch place_shapes.zip     $CENSUS/tiger/GENZ2025/shp/cb_2025_us_place_500k.zip
fetch county_shapes.zip    $CENSUS/tiger/GENZ2025/shp/cb_2025_us_county_500k.zip
fetch zcta_points.zip      $CENSUS/docs/maps-data/data/gazetteer/2026_Gazetteer/2026_Gaz_zcta_national.zip
fetch place_points.zip     $CENSUS/docs/maps-data/data/gazetteer/2026_Gazetteer/2026_Gaz_place_national.zip
fetch zcta_place.txt       $CENSUS/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_place20_natl.txt
fetch zcta_cousub.txt      $CENSUS/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_cousub20_natl.txt
fetch zcta_county.txt      $CENSUS/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_county20_natl.txt
# National Center for Education Statistics: where schools and colleges are, and what each public school teaches
fetch public_schools.zip   $NCES/programs/edge/data/EDGE_GEOCODE_PUBLICSCH_2526.zip
fetch private_schools.zip  $NCES/programs/edge/data/EDGE_GEOCODE_PRIVATESCH_2324.zip
fetch colleges.zip         $NCES/programs/edge/data/EDGE_GEOCODE_POSTSECSCH_2526.zip
fetch school_grades.zip    $NCES/ccd/data/zip/ccd_sch_029_2526_w_0a_050626.zip
# US Department of Transportation, National Transit Map: the feeds the transit agencies publish, put together
fetch transit_stops.gpkg    "$TRANSIT/959b4adc3ff94bc6a46f2c1d515d09aa/geoPackage?layers=0"
fetch transit_routes.gpkg   "$TRANSIT/985bf490e9fa462f80b1cb8ad5f6e139/geoPackage?layers=0"
fetch transit_agencies.gpkg "$TRANSIT/ad6b0823f7364cac86c5421834eaba84/geoPackage?layers=0"
# US Department of Agriculture: every store that takes SNAP, with its type
fetch food_stores.csv "https://usda-snap-retailers-usda-fns.hub.arcgis.com/api/download/v1/items/8b260f9a10b0459aa441ad8588c2251c/csv?layers=0"
# US Census Bureau, American Community Survey 2020-2024: how many homes there are, who lives in them and why they are empty
ACS=https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/data/5YRData
# ... and what living there is like: people, income, home value, rent, property tax, schooling, commute, age and type of the homes
for table in b25001 b25003 b25004 b01003 b19013 b25077 b25064 b25103 b15003 b08303 b08301 b25035 b25024 b25141 b25132 b25031 b28002 b25041; do fetch acs_$table.dat $ACS/acsdt5y2024-$table.dat; done
# Census: neighborhoods (tracts, in the same year as the ACS tables above), school districts, and where in each block group its people live
fetch tract_shapes.zip     $CENSUS/tiger/GENZ2024/shp/cb_2024_us_tract_500k.zip
for kind in unsd elsd scsd; do fetch district_$kind.zip $CENSUS/tiger/GENZ2025/shp/cb_2025_us_${kind}_500k.zip; done
fetch population_centres.txt      $CENSUS/docs/reference/cenpop2020/blkgrp/CenPop2020_Mean_BG.txt
fetch population_centres_2010.txt $CENSUS/docs/reference/cenpop2010/blkgrp/CenPop2010_Mean_BG.txt
# NCES, school year 2025-2026: how many students and teachers each public school has
fetch school_students.zip  $NCES/ccd/Data/zip/ccd_sch_052_2526_l_1a_072926.zip
fetch school_teachers.zip  $NCES/ccd/Data/zip/ccd_sch_059_2526_l_1a_072926.zip
# Environmental Protection Agency: the walkability index with jobs in reach, and the Superfund sites
fetch walkability.csv      https://edg.epa.gov/EPADataCommons/public/OA/EPA_SmartLocationDatabase_V3_Jan_2021_Final.csv
layer superfund_sites "https://services.arcgis.com/cJ9YHowT8TU7DUyn/arcgis/rest/services/Superfund_National_Priorities_List_(NPL)_Sites_with_Status_Information/FeatureServer/0" Site_Name,Status,Longitude,Latitude json ObjectId2 & pids+=($!)
# FEMA: the flood zones of the country (2.5 GB, put into one file by the boettiger lab). Its hazards by tract are in db/static/risk_index.parquet,
# the ten columns that are read of version 1.20: https://www.fema.gov/about/reports-and-data/openfema/nri/v120/NRI_Table_CensusTracts.zip (refuses scripts from a cloud)
fetch flood_zones.parquet  https://s3-west.nrp-nautilus.io/public-hazard/flood-hazard.parquet
# FBI: crimes the city police (table 8) and the county police (table 10) reported. The address gives a link that works for a
# few minutes, and always the newest year, which 2_land.sql reads from the title.
for table in 8 10; do
  [ -s crime_table$table.xlsx ] || curl -sSf -o crime_table$table.xlsx "$(curl -sS "https://cde.ucr.cjis.gov/LATEST/s3/signedurl?key=_all/Table$table.xlsx" | grep -o 'https://[^"]*' | head -1)" || rm -f crime_table$table.xlsx
done
# FAA: the airports with airline flights and their passengers in 2025. The year is in the name: the newest is linked from
# https://www.faa.gov/airports/planning_capacity/passenger_allcargo_stats/passenger
fetch airport_passengers.xlsx https://www.faa.gov/airports/planning_capacity/passenger_allcargo_stats/passenger/arp-cy2025-commercial-service-enplanements.xlsx
# NOAA: the normals of 1991 to 2020, one small file for each weather station
fetch climate_hourly.tar.gz https://www.ncei.noaa.gov/data/normals-hourly/1991-2020/archive/us-climate-normals_1991-2020_v1.0.0_hourly_multivariate_by-station_c20210423.tar.gz
fetch climate.tar.gz       https://www.ncei.noaa.gov/data/normals-annualseasonal/1991-2020/archive/us-climate-normals_1991-2020_v1.0.1_annualseasonal_multivariate_by-station_c20230404.tar.gz
# Which counties make a metro area
fetch metros.xlsx https://www2.census.gov/programs-surveys/metro-micro/geographies/reference-files/2023/delineation-files/list1_2023.xlsx
# Home prices by year, home insurance, power prices, fine particles, chargers for electric cars
fetch hpi_tract.csv        https://www.fhfa.gov/hpi/download/annual/hpi_at_tract.csv
fetch hpi_zip5.xlsx        https://www.fhfa.gov/hpi/download/annual/hpi_at_zip5.xlsx
fetch homeowners_insurance.xlsx "https://home.treasury.gov/system/files/311/Supporting_Underlying_Metrics_and_Disclaimer_for_Analyses_of_US_Homeowners_Insurance_Markets_2018-2022.xlsx"
fetch power_rates_iou.csv     https://data.openei.org/files/8563/iou_zipcodes_2024.csv
fetch power_rates_non_iou.csv https://data.openei.org/files/8563/non_iou_zipcodes_2024.csv
[ -s pm25_tract_2022.csv ] || curl -sSfG -o pm25_tract_2022.csv https://data.cdc.gov/resource/vpk8-vfhm.csv --data-urlencode "\$select=ctfips,avg(ds_pm_pred) as pm25_avg,count(*) as days" --data-urlencode "\$where=year='2022'" --data-urlencode "\$group=ctfips" --data-urlencode "\$order=ctfips" --data-urlencode "\$limit=100000" || rm -f pm25_tract_2022.csv
fetch ev_chargers.csv      "https://developer.nlr.gov/api/alt-fuel-stations/v1.csv?api_key=DEMO_KEY&fuel_type=ELEC&status=E&access=public"
cp ../../../db/static/radon_zones.csv . # the EPA has them only as an old .xls: https://www.epa.gov/system/files/documents/2024-05/radon_zones-spreadsheet.xls
# Fatal crashes, declared disasters, building permits, state taxes
for year in 2022 2023 2024; do
  [ -s fars_accident_$year.csv ] || { curl -sSf -o fars.zip https://static.nhtsa.gov/nhtsa/downloads/FARS/$year/National/FARS${year}NationalCSV.zip && unzip -p fars.zip '*[aA][cC][cC][iI][dD][eE][nN][tT].[cC][sS][vV]' > fars_accident_$year.csv; rm -f fars.zip; }
done
fetch disasters.csv        https://www.fema.gov/api/open/v2/DisasterDeclarationsSummaries.csv
fetch permits_county_2025.txt https://www2.census.gov/econ/bps/County/co2025a.txt
fetch state_taxes_2025.xlsx   https://www2.census.gov/programs-surveys/stc/tables/2025/FY2025-STC-Detailed-Table-Transposed.xlsx
# The quote character is said, because DuckDB guesses it from the first rows, and the first name with a comma in it comes 84,000 rows in.
# School results of 2018-19 and 2020-21, all students together (1.2 GB, of which 110 MB are kept)
for year in 2018 2020; do
  [ -s school_results_all_students_$year.csv ] || { curl -sSf -o results.csv https://educationdata.urban.org/csv/edfacts/schools_edfacts_assessments_$year.csv && duckdb -c "COPY (FROM read_csv('results.csv', all_varchar = true, quote = '\"', escape = '\"') WHERE race = '99' AND sex = '99' AND lep = '99' AND homeless = '99' AND migrant = '99' AND disability = '99' AND econ_disadvantaged = '99' AND foster_care = '99' AND military_connected = '99') TO 'school_results_all_students_$year.csv'"; rm -f results.csv; }
done
# Of those who began a high school in 2015-16, how many finished in four years (the last year there is)
fetch school_graduation_2019.csv https://educationdata.urban.org/csv/edfacts/schools_edfacts_grad_rates_2019.csv
# National Park Service: the National Register of Historic Places, what is known as a point and what as an outline
NPS=https://mapservices.nps.gov/arcgis/rest/services/cultural_resources/nrhp_locations/MapServer
layer nrhp_points   $NPS/0 NRIS_Refnum,RESNAME,ResType & pids+=($!)
layer nrhp_outlines $NPS/1 NRIS_Refnum,RESNAME,ResType & pids+=($!)
# OpenTimes: minutes by car between ZIP codes, one file for each state they start in (its number, as the census has it)
mkdir -p drive_times
for fips in 01 02 04 05 06 08 09 10 11 12 13 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40 41 42 44 45 46 47 48 49 50 51 53 54 55 56; do
  fetch drive_times/$fips.parquet "https://data.opentimes.org/times/version=0.0.1/mode=car/year=2024/geography=zcta/state=$fips/times-0.0.1-car-2024-zcta-$fips-0.parquet"
done
# HUD: what a modest home rents for in each ZIP code with heat and power, by bedrooms. FHFA: the largest ordinary mortgage in each county
layer fair_rents https://services.arcgis.com/VTyQ9soqVukalItT/ArcGIS/rest/services/HUD_PDR_Small_Area_Fair_Market_Rents/FeatureServer/1 ID,SAFMR_0BR,SAFMR_1BR,SAFMR_2BR,SAFMR_3BR,SAFMR_4BR json & pids+=($!)
newest loan_limits.csv https://www.fhfa.gov/document/d/cll/fullcountyloanlimitlistYYYY_hera-based_final_flat.csv & pids+=($!)
# Federal Railroad Administration: where roads cross railways, with the trains a day and where they may not whistle
fetch railway_crossings.csv "https://data.transportation.gov/resource/m2f8-22s6.csv?\$select=crossingid,latitude,longitude,statename,crossingclosed,crossingtype,crossingpurpose,crossingposition,totaldaylightthrutrains,totalnighttimethrutrains,totalswitchingtrains,whistleban,revisiondate&\$limit=1000000"
# US Department of Agriculture: the towns where its loans without a down payment are NOT given
layer no_rural_loans https://rdgdwe.sc.egov.usda.gov/arcgis/rest/services/Eligibility/Eligibility/MapServer/4 OBJECTID & pids+=($!)
# Medicare: the stars it gives each hospital. The file's address changes with each release and stands in the catalogue
[ -s hospital_ratings.csv ] || fetch hospital_ratings.csv "$(curl -sS https://data.cms.gov/provider-data/api/1/metastore/schemas/dataset/items/xubh-q36u | grep -o 'https:[^"]*Hospital_General_Information[^"]*\.csv' | tr -d '\\' | head -1)"
failed=0
for pid in "${pids[@]}"; do wait "$pid" || failed=1; done

for file in crime_table8.xlsx crime_table10.xlsx pm25_tract_2022.csv fars_accident_{2022,2023,2024}.csv school_results_all_students_{2018,2020}.csv superfund_sites.all nrhp_points.all nrhp_outlines.all no_rural_loans.all fair_rents.all; do
  [ -e "$file" ] && { [ -s "$file" ] || [[ $file == *.all ]]; } || { echo "FAILED $file is missing" >&2; failed=1; }
done

for zip in *.zip; do
  dir=${zip%.zip}; mkdir -p "$dir"; unzip -qn "$zip" -x '*.sas7bdat' -d "$dir"  # not the 2.7 GB copy for SAS
  find "$dir" -name 'Shapefile*.zip' -exec unzip -qnj {} -d "$dir" \;  # the school files hold a zip in a zip
done
mkdir -p climate climate_hourly && tar -xzf climate.tar.gz -C climate && tar -xzf climate_hourly.tar.gz -C climate_hourly
exit $failed
