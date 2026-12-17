// Live view and re-render check on a running run, in a hidden browser.
// Usage: node spikes/live-check.mjs <runId> [seconds]
import { chromium } from "playwright";
const [runId, secs = "30"] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
let frames = 0;
page.on("response", (r) => { if (r.url().includes("/live")) frames = -1; });
await page.goto(`http://127.0.0.1:4318/?run=${runId}`);
await page.waitForSelector('[aria-label="Activity"]');
await page.waitForTimeout(2500);
const result = await page.evaluate(async (ms) => {
  const regions = {
    header: document.querySelector("header"),
    activity: document.querySelector('[aria-label="Activity"]'),
    recorder: document.querySelector('[aria-label="Flight recorder"]'),
    panel: document.querySelector('[aria-label="Findings and report"]'),
  };
  const nodes = Object.fromEntries(Object.keys(regions).map((k) => [k, 0]));
  const obs = new MutationObserver((list) => {
    for (const m of list) for (const [k, el] of Object.entries(regions)) if (el?.contains(m.target) && m.type === "childList") nodes[k] += m.addedNodes.length;
  });
  obs.observe(document.body, { subtree: true, childList: true });
  // Count canvas repaints by sampling a pixel row hash.
  const canvas = document.querySelector('canvas[aria-label^="Live view"]');
  let changes = 0, last = "";
  const t0 = performance.now();
  while (performance.now() - t0 < ms) {
    if (canvas && canvas.width) {
      const ctx = canvas.getContext("2d");
      const d = ctx.getImageData(0, Math.floor(canvas.height / 3), canvas.width, 1).data;
      let h = 0; for (let i = 0; i < d.length; i += 16) h = (h * 31 + d[i]) | 0;
      if (String(h) !== last) { changes++; last = String(h); }
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  obs.disconnect();
  return {
    canvas: canvas ? { w: canvas.width, h: canvas.height, visible: canvas.style.visibility } : null,
    canvasChanges: changes,
    addedNodes: nodes,
    fits: document.documentElement.scrollHeight <= innerHeight,
  };
}, Number(secs) * 1000);
console.log(JSON.stringify(result, null, 1));
await browser.close();
