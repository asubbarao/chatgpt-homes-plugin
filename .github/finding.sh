#!/bin/bash
# Keeps one open issue per finding: finding.sh <title> <file with what was seen>. An empty file means all is well, and closes it.
set -eu
open=$(gh issue list --label loop --state open --limit 100 --json number,title | jq -r --arg title "$1" '[.[] | select(.title == $title)][0].number // empty')
if [ -s "$2" ]; then
  gh label create loop --description "Found by the improvement loop" --force > /dev/null
  if [ -n "$open" ]; then gh issue comment "$open" --body-file "$2"; else gh issue create --title "$1" --label loop --body-file "$2"; fi
elif [ -n "$open" ]; then
  gh issue close "$open" --comment "Checked again: all well."
fi
