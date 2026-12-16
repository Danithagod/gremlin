// Can Gremlin open ARIA menus and custom selects on the market app and act on their items?
import { spawn } from "node:child_process";
import path from "node:path";
import { chromium } from "playwright";
import { DOM_FACTS_SCRIPT } from "../packages/target-web/dist/index.js";
import { enumerateActions } from "../packages/target-web/dist/actions.js";
import { resolveLocator } from "../packages/target-web/dist/locator.js";

const server = spawn(process.execPath, [path.join("apps", "market", "server.mjs")], { env: { ...process.env, PORT: "4359", BUGS: "off" }, stdio: ["ignore", "pipe", "ignore"] });
await new Promise((r) => server.stdout.once("data", r));
const browser = await chromium.launch();
const opts = { allowedOrigins: ["http://127.0.0.1:4359"], allowDestructive: false, cap: 80 };
async function actionsOn(page) {
  const facts = await page.evaluate(DOM_FACTS_SCRIPT);
  return enumerateActions(facts, { ...opts, hasDialog: facts.hasDialog });
}
async function openAndList(page, url, opener) {
  if (url.endsWith("/checkout")) {
    // Checkout needs a non-empty cart: add the first quick-add item through the UI.
    await page.goto(new URL("/", url).href, { waitUntil: "load" });
    await page.waitForTimeout(1200);
    const add = (await actionsOn(page)).find((a) => /^Click "Add .+ to cart"$/.test(a.label));
    await resolveLocator(page, add.payload.locator).click({ timeout: 5000 });
    await page.waitForTimeout(800);
  }
  await page.goto(url, { waitUntil: "load" });
  await page.waitForTimeout(1200);
  const open = (await actionsOn(page)).find((a) => a.label.includes(opener));
  console.log(new URL(url).pathname, "opener:", open?.label ?? "NOT FOUND");
  if (!open) return;
  await resolveLocator(page, open.payload.locator).click({ timeout: 5000 });
  await page.waitForTimeout(500);
  const inside = (await actionsOn(page)).filter((a) => ["option", "menuitem", "menuitemradio"].includes(a.payload.elementRole));
  for (const a of inside.slice(0, 5)) {
    const n = await resolveLocator(page, a.payload.locator).count();
    console.log("  ", a.label, n > 0 ? "resolves" : "DOES NOT RESOLVE");
  }
  console.log("   items:", inside.length);
}
try {
  const page = await browser.newPage();
  await openAndList(page, "http://127.0.0.1:4359/", "Account menu");
  await openAndList(page, "http://127.0.0.1:4359/checkout", "State");
} finally { await browser.close(); server.kill(); }
