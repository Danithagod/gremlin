// Spike S5: can this machine observe a page (ARIA snapshot), record video, and read
// heap/DOM metrics over the DevTools protocol?
import { chromium } from "playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const page = `<!doctype html><html><head><title>Spike shop</title></head><body>
<header><h1>Products</h1></header>
<main><ul><li>Trail shoe</li><li>Road shoe</li></ul>
<button id="add">Add to cart</button>
<button id="boom" onclick="throw new Error('spike boom')">Break</button>
<label>Email <input type="email" required></label></main></body></html>`;

const server = http.createServer((_req, res) => {
  res.writeHead(200, { "content-type": "text/html" });
  res.end(page);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${server.address().port}/`;

const outDir = path.resolve("out");
fs.mkdirSync(path.join(outDir, "video"), { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({
  recordVideo: { dir: path.join(outDir, "video"), size: { width: 800, height: 600 } },
});
const tab = await context.newPage();
const errors = [];
tab.on("pageerror", (e) => errors.push(String(e)));

await tab.goto(url, { waitUntil: "load" });

// 1. ARIA snapshot (the observation primitive the PRD asks for)
const aria = await tab.locator("body").ariaSnapshot();
console.log("--- ARIA SNAPSHOT ---");
console.log(aria.slice(0, 800));

// 2. DevTools protocol: performance metrics + forced GC
const cdp = await context.newCDPSession(tab);
await cdp.send("Performance.enable");
await cdp.send("HeapProfiler.enable");
const readMetrics = async () => {
  await cdp.send("HeapProfiler.collectGarbage");
  const { metrics } = await cdp.send("Performance.getMetrics");
  const pick = (n) => metrics.find((m) => m.name === n)?.value ?? null;
  return {
    heapMB: Number(((pick("JSHeapUsedSize") ?? 0) / 1048576).toFixed(2)),
    domNodes: pick("Nodes"),
    listeners: pick("JSEventListeners"),
    layoutCount: pick("LayoutCount"),
  };
};
const before = await readMetrics();

// 3. Trigger an exception so we know pageerror fires
await tab.click("#boom");
await tab.waitForTimeout(300);
const after = await readMetrics();
console.log("--- METRICS ---");
console.log(JSON.stringify({ before, after }, null, 2));
console.log("--- PAGE ERRORS ---");
console.log(JSON.stringify(errors));

// 4. Screenshot
await tab.screenshot({ path: path.join(outDir, "shot.png") });

// 5. Close context to flush the video file
const videoPath = await tab.video()?.path();
await context.close();
await browser.close();
server.close();

console.log("--- VIDEO ---");
console.log(videoPath, videoPath && fs.existsSync(videoPath) ? `${fs.statSync(videoPath).size} bytes` : "MISSING");
console.log("--- SCREENSHOT ---");
console.log(fs.existsSync(path.join(outDir, "shot.png")) ? "ok" : "MISSING");
