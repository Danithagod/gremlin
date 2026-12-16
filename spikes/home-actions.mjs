// Which actions does buggy-shop's home (bugs b) offer, in order, under the per-surface cap?
import { spawn } from "node:child_process";
import path from "node:path";
import { chromium } from "playwright";
import { DOM_FACTS_SCRIPT } from "../packages/target-web/dist/index.js";
import { enumerateActions } from "../packages/target-web/dist/actions.js";
const cap = Number(process.argv[2] ?? 40);
const s = spawn(process.execPath, [path.join("apps", "buggy-shop", "server.mjs")], { env: { ...process.env, PORT: "4356", BUGS: "b" }, stdio: ["ignore", "pipe", "ignore"] });
await new Promise((r) => s.stdout.once("data", r));
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto("http://127.0.0.1:4356/", { waitUntil: "load" });
  await page.waitForTimeout(800);
  const facts = await page.evaluate(DOM_FACTS_SCRIPT);
  const all = enumerateActions(facts, { allowedOrigins: [new URL(page.url()).origin], allowDestructive: false, cap: 999, hasDialog: facts.hasDialog });
  console.log(`${all.length} actions before the cap of ${cap}; View details: ${all.filter((a) => /View details/.test(a.label)).length}`);
  all.forEach((a, i) => console.log(String(i).padStart(3), i < cap ? " " : "x", a.label));
} finally { await browser.close(); s.kill(); }
