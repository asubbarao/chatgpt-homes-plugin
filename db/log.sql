-- What the process says about each statement, for plugin/src/recorder.ts to read: DuckDB's own logger, on standard output, each line written
-- at once, so that the last ones are there when the process is ended in the middle of a statement. QueryLog has a line as a statement
-- begins; Metrics has its time and its error as it ends, which Quack API adds. HTTP is left out: its lines hold web addresses.
-- Read this after quackapi_serve, which in some versions switches logging off, and before the configuration is locked.
CALL enable_logging(['QueryLog', 'Metrics'], storage := 'stdout', storage_buffer_size := 0);
