#!/bin/bash
# Has a source of the map brought out a newer year? Tries next year's address for every download of 1_download.sh that has a
# year in it, and prints those that exist. It changes nothing: a new year can rename columns, so somebody updates the address
# and rebuilds. Sources with an exact date in their address (NCES) or none (always the newest) cannot be tried this way.
set -u
cd "$(dirname "$0")" || exit 1
NEXT=$(($(date +%Y) + 1))
# The addresses as the script would fetch them: its variables filled in, its loops over tables and districts written out.
{
  grep -oE '^(CENSUS|ACS)=\S+' 1_download.sh
  # Not the tracts: their shapes stay those of the year of the survey tables (ACS), whose rows are matched to them.
  grep -E '^ *fetch \S+ +"?(\$CENSUS|https)' 1_download.sh | grep -v '^fetch tract_shapes' | sed -E 's/^ *fetch \S+ +"?([^" ]+)"?.*/echo "\1"/'
  echo 'echo "$ACS/acsdt5y2024-b25001.dat"'
  echo 'echo "https://static.nhtsa.gov/nhtsa/downloads/FARS/2024/National/FARS2024NationalCSV.zip"'
} | bash | sort -u | while read -r url; do
  year=$(grep -oE '20[12][0-9]' <<< "${url##*/}" | sort -n | tail -1)
  [ -n "$year" ] && [ "$year" -lt "$NEXT" ] || continue
  newer=${url//$year/$((year + 1))}
  code=$(curl -sSL -r 0-0 --max-time 60 -o /tmp/newer.$$ -w '%{http_code} %{content_type}' "$newer" 2>/dev/null)
  case $code in 20[06]*html*) ;; 20[06]*) echo "- $((year + 1)): $newer" ;; esac
done
rm -f /tmp/newer.$$
