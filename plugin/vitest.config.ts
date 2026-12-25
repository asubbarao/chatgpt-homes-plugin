import { defineConfig } from "vitest/config";

// The files run side by side, and the ones that land many pages take over 3 seconds each alone: the default 5 seconds is too
// close when the map's tests are filling memory beside them, and so is the one second a poll waits.
// Before its tests a file starts a database with every route in it. Alone that takes 2 seconds; beside the other files, or on a computer that
// is doing something else, it took over the default 10 and the whole file was lost (seen 2026-12-24 and 12-25 in three of nine runs).
export default defineConfig({ test: { testTimeout: 20_000, hookTimeout: 60_000, expect: { poll: { timeout: 10_000 } } } });
