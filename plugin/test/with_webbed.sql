-- The tests' process where DuckDB's webbed extension is installed, as on GitHub: the sites' pages are read as the plugin reads them.
.bail on
LOAD webbed;
.read plugin/test/serve.sql
