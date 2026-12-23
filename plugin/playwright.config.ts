// The view in a real browser, inside the stand-in for ChatGPT (test/view.mts). npm run test:view
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "test", testMatch: "view.check.ts", outputDir: "dist/view-results",
  fullyParallel: true, forbidOnly: !!process.env.CI, retries: 0, timeout: 45_000, expect: { timeout: 12_000 },
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: { baseURL: "http://127.0.0.1:3200", screenshot: "only-on-failure", launchOptions: { executablePath: process.env.CHROMIUM } }, // CHROMIUM: a browser that is there already
  webServer: { command: "npx tsx test/view.mts", url: "http://127.0.0.1:3200/?scene=list", reuseExistingServer: !process.env.CI, timeout: 120_000 },
  projects: [
    { name: "computer", use: { ...devices["Desktop Chrome"], viewport: { width: 1200, height: 900 } } },
    { name: "phone", use: { ...devices["Pixel 7"] } },
  ],
});
