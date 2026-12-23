// The conversations of test/chat.check.ts in ChatGPT itself, with the plugin that is installed there. npm run test:chatgpt
// By hand and on a person's own computer only: docs/evaluation/in-chatgpt.md#by-a-program says why, and what to weigh first.
import { defineConfig } from "@playwright/test";

process.env.IN_CHATGPT = "1"; // read by test/chat.ts, also in the workers
export default defineConfig({
  testDir: "test", testMatch: "chat.check.ts", outputDir: "dist/chatgpt-results", reporter: "list",
  // One chat after another, at a person's pace, and nothing tried twice: it is somebody's own account. The first failure to get in ends it.
  workers: 1, fullyParallel: false, retries: 0, maxFailures: 3, timeout: 420_000, expect: { timeout: 30_000 },
  // A picture of a chat is somebody's own too: kept on a failure, in dist/, which is not in git.
  use: { viewport: { width: 1440, height: 900 }, screenshot: "only-on-failure", trace: "off" },
  projects: [{ name: "chatgpt" }],
});
