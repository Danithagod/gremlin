// Screenshots the Studio: launch, a finished run's review view, scrub, and the ledger.
import { chromium } from "playwright";
const base = "http://127.0.0.1:4318";
const runId = process.argv[2];
const b = await chromium.launch();
const page = await b.newPage({ viewport: { width: 1440, height: 900 } });
page.on("pageerror", (e) => console.log("[pageerror]", String(e).slice(0, 200)));

await page.goto(base, { waitUntil: "networkidle" });
await page.screenshot({ path: "out/studio-launch.png" });
console.log("launch h1:", await page.locator("h1").first().innerText());
console.log("recent runs:", await page.locator(".recent li").count());

await page.goto(`${base}/?run=${runId}`, { waitUntil: "load" });
await page.waitForFunction(() => document.querySelectorAll(".tag").length > 0, null, { timeout: 30000 });
await page.waitForTimeout(1500);
console.log("findings in rail:", await page.locator(".tag").count());

await page.locator(".tag").first().click();
await page.waitForTimeout(800);
console.log("inspector h3:", await page.locator(".inspector h3").first().innerText());
console.log("stage image:", await page.locator(".frame img").count());
await page.screenshot({ path: "out/studio-review.png" });

await page.keyboard.press("b");
await page.waitForTimeout(600);
console.log("stamp:", (await page.locator(".stamp").first().innerText().catch(() => "none")).slice(0, 50));

const box = await page.locator(".recorder svg").boundingBox();
await page.mouse.click(box.x + box.width * 0.35, box.y + box.height * 0.5);
await page.waitForTimeout(600);
console.log("caption after scrub:", (await page.locator(".stage-caption span").first().innerText()).slice(0, 80));
await page.screenshot({ path: "out/studio-scrub.png" });

await page.goto(`${base}/?ledger=${runId}`, { waitUntil: "networkidle" });
await page.screenshot({ path: "out/studio-ledger.png" });
console.log("ledger h1:", await page.locator("h1").first().innerText());
await b.close();
