// Opens Chrome itself, with no program driving it, on the profile that `npm run test:chatgpt` uses. A person signs in to ChatGPT
// there and closes it. The sign-in stays on this computer, in that profile; nothing here sees a password.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { PROFILE } from "./chat.js";

const CHROME: Partial<Record<NodeJS.Platform, string>> = { darwin: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", linux: "google-chrome", win32: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" };
mkdirSync(PROFILE, { recursive: true, mode: 0o700 });
console.log("Sign in to ChatGPT in the window that opens, check that the plugin is under Plugins, then quit that Chrome.");
spawn(process.env.CHROME ?? CHROME[process.platform] ?? "google-chrome", [`--user-data-dir=${PROFILE}`, "--no-first-run", "--no-default-browser-check", "https://chatgpt.com/"], { stdio: "ignore" })
  .on("error", (error) => { console.error(`Chrome did not open (${error.message}). Set CHROME to where it is.`); process.exitCode = 1; })
  .on("exit", () => console.log("Closed. Next: npm run test:chatgpt"));
