import { chromium } from "playwright";
const BASE = "http://127.0.0.1:4318";
const runId = "2026-12-15T17-30-06-022Z-df32ba";
const b = await chromium.launch();

async function shot(name, { width = 1440, height = 900, theme = "light", path = "/", clickFinding = -1, fullPage = false, mockLedger = false, wait = 900 } = {}) {
  const ctx = await b.newContext({ viewport: { width, height } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log(`[${name}] pageerror`, String(e).slice(0, 200)));
  page.on("console", (m) => { if (m.type() === "error") console.log(`[${name}] console`, m.text().slice(0, 200)); });
  await page.addInitScript((t) => localStorage.setItem("gremlin-theme", t), theme);
  if (mockLedger) {
    await page.route("**/api/runs/*/ledger", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          calls: [
            { id: "c1", task: "propose_actions", servedModel: "nexus-fireworks/auto", promptTokens: 1420, completionTokens: 180, latencyMs: 412, tokensPerSec: 437, cached: false, ok: true },
            { id: "c2", task: "triage_signal", servedModel: "nexus-fireworks/auto", promptTokens: 980, completionTokens: 142, latencyMs: 318, tokensPerSec: 446, cached: false, ok: true },
            { id: "c3", task: "write_steps", servedModel: "nexus-fireworks/auto", promptTokens: 1120, completionTokens: 96, latencyMs: 240, tokensPerSec: 400, cached: false, ok: true },
            { id: "c4", task: "triage_signal", servedModel: "nexus-fireworks/auto", promptTokens: 980, completionTokens: 130, latencyMs: 302, tokensPerSec: 430, cached: true, ok: true },
            { id: "c5", task: "write_steps", servedModel: "nexus-fireworks/auto", promptTokens: 1120, completionTokens: 88, latencyMs: 224, tokensPerSec: 392, cached: true, ok: true },
            { id: "c6", task: "judge_finding", servedModel: "nexus-fireworks/auto", promptTokens: 1360, completionTokens: 154, latencyMs: 344, tokensPerSec: 447, cached: false, ok: true },
          ],
        }),
      }),
    );
  }
  await page.goto(BASE + path, { waitUntil: "load" });
  if (path.includes("run=")) {
    await page.waitForSelector("button[aria-selected]", { timeout: 30000 });
    await page.waitForTimeout(1000);
    if (clickFinding >= 0) {
      await page.locator("button[aria-selected]").nth(clickFinding).click();
      await page.waitForTimeout(700);
    }
  }
  await page.waitForTimeout(wait);
  const m = await page.evaluate(() => ({
    scrollH: document.documentElement.scrollHeight,
    innerH: innerHeight,
    scrollW: document.documentElement.scrollWidth,
    innerW: innerWidth,
    overflowing: [...document.querySelectorAll("body *")].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && (r.right > innerWidth + 1 || r.left < -1) && getComputedStyle(el).position !== "fixed";
    }).slice(0, 5).map((el) => `${el.tagName}.${String(el.className).slice(0, 50)}`),
  }));
  console.log(name, JSON.stringify(m));
  await page.screenshot({ path: `out/final-${name}.png`, fullPage });
  await ctx.close();
}

await shot("launch-light");
await shot("launch-dark", { theme: "dark" });
await shot("review-stamped", { path: `/?run=${runId}`, clickFinding: 1 });
await shot("review-dark", { path: `/?run=${runId}`, clickFinding: 0, theme: "dark" });
await shot("ledger-light", { path: `/?ledger=${runId}` });
await shot("ledger-mock-light", { path: `/?ledger=${runId}`, mockLedger: true });
await shot("ledger-mock-dark", { path: `/?ledger=${runId}`, mockLedger: true, theme: "dark" });
await shot("launch-1024", { width: 1024, height: 768 });
await shot("review-1024", { width: 1024, height: 768, path: `/?run=${runId}`, clickFinding: 0 });
await shot("launch-mobile", { width: 390, height: 844, fullPage: true });
await shot("review-mobile", { width: 390, height: 844, path: `/?run=${runId}`, clickFinding: 0, fullPage: true });

// interaction checks: keyboard verdict + filter dropdown
{
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem("gremlin-theme", "light"));
  await page.goto(`${BASE}/?run=${runId}`, { waitUntil: "load" });
  await page.waitForSelector("button[aria-selected]", { timeout: 30000 });
  await page.waitForTimeout(900);
  await page.locator("button[aria-selected]").nth(2).click();
  await page.waitForTimeout(400);
  await page.keyboard.press("c");
  await page.waitForTimeout(700);
  console.log("after C key, rail stamps:", await page.locator("button[aria-selected] .stamp-in").count(), "toast:", await page.locator("[data-sonner-toast]").count());
  await page.getByLabel("Filter by state").click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: "out/final-filter-open.png" });
  await ctx.close();
}
await b.close();
