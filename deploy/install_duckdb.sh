#!/bin/sh
# DuckDB's own program, which serves the data through Quack API, on the PATH as `duckdb`. What pip puts there is a Python wrapper
# that starts the program and stays beside it; this links the program itself, so that it can be limited and ended.
set -e
pip install --quiet --no-cache-dir -r "$(dirname "$0")/../db/requirements.txt"
ln -sf "$(python3 -c 'import duckdb_cli, os; print(os.path.join(os.path.dirname(duckdb_cli.__file__), "duckdb"))')" "${1:-/usr/local/bin}/duckdb"
duckdb --version
