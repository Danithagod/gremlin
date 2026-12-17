// Screenshot the flight recorder dock, in a hidden browser.
// Usage: node spikes/recorder-shot.mjs <runId> <out.png> [dark]
import { chromium } from "playwright";
const [runId, out, theme] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.addInitScript((t) => localStorage.setItem("gremlin-theme", t), theme === "dark" ? "dark" : "light");
await page.goto(`http://127.0.0.1:4318/?run=${runId}`);
await page.waitForSelector('[role=slider][aria-label="Flight recorder"]');
await page.waitForTimeout(1500);
const s = page.locator('[role=slider][aria-label="Flight recorder"]');
const b = await s.boundingBox();
await page.mouse.move(b.x + b.width * 0.37, b.y + b.height / 2);
await page.waitForTimeout(300);
await page.locator('section[aria-label="Flight recorder"]').screenshot({ path: out });
await browser.close();
