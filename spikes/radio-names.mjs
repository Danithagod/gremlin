// Do Gremlin's element names resolve through Playwright role locators on the market app?
import { spawn } from "node:child_process";
import path from "node:path";
import { chromium } from "playwright";
import { DOM_FACTS_SCRIPT } from "../packages/target-web/dist/index.js";
import { resolveLocator } from "../packages/target-web/dist/locator.js";

const server = spawn(process.execPath, [path.join("apps", "market", "server.mjs")], { env: { ...process.env, PORT: "4359", BUGS: "off" }, stdio: ["ignore", "pipe", "ignore"] });
await new Promise((r) => server.stdout.once("data", r));
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  for (const url of ["http://127.0.0.1:4359/", "http://127.0.0.1:4359/product/enameled-dutch-oven"]) {
    await page.goto(url, { waitUntil: "load" });
    await page.waitForTimeout(1500);
    const facts = await page.evaluate(DOM_FACTS_SCRIPT);
    let ok = 0, missing = [];
    const seen = new Map();
    for (const e of facts.elements) {
      if (!e.name || !["button", "link", "radio", "checkbox", "combobox", "spinbutton", "textbox", "searchbox"].includes(e.role)) continue;
      const k = e.role + "|" + e.name; const index = seen.get(k) ?? 0; seen.set(k, index + 1);
      const n = await resolveLocator(page, { strategy: "role", role: e.role, name: e.name, index }).count();
      if (n > 0) ok++; else missing.push(`${e.role} "${e.name}"`);
    }
    console.log(new URL(url).pathname, "resolved", ok, "missing", missing.length, JSON.stringify(missing.slice(0, 8)));
  }
} finally {
  await browser.close();
  server.kill();
}
