#!/bin/sh
# One step of a round of the loop: sh loop/run.sh read | brief | choose | close. What each does stands at the top of its .sql file.
# Everything a round makes is in .tmp/loop, which git leaves out; `close` puts what is kept in its place once every check has passed.
set -e
export TZ=UTC # a round has one date wherever it runs: the Mac is a day behind the cloud every evening
cd "$(dirname "$0")/.."
step=${1:?read, brief, choose or close}
mkdir -p .tmp/loop/notes .tmp/loop/briefs .tmp/loop/ideas
if [ "$step" = read ]; then
  rm -f .tmp/loop/round.duckdb .tmp/loop/round.duckdb.wal .tmp/loop/chosen.jsonl .tmp/loop/choose.md .tmp/loop/briefs/*.md .tmp/loop/ideas/*.jsonl
  : > .tmp/loop/results.jsonl
fi
"${DUCKDB:-duckdb}" -init /dev/null -no-agent .tmp/loop/round.duckdb < "loop/$step.sql"
if [ "$step" = close ]; then
  mv .tmp/loop/ledger.jsonl loop/ledger.jsonl
  mv .tmp/loop/seen.csv loop/seen.csv
  mv .tmp/loop/rounds.csv loop/rounds.csv
  mv .tmp/loop/tried.md docs/internal/what-was-tried.md
fi
