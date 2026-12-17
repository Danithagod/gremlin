// Screenshot the live view several times during a run, to see the gremlin's cursor.
// Usage: node spikes/cursor-shot.mjs <runId> <outPrefix>
import { chromium } from "playwright";
const [runId, prefix] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(`http://127.0.0.1:4318/?run=${runId}`);
await page.waitForSelector('canvas[aria-label^="Live view"]');
await page.waitForTimeout(6000);
for (let i = 0; i < 4; i++) {
  await page.locator('[aria-label="Activity"]').screenshot({ path: `${prefix}-${i}.png` });
  await page.waitForTimeout(1300);
}
await browser.close();
