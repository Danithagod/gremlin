// Studio E2E against the current UI: live growth, keyboard review, precision, map,
// degradation, recorder scrub, ledger. Screenshots land in spikes/out/.
import { chromium } from "playwright";

const base = "http://127.0.0.1:4318";
const shop = "http://127.0.0.1:4319/";

const started = await fetch(`${base}/api/runs`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ url: shop, steps: 45, time: 3 }),
}).then((r) => r.json());
const runId = started.runId;
console.log("run:", runId);

const b = await chromium.launch();
const page = await b.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));

await page.goto(`${base}/?run=${runId}`, { waitUntil: "load" });
await page.waitForFunction(() => /\/\s*45/.test(document.body.innerText), null, { timeout: 30000 });

const clock = () => page.locator('[aria-label="Elapsed time and time budget"]').innerText();
const stepsNow = async () => {
  const m = /(\d+)\s*\/\s*45/.exec(await page.locator("body").innerText());
  return m ? Number(m[1]) : -1;
};
const c1 = await clock();
await page.waitForTimeout(1500);
const c2 = await clock();
console.log("clock ticks every second:", c1, "->", c2, c1 !== c2 ? "OK" : "FAIL");
const a = await stepsNow();
await page.waitForTimeout(6000);
const c = await stepsNow();
console.log(`recorder grew: ${a} -> ${c} steps`, c > a ? "OK" : "NOT GROWING");
await page.screenshot({ path: "out/studio-live.png" });

for (let i = 0; i < 100; i++) {
  const s = await fetch(`${base}/api/runs/${runId}`).then((r) => r.json());
  if (s.status !== "running") {
    console.log("run finished:", s.status, `${s.findings} findings`);
    break;
  }
  await page.waitForTimeout(2000);
}

await page.goto(`${base}/?run=${runId}`, { waitUntil: "load" });
await page.waitForFunction(() => /GR-\d+/.test(document.body.innerText), null, { timeout: 30000 });
await page.waitForTimeout(800);
const cards = page.locator("button", { hasText: /GR-\d+/ });
console.log("findings in rail:", await cards.count());
await cards.first().click();
await page.waitForTimeout(700);
console.log("inspector title:", await page.locator("h3").first().innerText());
await page.screenshot({ path: "out/studio-review.png" });

await page.keyboard.press("b");
await page.waitForTimeout(1200);
const bodyText = await page.locator("body").innerText();
console.log("keyboard verdict stamped:", /Stamped bug/.test(bodyText) ? "OK" : "FAIL");
const precision = /Precision \d+%[^\n]*/.exec(bodyText)?.[0];
console.log("precision shown:", precision ? "OK (" + precision + ")" : "FAIL");
await page.screenshot({ path: "out/studio-review-stamped.png" });

await page.locator('nav[aria-label="Run views"] button', { hasText: "map" }).click();
await page.waitForTimeout(900);
console.log("map rendered:", (await page.locator(".map-arrow").count()) > 0 ? "OK" : "FAIL");
await page.screenshot({ path: "out/studio-map.png" });

await page.locator('nav[aria-label="Run views"] button', { hasText: "degradation" }).click();
await page.waitForTimeout(700);
console.log("degradation view:", (await page.locator("h2", { hasText: "Degradation" }).count()) > 0 ? "OK" : "FAIL");
await page.screenshot({ path: "out/studio-degradation.png" });

await page.locator('nav[aria-label="Run views"] button', { hasText: /review|Live run/ }).click();
await page.waitForTimeout(500);
const box = await page.locator("svg.recorder-svg").first().boundingBox();
if (box) {
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.5);
  await page.waitForTimeout(500);
}
console.log("recorder scrub:", box ? "OK" : "FAIL", await page.locator("svg.recorder-svg").count(), "tape(s)");

await page.goto(`${base}/?ledger=${runId}`, { waitUntil: "networkidle" });
await page.waitForTimeout(500);
console.log("ledger h1:", await page.locator("h1").first().innerText());
await page.screenshot({ path: "out/studio-ledger.png" });
console.log("page errors:", errors.length ? errors : "none");
await b.close();
console.log("RUNID=" + runId);
