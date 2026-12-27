/* eslint-disable @typescript-eslint/no-require-imports */
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

if (!process.env.BROWSER_TOOLS) throw new Error("Set BROWSER_TOOLS to the browser tools node_modules folder.");
const tools = path.resolve(process.env.BROWSER_TOOLS);
const { chromium } = require(path.join(tools, "playwright"));
require.resolve(path.join(tools, "esbuild"));
const executable = process.env.CHAT_BROWSER_EXECUTABLE ||
  (process.platform === "win32" ? "C:/Program Files/Google/Chrome/Application/chrome.exe" : chromium.executablePath());
fs.accessSync(executable);
if (!fs.readdirSync(".next/static/css", { recursive: true }).some((name) => name.endsWith(".css")))
  throw new Error("Build the application before running the browser suite.");
const env = { ...process.env, CHAT_BROWSER_EXECUTABLE: executable, DASHBOARD_BROWSER_EXECUTABLE: executable };
for (const name of ["CHAT", "DASHBOARD", "SKELETON", "TURNSTILE", "PHOTO"]) {
  env[name + "_BROWSER_TOOLS"] = tools;
}

const result = spawnSync(process.execPath, ["--test", "--test-concurrency=1",
  "tests/business-photos.test.cjs", "tests/chats.browser.test.cjs", "tests/skeletons.browser.test.cjs",
  "tests/turnstile.browser.test.cjs", "tests/dashboard-overview.browser.cjs", "tests/sheet.browser.cjs",
], { env, stdio: "inherit" });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
