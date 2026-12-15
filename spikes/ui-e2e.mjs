// End-to-end Studio check: live growth, review, verdict by keyboard, scrub, ledger.
import { chromium } from "playwright";

const base = "http://127.0.0.1:4318";
const shop = "http://127.0.0.1:4319/";

const started = await fetch(`${base}/api/runs`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ url: shop, steps: 40, time: 3 }),
}).then((r) => r.json());
const runId = started.runId;
console.log("run:", runId);

const b = await chromium.launch();
const page = await b.newPage({ viewport: { width: 1440, height: 900 } });
page.on("pageerror", (e) => console.log("[pageerror]", String(e).slice(0, 200)));

await page.goto(`${base}/?run=${runId}`, { waitUntil: "load" });

// Live growth: two samples of the recorder label while the run explores.
await page.waitForFunction(() => /(\d+) steps/.test(document.querySelector(".recorder-labels")?.textContent ?? ""), null, { timeout: 60000 });
const sample = async () => {
  const text = await page.locator(".recorder-labels").innerText();
  const m = text.match(/(\d+) steps/);
  return m ? Number(m[1]) : 0;
};
const a = await sample();
await page.waitForTimeout(6000);
const c = await sample();
console.log(`recorder grew: ${a} -> ${c} steps`, c > a ? "OK" : "NOT GROWING");
await page.screenshot({ path: "out/studio-live.png" });

// Wait for the run to finish (triage + verification happen after explore).
for (let i = 0; i < 90; i++) {
  const s = await fetch(`${base}/api/runs/${runId}`).then((r) => r.json());
  if (s.status !== "running") {
    console.log("run finished:", s.status, `${s.findings} findings`);
    break;
  }
  await page.waitForTimeout(2000);
}

await page.goto(`${base}/?run=${runId}`, { waitUntil: "load" });
await page.waitForFunction(() => document.querySelectorAll(".tag").length > 0, null, { timeout: 30000 });
await page.waitForTimeout(1200);
console.log("findings in rail:", await page.locator(".tag").count());

await page.locator(".tag").first().click();
await page.waitForTimeout(700);
console.log("inspector h3:", await page.locator(".inspector h3").first().innerText());
console.log("stage image:", await page.locator(".frame img").count());
await page.screenshot({ path: "out/studio-review.png" });

await page.keyboard.press("b");
await page.waitForTimeout(1200);
console.log("stamp:", (await page.locator(".stamp").first().innerText().catch(() => "none")).slice(0, 60));

const box = await page.locator(".recorder svg, .recorder svg").first().boundingBox();
await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.5);
await page.waitForTimeout(500);
console.log("caption after scrub:", (await page.locator(".stage-caption span").first().innerText()).slice(0, 80));
await page.screenshot({ path: "out/studio-scrub.png" });

await page.goto(`${base}/?ledger=${runId}`, { waitUntil: "networkidle" });
await page.screenshot({ path: "out/studio-ledger.png" });
console.log("ledger h1:", await page.locator("h1").first().innerText());
await b.close();
console.log("RUNID=" + runId);
