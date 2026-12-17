// Which parts of the Studio's run screen change while a run is live? Counts DOM mutations
// per region for a while, in a hidden browser. Usage: node spikes/render-check.mjs <runId> [seconds]
import { chromium } from "playwright";
const [runId, secs = "25"] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(`http://127.0.0.1:4318/?run=${runId}`);
await page.waitForSelector('[aria-label="Activity"]');
await page.waitForTimeout(1500);
const result = await page.evaluate(async (ms) => {
  const regions = {
    header: document.querySelector("header"),
    activity: document.querySelector('[aria-label="Activity"]'),
    recorder: document.querySelector('[aria-label="Flight recorder"]'),
    panel: document.querySelector('[aria-label="Findings and report"]'),
  };
  const counts = Object.fromEntries(Object.keys(regions).map((k) => [k, 0]));
  let replacedNodes = Object.fromEntries(Object.keys(regions).map((k) => [k, 0]));
  const obs = new MutationObserver((list) => {
    for (const m of list) {
      for (const [k, el] of Object.entries(regions)) {
        if (el && el.contains(m.target)) {
          counts[k]++;
          if (m.type === "childList") replacedNodes[k] += m.addedNodes.length;
        }
      }
    }
  });
  obs.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  await new Promise((r) => setTimeout(r, ms));
  obs.disconnect();
  return { counts, replacedNodes, scroll: { page: document.documentElement.scrollHeight, view: innerHeight } };
}, Number(secs) * 1000);
console.log(JSON.stringify(result, null, 1));
await browser.close();
