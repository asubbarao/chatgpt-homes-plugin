import { defineConfig } from "vitest/config";

// The files run side by side, and the ones that land many pages take over 3 seconds each alone: the default 5 seconds is too
// close when the map's tests are filling memory beside them, and so is the one second a poll waits.
export default defineConfig({ test: { testTimeout: 20_000, expect: { poll: { timeout: 10_000 } } } });
