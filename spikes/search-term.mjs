// Which search term does the target derive from each demo app's first screen?
import { spawn } from "node:child_process";
import path from "node:path";
import { chromium } from "playwright";
import { DOM_FACTS_SCRIPT, searchTermFrom } from "../packages/target-web/dist/index.js";

const server = spawn(process.execPath, [path.join("apps", "buggy-shop", "server.mjs")], { env: { ...process.env, PORT: "4359", BUGS: "off" }, stdio: ["ignore", "pipe", "ignore"] });
await new Promise((r) => server.stdout.once("data", r));
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto("http://127.0.0.1:4359/", { waitUntil: "load" });
  for (const wait of [0, 500]) {
    await page.waitForTimeout(wait);
    const facts = await page.evaluate(DOM_FACTS_SCRIPT);
    const heads = facts.elements.filter((e) => e.role === "heading" || e.role === "listitem").map((e) => e.name);
    console.log(wait, "ms:", JSON.stringify(heads.slice(0, 6)), "->", searchTermFrom(facts));
  }
} finally {
  await browser.close();
  server.kill();
}
