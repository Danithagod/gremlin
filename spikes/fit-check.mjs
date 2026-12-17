// Does each Studio screen fit the window without page scroll? Hidden browser.
// Usage: node spikes/fit-check.mjs <runId>
import { chromium } from "playwright";
const runId = process.argv[2];
const browser = await chromium.launch();
for (const [w, h] of [[1366, 768], [1920, 1080], [1280, 720]]) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  for (const q of ["", `?run=${runId}`, `?ledger=${runId}`]) {
    await page.goto(`http://127.0.0.1:4318/${q}`);
    await page.waitForTimeout(1800);
    const r = await page.evaluate(() => {
      const stage = document.querySelector('[aria-label="Activity"]')?.getBoundingClientRect();
      const rec = document.querySelector('[aria-label="Flight recorder"]')?.getBoundingClientRect();
      return { page: document.documentElement.scrollHeight, view: innerHeight, stageH: stage ? Math.round(stage.height) : null, recorderBottom: rec ? Math.round(rec.bottom) : null };
    });
    console.log(`${w}x${h} ${q.split("=")[0] || "launch"}`.padEnd(22), JSON.stringify(r));
  }
  await page.close();
}
await browser.close();
