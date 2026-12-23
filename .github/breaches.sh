#!/bin/bash
# One open issue per slow query: breaches.sh <what their titles start with> <files of {title, body}...>. An issue with that start
# that is in none of the files is closed: the query is fast again. So give it the files of a whole run, never of half of one.
set -eu
start=$1; shift
jq -s add "$@" > breaches.json
jq -r '.[].title' breaches.json | while read -r title; do
  jq -r --arg title "$title" '.[] | select(.title == $title).body' breaches.json > breach.md
  bash .github/finding.sh "$title" breach.md
done
: > breach.md
gh issue list --label loop --state open --limit 100 --json title | jq -r --arg start "$start" --slurpfile now breaches.json '($now[0] | map(.title)) as $still | .[].title | select(startswith($start)) | select(IN($still[]) | not)' | while read -r title; do
  bash .github/finding.sh "$title" breach.md
done
