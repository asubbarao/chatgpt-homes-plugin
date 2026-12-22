#!/bin/bash
# Step 1 of the static layer: download the public source files into data/static/raw (about 6 GB). Files already there are
# skipped, so it can be run again after a failure. Run from the repo folder; needs curl and unzip.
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
for table in b25001 b25003 b25004 b01003 b19013 b25077 b25064 b25103 b15003 b08303 b08301 b25035 b25024; do fetch acs_$table.dat $ACS/acsdt5y2024-$table.dat; done
# Census: neighborhoods (tracts), school districts, and where in each block group its people live
fetch tract_shapes.zip     $CENSUS/tiger/GENZ2024/shp/cb_2024_us_tract_500k.zip
for kind in unsd elsd scsd; do fetch district_$kind.zip $CENSUS/tiger/GENZ2025/shp/cb_2025_us_${kind}_500k.zip; done
fetch population_centres.txt      $CENSUS/docs/reference/cenpop2020/blkgrp/CenPop2020_Mean_BG.txt
fetch population_centres_2010.txt $CENSUS/docs/reference/cenpop2010/blkgrp/CenPop2010_Mean_BG.txt
# NCES, school year 2025-2026: how many students and teachers each public school has
fetch school_students.zip  $NCES/ccd/Data/zip/ccd_sch_052_2526_l_1a_072926.zip
fetch school_teachers.zip  $NCES/ccd/Data/zip/ccd_sch_059_2526_l_1a_072926.zip
# Environmental Protection Agency: the walkability index with jobs in reach, and the Superfund sites
fetch walkability.csv      https://edg.epa.gov/EPADataCommons/public/OA/EPA_SmartLocationDatabase_V3_Jan_2021_Final.csv
[ -s superfund.json ] || curl -g -sSf -o superfund.json "https://services.arcgis.com/cJ9YHowT8TU7DUyn/arcgis/rest/services/Superfund_National_Priorities_List_(NPL)_Sites_with_Status_Information/FeatureServer/0/query?where=1%3D1&outFields=*&returnGeometry=false&orderByFields=ObjectId2&resultRecordCount=2000&f=json"
# FEMA: natural hazards by tract, and the flood zones of the country (2.5 GB, put into one file by the boettiger lab)
fetch risk_index.zip       https://www.fema.gov/about/reports-and-data/openfema/nri/v120/NRI_Table_CensusTracts.zip
fetch flood_zones.parquet  https://s3-west.nrp-nautilus.io/public-hazard/flood-hazard.parquet
# FBI: crimes the city police (table 8) and the county police (table 10) reported. The address gives a link that works for a
# few minutes, and always the newest year: look at the year in the title and set it in 2_land.sql.
for table in 8 10; do
  [ -s crime_table$table.xlsx ] || curl -sSf -o crime_table$table.xlsx "$(curl -sS "https://cde.ucr.cjis.gov/LATEST/s3/signedurl?key=_all/Table$table.xlsx" | grep -o 'https://[^"]*' | head -1)"
done
# FAA: the airports with airline flights and their passengers in 2025. The year is in the name: the newest is linked from
# https://www.faa.gov/airports/planning_capacity/passenger_allcargo_stats/passenger
fetch airport_passengers.xlsx https://www.faa.gov/airports/planning_capacity/passenger_allcargo_stats/passenger/arp-cy2025-commercial-service-enplanements.xlsx
# NOAA: the normals of 1991 to 2020, one small file for each weather station
fetch climate.tar.gz       https://www.ncei.noaa.gov/data/normals-annualseasonal/1991-2020/archive/us-climate-normals_1991-2020_v1.0.1_annualseasonal_multivariate_by-station_c20230404.tar.gz
failed=0
for pid in "${pids[@]}"; do wait "$pid" || failed=1; done

for zip in *.zip; do
  dir=${zip%.zip}; mkdir -p "$dir"; unzip -qn "$zip" -x '*.sas7bdat' -d "$dir"  # not the 2.7 GB copy for SAS
  find "$dir" -name 'Shapefile*.zip' -exec unzip -qnj {} -d "$dir" \;  # the school files hold a zip in a zip
done
mkdir -p climate && tar -xzf climate.tar.gz -C climate
exit $failed
