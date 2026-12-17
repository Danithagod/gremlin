// Screenshot the right panel with a step's signals open, in a hidden browser.
// Usage: node spikes/detail-shot.mjs <runId> <out.png> [dark]
import { chromium } from "playwright";
const [runId, out, theme] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.addInitScript((t) => localStorage.setItem("gremlin-theme", t), theme === "dark" ? "dark" : "light");
await page.goto(`http://127.0.0.1:4318/?run=${runId}`);
await page.waitForSelector('svg[role=slider]');
await page.waitForTimeout(1500);
// Open the first step that raised signals: click its tick on the recorder, then step to one with signals.
const svg = page.locator('svg[role=slider]');
const box = await svg.boundingBox();
for (let i = 0; i < 25; i++) {
  await page.mouse.click(box.x + box.width * ((i + 0.5) / 25), box.y + box.height * 0.4);
  await page.waitForTimeout(150);
  const n = await page.locator('text=/Signals \\((\\d+)\\)/').first().textContent().catch(() => "");
  if (/\((?:[1-9]\d*)\)/.test(n ?? "")) break;
}
await page.waitForTimeout(400);
await page.locator('[aria-label="Findings and report"]').screenshot({ path: out });
await browser.close();
