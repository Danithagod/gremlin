// Controls inside a whole-page aria-live view must stay actionable; toast buttons must not.
import { spawn } from "node:child_process";
import path from "node:path";
import { chromium } from "playwright";
import { DOM_FACTS_SCRIPT } from "../packages/target-web/dist/index.js";
import { enumerateActions } from "../packages/target-web/dist/actions.js";
import { resolveLocator } from "../packages/target-web/dist/locator.js";

const start = (app, port) => {
  const s = spawn(process.execPath, [path.join("apps", app, "server.mjs")], { env: { ...process.env, PORT: String(port), BUGS: "off" }, stdio: ["ignore", "pipe", "ignore"] });
  return new Promise((r) => s.stdout.once("data", () => r(s)));
};
const servers = [await start("buggy-shop", 4358), await start("market", 4359)];
const browser = await chromium.launch();
const actionsOn = async (page) => {
  const facts = await page.evaluate(DOM_FACTS_SCRIPT);
  return { facts, actions: enumerateActions(facts, { allowedOrigins: [new URL(page.url()).origin], allowDestructive: false, cap: 80, hasDialog: facts.hasDialog }) };
};
try {
  const page = await browser.newPage();
  await page.goto("http://127.0.0.1:4358/", { waitUntil: "load" });
  await page.waitForTimeout(800);
  const shop = await actionsOn(page);
  console.log("buggy-shop home:", shop.actions.length, "actions;", shop.actions.filter((a) => /add|cart/i.test(a.label)).map((a) => a.label).slice(0, 4).join(" | "));
  await page.goto("http://127.0.0.1:4359/", { waitUntil: "load" });
  await page.waitForTimeout(1200);
  const add = (await actionsOn(page)).actions.find((a) => /^Click "Add .+ to cart"$/.test(a.label));
  await resolveLocator(page, add.payload.locator).click();
  await page.waitForTimeout(400);
  const market = await actionsOn(page);
  const toast = market.facts.elements.filter((e) => e.inLive).map((e) => `${e.role} "${e.name}"`);
  console.log("market after add: toast controls excluded:", toast.length ? toast.join(", ") : "(no toast controls seen)");
} finally {
  await browser.close();
  servers.forEach((s) => s.kill());
}
