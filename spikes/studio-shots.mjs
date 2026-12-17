// Headless screenshots of the Studio for a design check: launch, run (list, finding,
// report, recorder off), dark mode and ledger. Needs `gremlin studio --no-open` running.
// Usage: node spikes/studio-shots.mjs <runId> <outDir> [port]
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const [runId, outDir, port = "4318"] = process.argv.slice(2);
const base = `http://127.0.0.1:${port}`;
fs.mkdirSync(outDir, { recursive: true });
const shot = (page, name) => page.screenshot({ path: path.join(outDir, `${name}.png`) });

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on("pageerror", (e) => console.log("[pageerror]", String(e).slice(0, 200)));
  page.on("console", (m) => m.type() === "error" && console.log("[console]", m.text().slice(0, 200)));
  await page.addInitScript(() => localStorage.setItem("gremlin-theme", "light"));

  await page.goto(base, { waitUntil: "networkidle" });
  await page.waitForTimeout(900);
  await shot(page, "1-launch");

  await page.goto(`${base}/?run=${runId}`, { waitUntil: "load" });
  await page.waitForSelector('[role="tab"]', { timeout: 30000 });
  await page.waitForTimeout(2000);
  await shot(page, "2-run-bugs");

  const row = page.locator('aside button[aria-pressed]').first();
  if (await row.count()) {
    await row.click();
    await page.waitForTimeout(900);
    await shot(page, "3-run-finding");
    await page.keyboard.press("Escape");
  }
  await page.getByRole("tab", { name: /Report/ }).click();
  await page.waitForTimeout(500);
  await shot(page, "4-run-report");

  await page.getByRole("button", { name: /Recorder on/ }).click();
  await page.waitForTimeout(400);
  await shot(page, "5-run-recorder-off");
  await page.getByRole("button", { name: /Recorder off/ }).click();

  await page.getByRole("button", { name: "Dark" }).click();
  await page.getByRole("tab", { name: /Bugs/ }).click();
  await page.waitForTimeout(600);
  await shot(page, "6-run-dark");
  await page.getByRole("button", { name: "Light" }).click();

  await page.getByRole("button", { name: /^Map$/ }).click();
  await page.waitForTimeout(800);
  await shot(page, "7-map");

  await page.goto(`${base}/?ledger=${runId}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(700);
  await shot(page, "8-ledger");

  // Narrow window: the panel stacks under the activity area.
  await page.setViewportSize({ width: 960, height: 900 });
  await page.goto(`${base}/?run=${runId}`, { waitUntil: "load" });
  await page.waitForSelector('[role="tab"]', { timeout: 30000 });
  await page.waitForTimeout(1200);
  await shot(page, "9-run-narrow");
  console.log("shots in", outDir);
} finally {
  await browser.close();
}
